import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer as createViteServer } from 'vite';
import { createApiApp } from '../server';
import { processRfqSubmission } from '../api/_rfqCore';
import {
  clearTestCapturedEmails,
  getEmailRoutingConfig,
  getTestCapturedEmails,
  type EmailRoutingConfig,
} from '../api/_rfqEmail';
import { resetMemoryRateLimits } from '../api/_rfqRateLimit';
import { STOREFRONTS, STOREFRONT_ORDER, getStorefrontForMode } from '../src/data/storefronts';
import {
  SUPPLIER_CONFIGS,
  applySupplierConfigurationIntake,
  checkSupplierConfigurationCompleteness,
  createAstrateqControlledTestSupplierConfig,
} from '../src/data/supplierConfig';

const require = createRequire('/usr/local/share/bun-global/node_modules/playwright/package.json');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = require('playwright') as { chromium: { launch: (opts: { headless: boolean }) => Promise<any> } };

const LIVE_BASE_URL = 'http://127.0.0.1:3000';

const SECRET_AND_ENDPOINT_LEAK_RE =
  /RFQ_RECIPIENT_|RFQ_CONTROLLED_TEST_RECIPIENT|RFQ_TEST_RECIPIENT_|RFQ_FROM_EMAIL|RESEND_API_KEY|SMTP_PASS|SMTP_USER|UPSTASH_REDIS|KV_REST_API|RFQ_ADMIN_TOKEN|RFQ_CONTROLLED_TEST_MODE|RFQ_PUBLIC_TEST_SUPPORT_PHONE|test-sink\.invalid|@example\.com|\/api\/rfq/i;

function assertNoSecretLeaks(text: string, contextLabel: string) {
  assert.equal(
    SECRET_AND_ENDPOINT_LEAK_RE.test(text),
    false,
    `${contextLabel} must not expose secrets, env var names, recipient emails, or internal endpoints`
  );
}

async function verifyUnitAndBackendGuardrails() {
  // 1. Default STOREFRONTS remain in Public Demo Mode
  for (const id of STOREFRONT_ORDER) {
    const readiness = checkSupplierConfigurationCompleteness(STOREFRONTS[id].supplierConfig);
    assert.equal(readiness.effectiveStatus, 'demo');
    assert.equal(readiness.isPilotReady, false);
    assert.equal(readiness.isControlledTest, false);
    assert.equal(readiness.configuredFieldCount, 1);
    assert.equal(readiness.requiredFieldCount, 10);
  }

  // 2. Controlled test config model: complete for prototype testing, never pilot-ready, no @ email
  const testConfigDefault = createAstrateqControlledTestSupplierConfig();
  const testReadinessDefault = checkSupplierConfigurationCompleteness(testConfigDefault);
  assert.equal(testReadinessDefault.effectiveStatus, 'controlled-test');
  assert.equal(testReadinessDefault.isControlledTest, true);
  assert.equal(testReadinessDefault.isPrototypeTestComplete, true);
  assert.equal(testReadinessDefault.isPilotReady, false);
  assert.equal(testReadinessDefault.configuredFieldCount, 10);
  assert.equal(testReadinessDefault.missingFields.length, 0);
  assert.equal(testReadinessDefault.resolvedDisplay.legalNameDisplay, 'Astrateq Test Supplier (prototype only)');
  assert.equal(testReadinessDefault.resolvedDisplay.phoneDisplay, 'Email-only RFQ support');
  assert.equal(testReadinessDefault.resolvedDisplay.addressOrHubDisplay, 'Toronto/GTA test region, no public street address');
  assert.equal(testReadinessDefault.resolvedDisplay.supportEscalationDisplay, 'Dwayne prototype owner');
  assert.equal(testReadinessDefault.resolvedDisplay.pricingPostureDisplay, 'Sample CAD tiers approved for prototype testing only');
  assert.equal(testReadinessDefault.resolvedDisplay.compatibilityApproverDisplay, 'Dwayne prototype owner for sample fitment matrix only');
  assert.equal(testReadinessDefault.resolvedDisplay.contactEmailDisplay.includes('@'), false);
  assert.equal(testReadinessDefault.resolvedDisplay.rfqRoutingDisplay.includes('@'), false);

  // Server-configured public support phone override
  const testConfigPhone = createAstrateqControlledTestSupplierConfig('+1 (416) 555-0192');
  const testReadinessPhone = checkSupplierConfigurationCompleteness(testConfigPhone);
  assert.equal(testReadinessPhone.isPrototypeTestComplete, true);
  assert.equal(testReadinessPhone.isPilotReady, false);
  assert.equal(testReadinessPhone.resolvedDisplay.phoneDisplay, '+1 (416) 555-0192');

  // Non-Astrateq storefronts ignore controlledTestMode in getStorefrontForMode
  for (const nonAstId of ['northlink', 'voltdepot', 'truenorth'] as const) {
    const sf = getStorefrontForMode(nonAstId, true, '+1 (416) 555-0192');
    assert.equal(sf.supplierConfig.configurationStatus, 'demo');
    assert.equal(sf.brandName, STOREFRONTS[nonAstId].brandName);
  }

  // Commercial intake cannot bypass into controlled-test
  const intakeControlled = applySupplierConfigurationIntake(SUPPLIER_CONFIGS.astrateq, {
    configurationStatus: 'controlled-test',
  });
  assert.equal(intakeControlled.readiness.isPilotReady, false);
  assert.equal(intakeControlled.readiness.effectiveStatus, 'demo');
  assert.ok(intakeControlled.rejectedFields.some((r) => r.key === 'configurationStatus'));

  // 3. Server submission validation for rfqMode
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rfq-ctrl-unit-'));
  const prevEnv = { ...process.env };
  try {
    process.env.RFQ_TEST_LOCAL_STORE_PATH = path.join(tmpDir, 'rfqs.json');
    process.env.RFQ_TEST_MODE = 'true';

    const isolatedEmailCfg: EmailRoutingConfig = {
      supplierBrand: 'Astrateq Gadgets',
      pilotStorefrontId: 'astrateq',
      recipientEmail: 'redacted-test-recipient@test-sink.invalid',
      fromEmail: 'intake@test-sink.invalid',
      mode: 'test-capture',
      requireEmailDelivery: true,
      timeoutMs: 5000,
      smtpHost: '',
      smtpPort: 587,
      smtpSecure: false,
      smtpUser: '',
      smtpPass: '',
      resendApiKey: '',
      configured: true,
      missingConfig: [],
    };
    const capturedSubjects: string[] = [];
    const testDeps = {
      getEmailConfig: () => isolatedEmailCfg,
      sendEmail: async (record: { quoteId: string; brand: string; payload: Record<string, unknown> }) => {
        capturedSubjects.push(`${record.brand}|${String(record.payload.rfqMode || 'demo')}`);
        return {
          delivered: true,
          provider: 'test-capture' as const,
          messageId: `<test-${record.quoteId}@local>`,
          recipientMasked: '[REDACTED]',
          sentAt: new Date().toISOString(),
        };
      },
    };

    // Invalid rfqMode rejected with 400
    const badModeRes = await processRfqSubmission(
      {
        idempotencyKey: 'rfq-ctrl-bad-mode-01',
        storefrontId: 'astrateq',
        storefrontCode: 'AST',
        brand: 'Astrateq Test Supplier (prototype only)',
        rfqMode: 'pilot-ready',
        hardwareLines: [{ sku: 'AST-208', quantity: 2 }],
        vehicleGroups: [],
        deployment: {
          installationPreference: 'Install Partner Coordination Requested',
          fleetSize: '1–9 vehicles',
          rolloutTimeline: 'Immediate (0–30 days)',
        },
        contact: {
          fullName: 'Test Buyer',
          companyName: 'Test Fleet Ltd',
          workEmail: 'buyer@test-fleet.invalid',
          phone: '+1 416 555 0101',
        },
      },
      testDeps
    );
    assert.equal(badModeRes.httpStatus, 400);
    assert.equal(badModeRes.body.code, 'VALIDATION_ERROR');

    // Controlled test rejected on non-Astrateq storefront
    const nonAstRes = await processRfqSubmission(
      {
        idempotencyKey: 'rfq-ctrl-non-ast-01',
        storefrontId: 'northlink',
        storefrontCode: 'NLT',
        brand: 'NorthLink Telematics',
        rfqMode: 'controlled-test',
        hardwareLines: [{ sku: 'NLT-415', quantity: 2 }],
        vehicleGroups: [],
        deployment: {
          installationPreference: 'Self-Install by Fleet Mechanics',
          fleetSize: '6–25 vehicles',
          rolloutTimeline: 'Immediate (0–30 days)',
        },
        contact: {
          fullName: 'Test Buyer',
          companyName: 'Test Fleet Ltd',
          workEmail: 'buyer@test-fleet.invalid',
          phone: '+1 416 555 0101',
        },
      },
      testDeps
    );
    assert.equal(nonAstRes.httpStatus, 400);
    assert.equal(nonAstRes.body.code, 'VALIDATION_ERROR');

    // Controlled test accepted on Astrateq with supplierPilotReady strictly false and pending screenshot proof
    const ctrlOkRes = await processRfqSubmission(
      {
        idempotencyKey: 'rfq-ctrl-ok-01',
        storefrontId: 'astrateq',
        storefrontCode: 'AST',
        brand: 'Astrateq Test Supplier (prototype only)',
        rfqMode: 'controlled-test',
        hardwareLines: [{ sku: 'AST-208', quantity: 5 }],
        vehicleGroups: [],
        deployment: {
          installationPreference: 'Self-Install by Fleet Mechanics',
          fleetSize: '1–9 vehicles',
          rolloutTimeline: 'Immediate (0–30 days)',
        },
        contact: {
          fullName: 'Test Buyer',
          companyName: 'Prototype Test Fleet',
          workEmail: 'buyer@test-fleet.invalid',
          phone: '+1 416 555 0101',
        },
      },
      testDeps
    );
    assert.equal(ctrlOkRes.httpStatus, 201);
    assert.equal(ctrlOkRes.body.routingMode, 'controlled-test');
    assert.equal(ctrlOkRes.body.supplierConfigurationStatus, 'controlled-test');
    assert.equal(ctrlOkRes.body.supplierPilotReady, false);
    assert.equal(ctrlOkRes.body.externalDeliveryConfigured, false);
    assert.deepEqual(capturedSubjects, ['Astrateq Test Supplier (prototype only)|controlled-test']);
    const okProof = ctrlOkRes.body.deliveryProof as Record<string, Record<string, unknown>>;
    assert.equal(okProof.frontendConfirmation.allowedAfterServerConfirmation, true);
    assert.equal(okProof.durableRecording.confirmed, true);
    assert.equal(okProof.providerAcceptance.confirmed, true);
    assert.equal(typeof okProof.providerAcceptance.acceptedAt, 'string');
    assert.equal(okProof.mailboxReceipt.confirmed, false);
    assert.equal(okProof.mailboxReceipt.status, 'pending-screenshot-verification');

    // Duplicate replay preserves original quoteId, providerAcceptance.acceptedAt, pending-screenshot-verification, and 1 send
    const ctrlReplayRes = await processRfqSubmission(
      {
        idempotencyKey: 'rfq-ctrl-ok-01',
        storefrontId: 'astrateq',
        storefrontCode: 'AST',
        brand: 'Astrateq Test Supplier (prototype only)',
        rfqMode: 'controlled-test',
        hardwareLines: [{ sku: 'AST-208', quantity: 5 }],
        vehicleGroups: [],
        deployment: {
          installationPreference: 'Self-Install by Fleet Mechanics',
          fleetSize: '1–9 vehicles',
          rolloutTimeline: 'Immediate (0–30 days)',
        },
        contact: {
          fullName: 'Test Buyer',
          companyName: 'Prototype Test Fleet',
          workEmail: 'buyer@test-fleet.invalid',
          phone: '+1 416 555 0101',
        },
      },
      testDeps
    );
    assert.equal(ctrlReplayRes.httpStatus, 200);
    assert.equal(ctrlReplayRes.body.code, 'DUPLICATE_REPLAY');
    assert.equal(ctrlReplayRes.body.quoteId, ctrlOkRes.body.quoteId);
    assert.equal(capturedSubjects.length, 1);
    const replayProof = ctrlReplayRes.body.deliveryProof as Record<string, Record<string, unknown>>;
    assert.equal(replayProof.mailboxReceipt.status, 'pending-screenshot-verification');
    assert.equal(replayProof.providerAcceptance.confirmed, true);

    // Server routing resolution checks: RFQ_CONTROLLED_TEST_RECIPIENT + verified sender domain isolated from demo/other storefronts
    delete process.env.RFQ_RECIPIENT_ASTRATEQ;
    delete process.env.RFQ_RECIPIENT_NORTHLINK;
    delete process.env.EMAIL_DELIVERY_MODE;
    process.env.RFQ_FROM_EMAIL = 'rfq@verified-domain.invalid';
    process.env.RESEND_API_KEY = 're_test_dummy_redacted';
    process.env.RFQ_CONTROLLED_TEST_RECIPIENT = 'dwayne-inbox@test-sink.invalid';

    const ctrlRouting = getEmailRoutingConfig('astrateq', { rfqMode: 'controlled-test' });
    assert.equal(ctrlRouting.configured, true);
    assert.equal(ctrlRouting.mode, 'resend');
    assert.equal(ctrlRouting.fromEmail, 'rfq@verified-domain.invalid');
    assert.equal(ctrlRouting.recipientEmail, 'dwayne-inbox@test-sink.invalid');
    assert.equal(ctrlRouting.supplierBrand, 'Astrateq Test Supplier (prototype only)');

    const demoRoutingUnset = getEmailRoutingConfig('astrateq', { rfqMode: 'demo' });
    assert.equal(demoRoutingUnset.configured, false);
    assert.equal(demoRoutingUnset.recipientEmail, '');

    const northlinkRouting = getEmailRoutingConfig('northlink', { rfqMode: 'controlled-test' });
    assert.equal(northlinkRouting.configured, false);
    assert.equal(northlinkRouting.recipientEmail, '');

    // Controlled test provider failure returns 502 with durable recording kept and no provider acceptance claimed
    const failProviderRes = await processRfqSubmission(
      {
        idempotencyKey: 'rfq-ctrl-provider-fail-01',
        storefrontId: 'astrateq',
        storefrontCode: 'AST',
        brand: 'Astrateq Test Supplier (prototype only)',
        rfqMode: 'controlled-test',
        hardwareLines: [{ sku: 'AST-208', quantity: 3 }],
        vehicleGroups: [],
        deployment: {
          installationPreference: 'Self-Install by Fleet Mechanics',
          fleetSize: '1–9 vehicles',
          rolloutTimeline: 'Immediate (0–30 days)',
        },
        contact: {
          fullName: 'Test Buyer',
          companyName: 'Prototype Test Fleet',
          workEmail: 'buyer@test-fleet.invalid',
          phone: '+1 416 555 0101',
        },
      },
      {
        getEmailConfig: () => isolatedEmailCfg,
        sendEmail: async () => {
          throw new Error('Simulated provider 502 error');
        },
      }
    );
    assert.equal(failProviderRes.httpStatus, 502);
    assert.equal(failProviderRes.body.code, 'PROVIDER_ERROR');
    assert.equal(failProviderRes.body.recordPreserved, true);
    assertNoSecretLeaks(JSON.stringify(failProviderRes.body), 'Controlled test 502 response');
    const failProof = failProviderRes.body.deliveryProof as Record<string, Record<string, unknown>>;
    assert.equal(failProof.frontendConfirmation.allowedAfterServerConfirmation, false);
    assert.equal(failProof.durableRecording.confirmed, true);
    assert.equal(failProof.providerAcceptance.confirmed, false);
    assert.equal(failProof.providerAcceptance.attempted, true);
    assert.equal(failProof.mailboxReceipt.status, 'pending-screenshot-verification');
  } finally {
    process.env = prevEnv;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function verifyLiveServerAndBrowserModes() {
  // Verify live server defaults on port 3000 (Public Demo Mode default)
  for (const id of STOREFRONT_ORDER) {
    const res = await fetch(`${LIVE_BASE_URL}/api/health?storefront=${id}`);
    assert.equal(res.status, 200);
    const json = (await res.json()) as Record<string, unknown>;
    assert.equal(json.supplierConfigurationStatus, 'demo');
    assert.equal(json.supplierPilotReady, false);
    assert.equal(json.configuredFieldCount, 1);
    assert.equal(json.requiredFieldCount, 10);
    assertNoSecretLeaks(JSON.stringify(json), `/api/health?storefront=${id}`);
    assert.equal(JSON.stringify(json).includes('@'), false);
  }

  // Verify /api/health?storefront=astrateq&mode=controlled-test
  const ctrlHealthRes = await fetch(
    `${LIVE_BASE_URL}/api/health?storefront=astrateq&mode=controlled-test`
  );
  assert.equal(ctrlHealthRes.status, 200);
  const ctrlHealthJson = (await ctrlHealthRes.json()) as Record<string, unknown>;
  assert.equal(ctrlHealthJson.supplierConfigurationStatus, 'controlled-test');
  assert.equal(ctrlHealthJson.supplierPilotReady, false);
  assert.equal(ctrlHealthJson.controlledTestMode, true);
  assert.equal(ctrlHealthJson.prototypeTestComplete, true);
  assert.equal(ctrlHealthJson.configuredFieldCount, 10);
  assert.equal(ctrlHealthJson.requiredFieldCount, 10);
  assert.deepEqual(ctrlHealthJson.missingFieldKeys, []);
  const ctrlStorefronts = ctrlHealthJson.storefronts as Record<string, Record<string, unknown>>;
  for (const nonAst of ['northlink', 'voltdepot', 'truenorth']) {
    assert.equal(ctrlStorefronts[nonAst].supplierConfigurationStatus, 'demo');
    assert.equal(ctrlStorefronts[nonAst].supplierPilotReady, false);
    assert.equal(ctrlStorefronts[nonAst].configuredFieldCount, 1);
  }
  assertNoSecretLeaks(JSON.stringify(ctrlHealthJson), '/api/health controlled-test');
  assert.equal(JSON.stringify(ctrlHealthJson).includes('@'), false);

  // Invalid mode query parameters must return 400
  const badHealthMode = await fetch(`${LIVE_BASE_URL}/api/health?storefront=astrateq&mode=pilot-ready`);
  assert.equal(badHealthMode.status, 400);
  const nonAstHealthMode = await fetch(
    `${LIVE_BASE_URL}/api/health?storefront=northlink&mode=controlled-test`
  );
  assert.equal(nonAstHealthMode.status, 400);

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    // A. Public Demo Mode on `/`
    await page.goto(`${LIVE_BASE_URL}/`, { waitUntil: 'networkidle' });
    assert.equal(await page.locator('[data-testid="controlled-test-banner"]').count(), 0);
    assert.equal(await page.locator('[data-testid="protected-replay-check-panel"]').count(), 0);
    const demoPolicies = await page.locator('#policies').innerText();
    const demoFooter = await page.locator('footer').innerText();
    assert.match(demoPolicies, /Not pilot-ready — demo mode/i);
    assert.match(demoPolicies, /Required before pilot\s*\(1\/10 required items configured\)/i);
    assert.match(demoPolicies, /Not pilot-ready · 9 supplier-approved items missing/i);
    assert.match(demoFooter, /Demo mode — supplier configuration incomplete \(9 of 10 required fields pending\)/i);
    assertNoSecretLeaks(demoPolicies + '\n' + demoFooter, 'Public Demo UI');

    // Replay-check API must be unusable (404) when test mode is not active
    const liveReplayOff = await fetch(`${LIVE_BASE_URL}/api/rfq/test-evidence/replay-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storefrontId: 'astrateq' }),
    });
    assert.equal(liveReplayOff.status, 404);

    // Public demo mode exposes a clear non-pilot prototype access button/link on Astrateq
    await page.locator('[data-testid="enter-controlled-test-btn"]').waitFor({ state: 'visible' });
    await page.locator('[data-testid="footer-controlled-test-link"]').waitFor({ state: 'visible' });

    // Add item in Public Demo Mode to verify storage isolation later
    await page.locator('[data-testid="add-to-quote-AST-104"]').click();
    await page.locator('[data-testid="quote-drawer"]').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.locator('[data-testid="quote-drawer"]').waitFor({ state: 'hidden' });
    assert.equal((await page.locator('[data-testid="quote-line-item-count"]').innerText()).trim(), '1');

    // B. Enter Controlled Test Mode via the visible access button -> `/?mode=controlled-test`
    await page.locator('[data-testid="enter-controlled-test-btn"]').click();
    await page.waitForTimeout(150);
    assert.equal(new URL(page.url()).searchParams.get('mode'), 'controlled-test');
    assert.equal(await page.locator('[data-testid="protected-replay-check-panel"]').count(), 0);
    await page.locator('[data-testid="replay-check-unavailable-notice"]').waitFor({ state: 'visible' });
    const banner = page.locator('[data-testid="controlled-test-banner"]');
    await banner.waitFor({ state: 'visible' });
    const bannerText = await banner.innerText();
    assert.match(bannerText, /Astrateq Test Supplier \(prototype only\)/);
    assert.match(bannerText, /TEST RFQs only/i);

    // Must start with 0 items — isolated from Public Demo Mode's AST-104 draft
    assert.equal((await page.locator('[data-testid="quote-line-item-count"]').innerText()).trim(), '0');

    // Verify catalog card & specs modal labels
    const card208 = await page.locator('[data-testid="product-card-AST-208"]').innerText();
    assert.match(card208, /Astrateq Test Supplier \(prototype only\) — not pilot-ready/);
    assert.match(card208, /Sample CAD tiers approved for prototype testing only/);

    await page
      .locator('[data-testid="product-card-AST-208"] button:has-text("View specs")')
      .click();
    const specsDialog = page.locator('[role="dialog"]');
    await specsDialog.waitFor({ state: 'visible' });
    const specsText = await specsDialog.innerText();
    assert.match(specsText, /Dwayne prototype owner for sample fitment matrix only/);
    assert.match(specsText, /Sample Prototype Test Data/i);
    await page.keyboard.press('Escape');
    await specsDialog.waitFor({ state: 'hidden' });

    // Verify all controlled test configuration fields & honest disclosures in #policies and footer
    const ctrlPoliciesText = await page.locator('#policies').innerText();
    const ctrlFooterText = await page.locator('footer').innerText();
    assert.match(ctrlPoliciesText, /Astrateq Test Supplier \(prototype only\)/);
    assert.match(
      ctrlPoliciesText,
      /Prototype RFQ intake contact \(label only — recipient address stays off public UI\)/
    );
    assert.match(ctrlPoliciesText, /Email-only RFQ support/);
    assert.match(ctrlPoliciesText, /Toronto\/GTA test region, no public street address/);
    assert.match(ctrlPoliciesText, /Dwayne prototype owner/);
    assert.match(
      ctrlPoliciesText,
      /TEST RFQs only, no commercial order, no payment, no fulfilment/
    );
    assert.match(ctrlPoliciesText, /Sample CAD tiers approved for prototype testing only/);
    assert.match(ctrlPoliciesText, /Dwayne prototype owner for sample fitment matrix only/);
    assert.match(ctrlPoliciesText, /Configuration complete for prototype testing/i);
    assert.match(ctrlPoliciesText, /10\/10 prototype test items configured/);
    assert.match(ctrlPoliciesText, /Controlled test mode — not pilot-ready/i);
    assert.match(ctrlPoliciesText, /Not pilot-ready · Prototype testing only/i);
    assert.equal(/Pilot-ready supplier configuration/i.test(ctrlPoliciesText), false);
    assert.equal(/Pilot-ready supplier configuration/i.test(ctrlFooterText), false);
    assert.match(ctrlFooterText, /Astrateq Test Supplier \(prototype only\)/);
    assert.match(ctrlFooterText, /TEST RFQs only, no commercial order, no payment, no fulfilment \(not pilot-ready\)/);
    assert.equal(ctrlPoliciesText.includes('@'), false, 'Controlled test policies UI must not contain @ emails');
    assert.equal(ctrlFooterText.includes('@'), false, 'Controlled test footer UI must not contain @ emails');
    assertNoSecretLeaks(ctrlPoliciesText + '\n' + ctrlFooterText, 'Controlled Test UI');

    // Add AST-208 in Controlled Test Mode and confirm returning to Public Demo via button isolates drafts
    await page.locator('[data-testid="add-to-quote-AST-208"]').click();
    await page.locator('[data-testid="quote-drawer"]').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    assert.equal((await page.locator('[data-testid="quote-line-item-count"]').innerText()).trim(), '1');

    // Click Return to Public Demo button -> returns to demo AST-104 draft, zero controlled-test banner
    await page.locator('[data-testid="exit-controlled-test-btn"]').click();
    await page.waitForTimeout(150);
    assert.equal(await page.locator('[data-testid="controlled-test-banner"]').count(), 0);
    assert.match(await page.locator('#policies').innerText(), /Not pilot-ready — demo mode/i);
    assert.match(
      await page.locator('#policies').innerText(),
      /Required before pilot\s*\(1\/10 required items configured\)/i
    );
    // Demo still has its AST-104 item, not AST-208
    assert.equal(
      await page.locator('[data-testid="card-quote-qty-AST-104"]').innerText(),
      'In quote: 1'
    );
    assert.equal(await page.locator('[data-testid="card-quote-qty-AST-208"]').count(), 0);

    // C. Mode Separation on non-Astrateq & invalid URL mode params
    await page.goto(`${LIVE_BASE_URL}/?store=northlink&mode=controlled-test`, {
      waitUntil: 'networkidle',
    });
    assert.equal(await page.locator('[data-testid="controlled-test-banner"]').count(), 0);
    assert.match(await page.locator('#policies').innerText(), /Not pilot-ready — demo mode/i);
    assert.match(await page.locator('footer').innerText(), /NorthLink Telematics/);

    await page.goto(`${LIVE_BASE_URL}/?mode=pilot-ready`, { waitUntil: 'networkidle' });
    assert.equal(await page.locator('[data-testid="controlled-test-banner"]').count(), 0);
    assert.match(await page.locator('#policies').innerText(), /Not pilot-ready — demo mode/i);

    await page.goto(`${LIVE_BASE_URL}/?mode=controlled-test`, { waitUntil: 'networkidle' });
    await page.locator('[data-testid="controlled-test-banner"]').waitFor({ state: 'visible' });
    await page.locator('[data-testid="switch-store-truenorth"]').click();
    assert.equal(await page.locator('[data-testid="controlled-test-banner"]').count(), 0);
    assert.equal(new URL(page.url()).searchParams.get('mode'), null);
    assert.match(await page.locator('#policies').innerText(), /Not pilot-ready — demo mode/i);

    await context.close();
  } finally {
    await browser.close();
  }
}

async function verifyIsolatedControlledTestE2ESubmissionAndEnvToggle() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rfq-ctrl-e2e-'));
  const prevEnv = { ...process.env };
  let server: http.Server | null = null;
  let vite: Awaited<ReturnType<typeof createViteServer>> | null = null;

  try {
    process.env.RFQ_TEST_LOCAL_STORE_PATH = path.join(tmpDir, 'rfqs.json');
    process.env.RFQ_TEST_MODE = 'true';
    process.env.EMAIL_DELIVERY_MODE = 'test-capture';
    process.env.RFQ_FROM_EMAIL = 'intake-redacted@test-sink.invalid';
    process.env.RFQ_RECIPIENT_ASTRATEQ = 'proto-owner-secret@test-sink.invalid';
    process.env.RFQ_ADMIN_TOKEN = 'test-admin-secret-token-xyz';
    process.env.RFQ_CONTROLLED_TEST_MODE = 'true';
    process.env.RFQ_PUBLIC_TEST_SUPPORT_PHONE = '+1 (416) 555-0148';

    clearTestCapturedEmails();
    resetMemoryRateLimits();

    const app = createApiApp();
    vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server!.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();

      // With RFQ_CONTROLLED_TEST_MODE=true, '/' activates Controlled Test Mode on Astrateq
      await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      await page.locator('[data-testid="controlled-test-banner"]').waitFor({ state: 'visible' });
      const policiesText = await page.locator('#policies').innerText();
      assert.match(policiesText, /\+1 \(416\) 555-0148/);
      assert.equal(policiesText.includes('proto-owner-secret'), false);
      assertNoSecretLeaks(policiesText, 'Isolated E2E policies');

      // Protected replay check panel is visible only in authorized controlled test mode & enforces token check
      const replayPanel = page.locator('[data-testid="protected-replay-check-panel"]');
      await replayPanel.waitFor({ state: 'visible' });
      await page.locator('[data-testid="replay-check-token-input"]').fill('wrong-token');
      await page.locator('[data-testid="run-replay-check-btn"]').click();
      await page.locator('[data-testid="replay-check-error"]').waitFor({ state: 'visible' });
      assert.match(await page.locator('[data-testid="replay-check-error"]').innerText(), /Unauthorized/i);

      await page.locator('[data-testid="replay-check-token-input"]').fill(process.env.RFQ_ADMIN_TOKEN!);
      await page.locator('[data-testid="run-replay-check-btn"]').click();
      const replayResultBox = page.locator('[data-testid="replay-check-result"]');
      await replayResultBox.waitFor({ state: 'visible' });
      const replayResultText = await replayResultBox.innerText();
      assert.match(replayResultText, /Idempotency Replay & Conflict Proof Passed/i);
      assert.match(replayResultText, /local-json \(durable: yes\)/i);
      assert.match(replayResultText, /Bypassed \(0 sent\)/i);
      assert.match(replayResultText, /HTTP 200 \(DUPLICATE_REPLAY\) · 1 record, 1 send/i);
      assert.match(replayResultText, /HTTP 409 \(IDEMPOTENCY_CONFLICT\) · 0 extra sends/i);
      assert.equal(replayResultText.includes(process.env.RFQ_ADMIN_TOKEN!), false);
      assertNoSecretLeaks(replayResultText, 'Protected Replay Check UI Result');

      // Submit a controlled test RFQ end-to-end
      await page.locator('[data-testid="add-to-quote-AST-208"]').click();
      await page.locator('[data-testid="quote-drawer"]').waitFor({ state: 'visible' });
      await page.locator('[data-testid="step1-continue-btn"]').click();

      await page.locator('#contact-full-name').fill('Dwayne Prototype Tester');
      await page.locator('#contact-company').fill('Prototype Verification Fleet');
      await page.locator('#contact-email').fill('tester@prototype-buyer.invalid');
      await page.locator('#contact-phone').fill('416-555-0188');
      await page.locator('[data-testid="step2-continue-btn"]').click();

      await page.locator('[data-testid="submit-rfq-btn"]').click();
      const confirmBox = page.locator('[data-testid="rfq-confirmation"]');
      await confirmBox.waitFor({ state: 'visible' });
      const confirmText = await confirmBox.innerText();
      assert.match(confirmText, /Controlled Test Mode · TEST RFQ/i);
      assert.match(confirmText, /Test quotation request submitted \(prototype testing only\)/);
      assert.match(
        confirmText,
        /test inbox receipt is pending screenshot verification, and no supplier mailbox receipt or commercial order processing is claimed/i
      );
      assert.match(confirmText, /TEST RFQs only, no commercial order, no payment, no fulfilment/);
      assertNoSecretLeaks(confirmText, 'Controlled Test confirmation UI');

      // Explicit 4-level delivery evidence checks
      assert.match(
        await page.locator('[data-testid="proof-level-frontend"]').innerText(),
        /Frontend confirmation[\s\S]*Displayed/i
      );
      assert.match(
        await page.locator('[data-testid="proof-level-durable"]').innerText(),
        /Durable RFQ recording[\s\S]*Recorded/i
      );
      assert.match(
        await page.locator('[data-testid="proof-level-provider"]').innerText(),
        /Mail provider acceptance[\s\S]*Mail provider accepted/i
      );
      assert.match(
        await page.locator('[data-testid="proof-level-mailbox"]').innerText(),
        /Test inbox receipt[\s\S]*Pending screenshot verification/i
      );

      const quoteId = (await page.locator('[data-testid="rfq-quote-id"]').innerText()).trim();
      assert.ok(quoteId.startsWith('RFQ-AST-'));

      // Captured email verifies [TEST RFQ] subject & prototype notice, with zero recipient leakage to UI
      const captured = getTestCapturedEmails();
      assert.equal(captured.length, 1);
      assert.match(captured[0].subject, /\[TEST RFQ — Astrateq Test Supplier \(prototype only\)\]/);
      assert.equal(captured[0].brand, 'Astrateq Test Supplier (prototype only)');

      // Verify /api/rfq/test-evidence records providerAccepted, providerAcceptedAt, and pending-screenshot-verification
      const evidenceRes = await fetch(`${baseUrl}/api/rfq/test-evidence`, {
        headers: { Authorization: `Bearer ${process.env.RFQ_ADMIN_TOKEN}` },
      });
      assert.equal(evidenceRes.status, 200);
      const evidenceJson = (await evidenceRes.json()) as {
        records: Array<Record<string, unknown>>;
      };
      const matchedRecord = evidenceJson.records.find((r) => r.quoteId === quoteId);
      assert.ok(matchedRecord);
      assert.equal(matchedRecord.rfqMode, 'controlled-test');
      assert.equal(matchedRecord.providerAccepted, true);
      assert.equal(typeof matchedRecord.providerAcceptedAt, 'string');
      assert.equal(matchedRecord.mailboxReceiptStatus, 'pending-screenshot-verification');
      assertNoSecretLeaks(JSON.stringify(evidenceJson), '/api/rfq/test-evidence');

      // Return to showroom clears draft state while confirmation stays reachable
      await page.locator('button:has-text("Return to showroom")').click();
      await page.locator('[data-testid="quote-drawer"]').waitFor({ state: 'hidden' });
      assert.equal((await page.locator('[data-testid="quote-line-item-count"]').innerText()).trim(), '0');
      assert.equal(await page.locator('[data-testid="card-quote-qty-AST-208"]').count(), 0);

      await page.locator('[data-testid="header-quote-list-btn"]').click();
      await page.locator('[data-testid="rfq-confirmation"]').waitFor({ state: 'visible' });

      // NorthLink and ?mode=demo stay in Public Demo Mode with replay check panel strictly hidden even when RFQ_TEST_MODE=true
      await page.goto(`${baseUrl}/?store=northlink`, { waitUntil: 'networkidle' });
      assert.equal(await page.locator('[data-testid="controlled-test-banner"]').count(), 0);
      assert.equal(await page.locator('[data-testid="protected-replay-check-panel"]').count(), 0);
      assert.match(await page.locator('#policies').innerText(), /Not pilot-ready — demo mode/i);

      await page.goto(`${baseUrl}/?mode=demo`, { waitUntil: 'networkidle' });
      assert.equal(await page.locator('[data-testid="controlled-test-banner"]').count(), 0);
      assert.equal(await page.locator('[data-testid="protected-replay-check-panel"]').count(), 0);

      // Truthful failure & quote data preservation when controlled test routing is missing
      delete process.env.RFQ_RECIPIENT_ASTRATEQ;
      delete process.env.RFQ_CONTROLLED_TEST_RECIPIENT;
      delete process.env.RFQ_TEST_RECIPIENT_ASTRATEQ;
      const failContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const failPage = await failContext.newPage();
      await failPage.goto(`${baseUrl}/?mode=controlled-test`, { waitUntil: 'networkidle' });
      await failPage.locator('[data-testid="add-to-quote-AST-104"]').click();
      await failPage.locator('[data-testid="quote-drawer"]').waitFor({ state: 'visible' });
      await failPage.locator('[data-testid="step1-continue-btn"]').click();
      await failPage.locator('#contact-full-name').fill('Failure Preservation Tester');
      await failPage.locator('#contact-company').fill('Fallback Fleet Inc');
      await failPage.locator('#contact-email').fill('fail-test@prototype-buyer.invalid');
      await failPage.locator('#contact-phone').fill('416-555-0177');
      await failPage.locator('[data-testid="step2-continue-btn"]').click();
      await failPage.locator('[data-testid="submit-rfq-btn"]').click();

      const errorBox = failPage.locator('[data-testid="rfq-submit-error"]');
      await errorBox.waitFor({ state: 'visible' });
      const errorText = await errorBox.innerText();
      assert.match(errorText, /test inbox destination or verified sender configuration is incomplete/i);
      assert.match(errorText, /Your entered quote data has been preserved/i);
      assert.match(errorText, /Test inbox receipt[\s\S]*Not verified/i);
      assertNoSecretLeaks(errorText, 'Controlled Test error UI');

      // Quote data & contact remain preserved on failure
      await failPage.locator('button:has-text("Edit Contact")').click();
      assert.equal(await failPage.locator('#contact-full-name').inputValue(), 'Failure Preservation Tester');
      await failContext.close();

      await context.close();
    } finally {
      await browser.close();
    }
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (vite) {
      await vite.close();
    }
    clearTestCapturedEmails();
    resetMemoryRateLimits();
    process.env = prevEnv;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  await verifyUnitAndBackendGuardrails();
  await verifyLiveServerAndBrowserModes();
  await verifyIsolatedControlledTestE2ESubmissionAndEnvToggle();
  console.log('verify-controlled-test-mode: ALL CHECKS PASSED');
}

main().catch((err) => {
  console.error('verify-controlled-test-mode FAILED:', err);
  process.exit(1);
});

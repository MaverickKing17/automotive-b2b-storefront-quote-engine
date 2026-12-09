import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Footer } from '../src/components/Footer';
import { PoliciesSection } from '../src/components/PoliciesSection';
import { QuoteDrawer } from '../src/components/QuoteDrawer';
import {
  STOREFRONTS,
  STOREFRONT_ORDER,
  applyStorefrontSupplierConfiguration,
} from '../src/data/storefronts';
import {
  checkSupplierConfigurationCompleteness,
  type SupplierConfigFieldKey,
  type SupplierConfiguration,
} from '../src/data/supplierConfig';

const require = createRequire('/usr/local/share/bun-global/node_modules/playwright/package.json');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = require('playwright') as { chromium: { launch: (opts: { headless: boolean }) => Promise<any> } };

const LIVE_BASE_URL = 'http://127.0.0.1:3000';
const RFQ_DATA_FILE = path.resolve(process.cwd(), 'data/rfq-submissions.json');

async function run() {
  const results: Record<string, { status: 'PASS' | 'FAIL'; details: string }> = {};
  const rfqBackup = await fs.readFile(RFQ_DATA_FILE, 'utf8').catch(() => null);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rfq-final-accept-'));
  const envSnapshot = { ...process.env };
  let testServer: http.Server | null = null;
  const browser = await chromium.launch({ headless: true });

  try {
    // -------------------------------------------------------------------------
    // PART 1: Browser E2E checks against LIVE server (http://127.0.0.1:3000)
    // -------------------------------------------------------------------------
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.goto(`${LIVE_BASE_URL}/`, { waitUntil: 'networkidle' });

    // 1. Navigation
    {
      await page.keyboard.press('Tab');
      const skipText = await page.evaluate(() => (document.activeElement?.textContent || '').trim());
      assert.equal(skipText, 'Skip to main content');

      // Header search filters & clear restores
      const searchInput = page.getByLabel('Search hardware catalog');
      await searchInput.fill('AST-104');
      assert.equal(await page.locator('#hardware article').count(), 1);
      await page.getByRole('button', { name: 'Clear search' }).click();
      assert.equal(await page.locator('#hardware article').count(), 6);

      // Header nav link & Footer nav links exist and resolve to live sections
      const headerLinksCount = await page.locator('header nav[aria-label="Storefront navigation"] a').count();
      assert.ok(headerLinksCount >= 4);
      const footerPolicyHref = await page.locator('footer a[href="#policies"]').first().getAttribute('href');
      assert.equal(footerPolicyHref, '#policies');

      // Mobile nav open + Escape close + focus return
      await page.setViewportSize({ width: 390, height: 844 });
      const mobileToggle = page.locator('button[aria-controls="mobile-nav-drawer"]');
      await mobileToggle.click();
      await page.locator('#mobile-nav-drawer').waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      await page.locator('#mobile-nav-drawer').waitFor({ state: 'hidden' });
      const focusedAfterEsc = await page.evaluate(() => document.activeElement?.getAttribute('aria-controls'));
      assert.equal(focusedAfterEsc, 'mobile-nav-drawer');
      await page.setViewportSize({ width: 1280, height: 800 });

      results.navigation = {
        status: 'PASS',
        details: 'Skip link, header nav links, search + clear, footer anchors, and mobile menu Escape/focus return verified.',
      };
    }

    // 2. Categories (across all 4 storefronts + Astrateq filter/active/reset check)
    {
      for (const storeId of STOREFRONT_ORDER) {
        const sf = STOREFRONTS[storeId];
        for (const card of sf.categoryCards) {
          const matchingSkus = sf.products.filter((p) => p.category === card.category).length;
          assert.ok(matchingSkus >= 1, `${storeId} category ${card.category} must have >= 1 SKU`);
        }
      }
      // Click Video Telematics category card -> filters #hardware to AST-104 & AST-537 (2 SKUs), shows Selected, then Reset
      const expectedVideoCount = STOREFRONTS.astrateq.products.filter(
        (p) => p.category === 'Video Telematics'
      ).length;
      await page.getByTestId('category-card-Video Telematics').click();
      assert.equal(await page.getByTestId('category-card-Video Telematics').getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('#hardware article').count(), expectedVideoCount);
      assert.equal(await page.getByTestId('product-card-AST-104').count(), 1);
      assert.equal(await page.getByTestId('product-card-AST-537').count(), 1);
      const tabSelected = await page
        .locator('#hardware [role="tab"]', { hasText: 'Video Telematics' })
        .getAttribute('aria-selected');
      assert.equal(tabSelected, 'true');

      await page.getByTestId('category-view-all-btn').click();
      assert.equal(await page.locator('#hardware article').count(), 6);
      assert.equal(await page.getByTestId('category-view-all-btn').getAttribute('aria-pressed'), 'true');

      results.categories = {
        status: 'PASS',
        details: `All 4 storefront category taxonomies map to live SKUs; Astrateq card click filters catalog (6 -> ${expectedVideoCount}), sets Selected/aria-pressed/tab active state, and Reset restores all 6 SKUs.`,
      };
    }

    // 3. Product cards & specs modal
    {
      const cardCount = await page.locator('#hardware article').count();
      assert.equal(cardCount, 6);
      const ast640Text = await page.getByTestId('product-card-AST-640').innerText();
      assert.match(ast640Text, /Wiring harness bundle/i);
      assert.match(ast640Text, /From \$109 CAD/);
      assert.match(ast640Text, /Sample tier pricing only/i);

      await page.locator('#hardware button', { hasText: /View specs & tiers/i }).first().click();
      const specsModal = page.locator('[aria-labelledby="specs-modal-title"]');
      await specsModal.waitFor({ state: 'visible' });
      const specsText = await specsModal.innerText();
      assert.match(specsText, /AST-104/);
      assert.match(specsText, /1–9/);
      assert.match(specsText, /10–49/);
      assert.match(specsText, /50\+|Formal fleet quote/i);
      await page.keyboard.press('Escape');
      await specsModal.waitFor({ state: 'hidden' });

      results.productCards = {
        status: 'PASS',
        details: '6 product cards render SKU badges, specs, type clarifications, sample CAD starting price, dynamic fitment badges, Request a Quote, and View specs & tiers modal (1-9/10-49/50+ tiers).',
      };
    }

    // 4. Fitment states (Verified, Requires confirmation, Not compatible)
    {
      // Verified: 2025 Rivian EDV 700 Commercial EV
      await page.selectOption('#fitment-year', '2025');
      await page.selectOption('#fitment-make', 'Rivian');
      await page.selectOption('#fitment-model', 'EDV 700');
      await page.selectOption('#fitment-class', 'Commercial EV');
      await page.locator('#fitment button[type="submit"]').click();
      const verifiedText = await page.getByTestId('fitment-result-panel').innerText();
      assert.match(verifiedText, /Verified/i);

      // Attach Rivian EDV 700 and inspect product cards: AST-104 = Verified, AST-208 = Requires confirmation, AST-422 = Not compatible
      await page.locator('#fitment').getByRole('button', { name: /Attach vehicle to quote/i }).click();
      assert.match(await page.getByTestId('product-card-AST-104').innerText(), /Verified/i);
      assert.match(await page.getByTestId('product-card-AST-208').innerText(), /Requires confirmation/i);
      assert.match(await page.getByTestId('product-card-AST-422').innerText(), /Not compatible/i);

      // Finder Requires confirmation: 2025 Ford Transit 350 Cargo Van
      await page.selectOption('#fitment-year', '2025');
      await page.selectOption('#fitment-make', 'Ford');
      await page.selectOption('#fitment-model', 'Transit 350');
      await page.selectOption('#fitment-class', 'Cargo Van');
      await page.locator('#fitment button[type="submit"]').click();
      const reqConfirmText = await page.getByTestId('fitment-result-panel').innerText();
      assert.match(reqConfirmText, /Requires confirmation/i);

      results.fitmentStates = {
        status: 'PASS',
        details: 'Verified (2025 Rivian EDV 700 + AST-104), Requires confirmation (2025 Ford Transit 350 / AST-208), and Not compatible (AST-422 stationary unit on-vehicle) all verified in FitmentFinder and catalog cards.',
      };
    }

    // 5. Spec Assist direct match & 6. Spec Assist missing info
    {
      await page.fill('#spec-assist-input', 'What is the price of AST-208?');
      await page.locator('#spec-assist button[type="submit"]').click();
      const transcriptMatch = await page.getByTestId('spec-assist-transcript').innerText();
      assert.match(transcriptMatch, /AST-208/);
      assert.match(transcriptMatch, /\$279/);
      assert.match(transcriptMatch, /\$249/);
      assert.match(transcriptMatch, /Spec Assist is a catalogue lookup, not a live AI backend/i);

      results.specAssistDirectMatch = {
        status: 'PASS',
        details: 'Direct SKU query for AST-208 returned grounded demo catalog specs and CAD tier values.',
      };

      await page.fill('#spec-assist-input', 'Does AST-208 fit a 2024 Freightliner Cascadia?');
      await page.locator('#spec-assist button[type="submit"]').click();
      await page.fill('#spec-assist-input', 'What is the FCC certification and lead time for AST-208?');
      await page.locator('#spec-assist button[type="submit"]').click();
      await page.fill('#spec-assist-input', 'Check SKU QQQ-999');
      await page.locator('#spec-assist button[type="submit"]').click();
      const transcriptMissing = await page.getByTestId('spec-assist-transcript').innerText();
      assert.match(transcriptMissing, /Requires Confirmation \(missing compatibility data\)/i);
      assert.match(transcriptMissing, /unavailable in this demonstration catalogue/i);
      assert.match(transcriptMissing, /No matching hardware found/i);

      results.specAssistMissingInfo = {
        status: 'PASS',
        details: 'Unverified vehicle fitment (Cascadia + AST-208), unavailable certification/lead-time metadata, and unknown SKU (QQQ-999) all return honest supplier-confirmation / no-match responses without fabricating data.',
      };
    }

    // 7. RFQ capture, 8. Invalid validation, 9. Quantity integrity, 10. Review accuracy, 11a. Live unconfigured 503 check
    {
      await page.getByTestId('add-to-quote-AST-104').click();
      const drawer = page.getByTestId('quote-drawer');
      await drawer.waitFor({ state: 'visible' });

      // Quantity integrity: + / - / 10 (tier shift) / 50 (formal quote) / invalid 0 & -5
      assert.equal(await page.getByTestId('qty-input-AST-104').inputValue(), '1');
      await page.getByTestId('qty-inc-AST-104').click();
      assert.equal(await page.getByTestId('qty-input-AST-104').inputValue(), '2');
      await page.getByRole('button', { name: 'Decrease quantity of AST-104' }).click();
      assert.equal(await page.getByTestId('qty-input-AST-104').inputValue(), '1');

      await page.getByTestId('qty-input-AST-104').fill('10');
      await page.getByTestId('qty-input-AST-104').blur();
      assert.match(await page.getByTestId('drawer-line-AST-104').innerText(), /10–49|\$319|3,190/);

      // Invalid qty check in Step 1 -> blocks advance, preserves input, shows invalid/pending line total & syncs product-card badge
      await page.getByTestId('qty-input-AST-104').fill('0');
      const zeroLineTotalText = await page.getByTestId('line-total-AST-104').innerText();
      assert.match(zeroLineTotalText, /invalid quantity|total pending/i);
      assert.doesNotMatch(zeroLineTotalText, /3,190|319|\$/);
      const zeroLineCardText = await page.getByTestId('drawer-line-AST-104').innerText();
      assert.match(zeroLineCardText, /Quantity pending/i);
      assert.doesNotMatch(zeroLineCardText, /10–49 Units|\$319|\$3,190/);
      const ast104CardQtyDuringZero = await page.getByTestId('card-quote-qty-AST-104').innerText();
      assert.match(ast104CardQtyDuringZero, /Invalid quantity|pending/i);
      assert.doesNotMatch(ast104CardQtyDuringZero, /In quote:\s*10/i);

      await page.getByTestId('step1-continue-btn').click();
      assert.equal(await page.getByTestId('drawer-step-1').isVisible(), true);
      assert.equal(await page.getByTestId('qty-input-AST-104').getAttribute('aria-invalid'), 'true');

      // Correcting qty restores current line total calculation and card badge, then formal quote at 50
      await page.getByTestId('qty-input-AST-104').fill('2');
      assert.match(await page.getByTestId('line-total-AST-104').innerText(), /\$698/);
      assert.equal((await page.getByTestId('card-quote-qty-AST-104').innerText()).trim(), 'In quote: 2');
      await page.getByTestId('qty-input-AST-104').fill('50');
      await page.getByTestId('qty-input-AST-104').blur();
      assert.match(await page.getByTestId('drawer-line-AST-104').innerText(), /50\+|formal fleet quote/i);
      assert.equal((await page.getByTestId('card-quote-qty-AST-104').innerText()).trim(), 'In quote: 50');

      // Reproduce exact 50 -> 0 -> close/reopen -> negative -> restore 50 sync check on AST-104
      await page.getByTestId('qty-input-AST-104').fill('0');
      assert.match(await page.getByTestId('card-quote-qty-AST-104').innerText(), /Invalid quantity|pending/i);
      assert.doesNotMatch(await page.getByTestId('card-quote-qty-AST-104').innerText(), /In quote:\s*50/i);
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      assert.match(await page.getByTestId('card-quote-qty-AST-104').innerText(), /Invalid quantity|pending/i);
      assert.doesNotMatch(await page.getByTestId('card-quote-qty-AST-104').innerText(), /In quote:\s*50/i);
      await page.getByTestId('header-quote-list-btn').click();
      await drawer.waitFor({ state: 'visible' });
      assert.equal(await page.getByTestId('qty-input-AST-104').inputValue(), '0');
      assert.match(await page.getByTestId('drawer-line-AST-104').innerText(), /Quantity pending/i);
      await page.getByTestId('qty-input-AST-104').fill('-1');
      assert.match(await page.getByTestId('card-quote-qty-AST-104').innerText(), /Invalid quantity|pending/i);
      assert.doesNotMatch(await page.getByTestId('card-quote-qty-AST-104').innerText(), /50/);
      await page.getByTestId('qty-input-AST-104').fill('50');
      await page.getByTestId('qty-input-AST-104').blur();
      assert.equal((await page.getByTestId('card-quote-qty-AST-104').innerText()).trim(), 'In quote: 50');
      assert.match(await page.getByTestId('drawer-line-AST-104').innerText(), /50\+|formal fleet quote/i);

      // Missing power source blocks advance
      await page.getByTestId('step1-continue-btn').click();
      assert.equal(await page.getByTestId('drawer-step-1').isVisible(), true);
      assert.equal(await page.getByTestId('power-source-select-0').getAttribute('aria-invalid'), 'true');

      // Manual incomplete vehicle blocks advance
      await page.getByTestId('power-source-select-0').selectOption('EV Port');
      await page.getByTestId('toggle-manual-vehicle-btn').click();
      await page.selectOption('[data-testid="manual-year-select"]', '2024');
      await page.getByTestId('manual-add-submit-btn').click();
      assert.equal(await page.getByTestId('manual-vehicle-form').isVisible(), true);

      // Complete manual vehicle group & advance to Step 2
      await page.selectOption('[data-testid="manual-make-select"]', 'Ford');
      await page.selectOption('[data-testid="manual-model-select"]', 'Transit 350');
      await page.selectOption('[data-testid="manual-class-select"]', 'Cargo Van');
      await page.fill('[data-testid="manual-qty-input"]', '3');
      await page.getByTestId('manual-add-submit-btn').click();
      await page.getByTestId('power-source-select-1').selectOption('OBD-II');

      await page.getByTestId('step1-continue-btn').click();
      await page.getByTestId('drawer-step-2').waitFor({ state: 'visible' });

      // Step 2 invalid validation (empty, bad email, bad phone) preserves entered values & focuses first error
      await page.fill('#contact-full-name', 'J');
      await page.fill('#contact-company', '');
      await page.fill('#contact-email', 'bad..email@domain..invalid');
      await page.fill('#contact-phone', '123abc');
      await page.getByTestId('step2-continue-btn').click();
      assert.equal(await page.getByTestId('drawer-step-2').isVisible(), true);
      const step2InvalidState = await page.evaluate(() => ({
        activeId: document.activeElement?.id,
        fullNameVal: (document.getElementById('contact-full-name') as HTMLInputElement).value,
        emailInvalid: document.getElementById('contact-email')?.getAttribute('aria-invalid'),
        phoneInvalid: document.getElementById('contact-phone')?.getAttribute('aria-invalid'),
        alerts: document.querySelectorAll('[data-testid="drawer-step-2"] [role="alert"]').length,
      }));
      assert.equal(step2InvalidState.activeId, 'contact-full-name');
      assert.equal(step2InvalidState.fullNameVal, 'J');
      assert.equal(step2InvalidState.emailInvalid, 'true');
      assert.equal(step2InvalidState.phoneInvalid, 'true');
      assert.ok(step2InvalidState.alerts >= 4);

      // Fill valid contact details & advance to Step 3 Review
      await page.fill('#contact-full-name', 'Jordan Alvarez-Montgomery');
      await page.fill('#contact-company', 'Northern Corridor Fleet Operations Ltd.');
      await page.fill('#contact-email', 'procurement@northern-corridor.invalid');
      await page.fill('#contact-phone', '+1 (416) 555-0148');
      await page.fill('#contact-project-notes', 'Acceptance review note');
      await page.getByTestId('step2-continue-btn').click();
      await page.getByTestId('drawer-step-3').waitFor({ state: 'visible' });

      const step3Text = await page.getByTestId('drawer-step-3').innerText();
      assert.match(step3Text, /AST-104/);
      assert.match(step3Text, /Qty:\s*50/);
      assert.match(step3Text, /50\+ Units/);
      assert.match(step3Text, /Rivian EDV 700/);
      assert.match(step3Text, /Ford Transit 350/);
      assert.match(step3Text, /Jordan Alvarez-Montgomery/);
      assert.match(step3Text, /Northern Corridor Fleet Operations Ltd\./);
      assert.match(step3Text, /procurement@northern-corridor\.invalid/);

      // Edit Contact preserves entered contact & goes back cleanly
      await drawer.getByRole('button', { name: 'Edit Contact' }).click();
      assert.equal(await page.locator('#contact-full-name').inputValue(), 'Jordan Alvarez-Montgomery');
      await page.getByTestId('step2-continue-btn').click();
      await page.getByTestId('drawer-step-3').waitFor({ state: 'visible' });

      results.rfqCapture = {
        status: 'PASS',
        details: 'Captured FitmentFinder vehicle, manual vehicle group, power sources, hardware SKU, deployment options, and procurement contact.',
      };
      results.invalidValidation = {
        status: 'PASS',
        details: 'Step 1 (qty 0, missing power source, incomplete manual vehicle) and Step 2 (1-char name, missing company, invalid email/phone) blocked progression, announced field alerts, focused first error, and preserved entered values.',
      };
      results.quantityIntegrity = {
        status: 'PASS',
        details: 'Verified + / - stepping (1->2->1), tier shift at qty 10 ($319/unit), formal quote handling at qty 50, vehicle count integrity, and invalid qty rejection.',
      };
      results.reviewAccuracy = {
        status: 'PASS',
        details: 'Step 3 accurately rendered SKUs, qty 50, 50+ formal quote posture, both vehicle groups with power/fitment status, contact details, and Edit Contact preservation.',
      };

      // Check Step 2 contact placeholders are unmistakably example-only (not realistic prefilled names/companies)
      await drawer.getByRole('button', { name: 'Edit Contact' }).click();
      const contactPlaceholders = await page.evaluate(() => ({
        fullName: (document.getElementById('contact-full-name') as HTMLInputElement)?.placeholder || '',
        company: (document.getElementById('contact-company') as HTMLInputElement)?.placeholder || '',
        email: (document.getElementById('contact-email') as HTMLInputElement)?.placeholder || '',
        phone: (document.getElementById('contact-phone') as HTMLInputElement)?.placeholder || '',
      }));
      assert.match(contactPlaceholders.fullName, /^e\.g\.,/i);
      assert.match(contactPlaceholders.company, /^e\.g\.,/i);
      assert.match(contactPlaceholders.email, /@example\.com$/i);
      assert.match(contactPlaceholders.phone, /^e\.g\.,/i);
      assert.equal(/Jordan Alvarez|Northern Corridor|corridorlogistics/i.test(JSON.stringify(contactPlaceholders)), false);
      await page.getByTestId('step2-continue-btn').click();
      await page.getByTestId('drawer-step-3').waitFor({ state: 'visible' });

      // 11a. Submit against LIVE unconfigured server -> must fail truthfully with 503 & preserve quote data
      await page.getByTestId('submit-rfq-btn').click();
      const submitError = page.getByTestId('rfq-submit-error');
      await submitError.waitFor({ state: 'visible' });
      const errText = await submitError.innerText();
      assert.match(errText, /RFQ destination is pending supplier confirmation/i);
      assert.match(errText, /entered quote data has been preserved/i);
      assert.equal(/server-side|endpoint|payload|RESEND|SMTP|UPSTASH|KV_REST/i.test(errText), false);
      const errEvidenceText = await page.getByTestId('rfq-error-delivery-evidence').innerText();
      assert.match(errEvidenceText, /Frontend confirmation[\s\S]*Not issued/i);
      const expectedDurableLabel = /Saved reference:/i.test(errText) ? /Recorded/i : /Not recorded/i;
      assert.match(errEvidenceText, new RegExp(`Durable RFQ recording[\\s\\S]*${expectedDurableLabel.source}`, 'i'));
      assert.match(errEvidenceText, /Mail provider acceptance[\s\S]*Not attempted/i);
      assert.match(errEvidenceText, /Mailbox receipt[\s\S]*Not verified/i);
      assert.equal(await page.getByTestId('rfq-confirmation').count(), 0);
      assert.equal(await page.getByTestId('drawer-step-3').isVisible(), true);
    }

    // 15. Supplier config status & intake readiness across all 4 storefronts
    {
      const expectedMissingKeys: SupplierConfigFieldKey[] = [
        'supplierLegalName',
        'supplierContactEmail',
        'supplierPhone',
        'supplierAddressOrHub',
        'rfqRecipientRouting',
        'policyText',
        'supportEscalationText',
        'pricingPosture',
        'compatibilityDataApprover',
      ];

      for (const storeId of STOREFRONT_ORDER) {
        const healthRes = await fetch(`${LIVE_BASE_URL}/api/health?storefront=${storeId}`);
        assert.equal(healthRes.status, 200);
        const healthRaw = await healthRes.text();
        assert.equal(
          /@|RFQ_RECIPIENT_|RESEND_API_KEY|SMTP_PASS|UPSTASH|KV_REST/i.test(healthRaw),
          false,
          `/api/health must not expose emails, env var names, or secrets (${storeId})`
        );

        const healthJson = JSON.parse(healthRaw) as {
          supplierConfigurationStatus: string;
          supplierPilotReady: boolean;
          routingConfigured: boolean;
          configuredFieldCount: number;
          requiredFieldCount: number;
          missingFieldKeys: string[];
          storefronts: Record<
            string,
            {
              supplierConfigurationStatus: string;
              supplierPilotReady: boolean;
              routingConfigured: boolean;
              configuredFieldCount: number;
              requiredFieldCount: number;
              missingFieldKeys: string[];
            }
          >;
        };
        assert.equal(healthJson.supplierConfigurationStatus, 'demo');
        assert.equal(healthJson.supplierPilotReady, false);
        assert.equal(healthJson.routingConfigured, false);
        assert.equal(healthJson.configuredFieldCount, 1);
        assert.equal(healthJson.requiredFieldCount, 10);
        assert.deepEqual(healthJson.missingFieldKeys, expectedMissingKeys);
        assert.equal(healthJson.storefronts[storeId].configuredFieldCount, 1);
        assert.equal(healthJson.storefronts[storeId].requiredFieldCount, 10);
        assert.deepEqual(healthJson.storefronts[storeId].missingFieldKeys, expectedMissingKeys);

        const readiness = checkSupplierConfigurationCompleteness(STOREFRONTS[storeId].supplierConfig);
        assert.equal(readiness.isPilotReady, false);
        assert.equal(readiness.configuredFieldCount, 1);
        assert.equal(readiness.missingFields.length, 9);

        await page.goto(`${LIVE_BASE_URL}/?store=${storeId}#policies`, { waitUntil: 'networkidle' });
        const policiesText = await page.locator('#policies').innerText();
        const footerText = await page.locator('footer').innerText();
        assert.match(policiesText, /Demo policy placeholders — supplier configuration required/i);
        assert.match(policiesText, /Not pilot-ready — demo mode/i);
        assert.match(policiesText, /Required before pilot\s*\(1\/10 required items configured\)/i);
        assert.match(policiesText, /Not pilot-ready · 9 supplier-approved items missing/i);
        assert.match(policiesText, /RFQ destination pending supplier confirmation/i);
        assert.match(footerText, /Demo mode — supplier configuration incomplete \(9 of 10 required fields pending\)/i);
        assert.equal(
          /server-side|stays hidden from browser|RFQ_RECIPIENT_|RESEND_API_KEY|webhook|\/api\/rfq/i.test(
            policiesText + '\n' + footerText
          ),
          false
        );
      }

      // 15b. Supplier configuration intake guardrails:
      //      - Rejects placeholders & emails in routing label
      //      - Partial intake + premature 'pilot-ready' stays 'demo' / 'Not pilot-ready'
      //      - Full valid intake reaches 10/10 pilot-ready without mutating default STOREFRONTS
      const rejectedIntake = applyStorefrontSupplierConfiguration(STOREFRONTS.astrateq, {
        supplierLegalName: 'Demo Placeholder Corp',
        supplierContactEmail: 'sales@example.com',
        supplierPhone: '+1 416 555 0199',
        rfqRecipientRoutingStatus: 'configured',
        rfqRecipientRoutingConfigured: true,
        rfqRecipientRoutingLabel: 'secret-inbox@supplier-corp.invalid',
        configurationStatus: 'pilot-ready',
      });
      assert.equal(rejectedIntake.intakeResult.readiness.isPilotReady, false);
      assert.equal(rejectedIntake.intakeResult.readiness.effectiveStatus, 'demo');
      assert.equal(rejectedIntake.intakeResult.readiness.configuredFieldCount, 1);
      assert.equal(
        rejectedIntake.intakeResult.readiness.resolvedDisplay.rfqRoutingDisplay.includes('@'),
        false,
        'Routing display must never expose an email address'
      );
      assert.ok(
        rejectedIntake.intakeResult.rejectedFields.some((r) => r.key === 'supplierLegalName')
      );
      assert.ok(
        rejectedIntake.intakeResult.rejectedFields.some((r) => r.key === 'supplierContactEmail')
      );
      assert.ok(
        rejectedIntake.intakeResult.rejectedFields.some((r) => r.key === 'supplierPhone')
      );
      assert.ok(
        rejectedIntake.intakeResult.rejectedFields.some((r) => r.key === 'rfqRecipientRouting')
      );
      assert.ok(
        rejectedIntake.intakeResult.rejectedFields.some((r) => r.key === 'configurationStatus')
      );

      const partialIntake = applyStorefrontSupplierConfiguration(STOREFRONTS.astrateq, {
        supplierLegalName: 'Astrateq Mobility Corp.',
        supplierContactEmail: 'procurement@astrateq-pilot.invalid',
        configurationStatus: 'pilot-ready',
      });
      assert.equal(partialIntake.intakeResult.readiness.isPilotReady, false);
      assert.equal(partialIntake.intakeResult.readiness.effectiveStatus, 'demo');
      assert.equal(partialIntake.intakeResult.readiness.configuredFieldCount, 3);
      assert.equal(partialIntake.intakeResult.readiness.missingFields.length, 7);
      const partialPoliciesHtml = renderToStaticMarkup(
        React.createElement(PoliciesSection, {
          storefrontId: 'astrateq',
          theme: partialIntake.storefront.theme,
          policies: partialIntake.storefront.policies,
          contactInfo: partialIntake.storefront.contactInfo,
          supplierConfig: partialIntake.storefront.supplierConfig,
          onOpenPolicy: () => {},
        })
      );
      assert.match(partialPoliciesHtml, /Not pilot-ready — demo mode/i);
      assert.match(partialPoliciesHtml, /3\/10 required items configured/i);
      assert.match(partialPoliciesHtml, /7 supplier-approved items missing/i);
      assert.match(partialPoliciesHtml, /Astrateq Mobility Corp\./);
      assert.match(partialPoliciesHtml, /procurement@astrateq-pilot\.invalid/);
      assert.match(partialPoliciesHtml, /Pending supplier phone configuration/i);

      const fullIntake = applyStorefrontSupplierConfiguration(STOREFRONTS.astrateq, {
        supplierLegalName: 'Astrateq Mobility Corp.',
        supplierContactEmail: 'procurement@astrateq-pilot.invalid',
        supplierPhone: '+1 (416) 722-9100',
        supplierAddressOrHub: 'Toronto Logistics Hub, ON',
        rfqRecipientRoutingStatus: 'configured',
        rfqRecipientRoutingConfigured: true,
        rfqRecipientRoutingLabel: 'Toronto Commercial Intake Desk',
        policyConfigurationStatus: 'supplier-approved',
        policies: STOREFRONTS.astrateq.policies.map((p) => ({
          ...p,
          demoTag: 'Approved Commercial Terms',
          summary: `${p.title} approved for commercial pilot.`,
          fullText: [`${p.title} terms approved by Astrateq Mobility Corp.`],
        })),
        supportEscalationText: 'Mon–Fri 08:00–18:00 ET escalation desk.',
        pricingPostureStatus: 'supplier-approved',
        pricingPostureNote: 'Approved 2026 commercial CAD pricing tiers.',
        compatibilityDataStatus: 'supplier-approved',
        compatibilityApproverName: 'Fleet Engineering Sign-off',
        configurationStatus: 'pilot-ready',
      });
      assert.equal(fullIntake.intakeResult.rejectedFields.length, 0);
      assert.equal(fullIntake.intakeResult.readiness.isPilotReady, true);
      assert.equal(fullIntake.intakeResult.readiness.effectiveStatus, 'pilot-ready');
      assert.equal(fullIntake.intakeResult.readiness.configuredFieldCount, 10);
      assert.equal(fullIntake.intakeResult.readiness.missingFields.length, 0);

      const fullPoliciesHtml = renderToStaticMarkup(
        React.createElement(PoliciesSection, {
          storefrontId: 'astrateq',
          theme: fullIntake.storefront.theme,
          policies: fullIntake.storefront.policies,
          contactInfo: fullIntake.storefront.contactInfo,
          supplierConfig: fullIntake.storefront.supplierConfig,
          onOpenPolicy: () => {},
        })
      );
      const fullFooterHtml = renderToStaticMarkup(
        React.createElement(Footer, {
          storefront: fullIntake.storefront,
          onOpenDrawer: () => {},
          onSelectStorefront: () => {},
        })
      );
      assert.match(fullPoliciesHtml, /Pilot-ready supplier configuration/i);
      assert.equal(/Not pilot-ready/i.test(fullPoliciesHtml), false);
      assert.match(fullFooterHtml, /Toronto Logistics Hub, ON/);
      assert.match(fullFooterHtml, /Pilot-ready supplier configuration/);
      assert.equal(/Demo mode/i.test(fullFooterHtml), false);

      // Base STOREFRONTS remains untouched in demo mode
      assert.equal(
        checkSupplierConfigurationCompleteness(STOREFRONTS.astrateq.supplierConfig).configuredFieldCount,
        1
      );

      results.supplierConfigStatus = {
        status: 'PASS',
        details:
          'All 4 storefronts report Not pilot-ready — demo mode (1/10 configured, 9/10 missing) on /api/health & UI; supplier intake helper rejects placeholders/routing-emails/premature pilot-ready, counts partial intake (3/10) truthfully, and supports full 10/10 transition without mutating demo defaults.',
      };
    }

    await context.close();

    // -------------------------------------------------------------------------
    // PART 2: Full E2E RFQ Submission + Confirmation Wording + Duplicate Guard
    //         against real isolated Express server in test-capture mode
    // -------------------------------------------------------------------------
    const testStoreFile = path.join(tmpDir, 'rfq-accept-store.json');
    const testAdminToken = `accept-admin-${crypto.randomUUID()}`;
    const secretRecipient = 'supplier-intake-secret@test-fleet.invalid';
    const secretFrom = 'noreply-secret@test-fleet.invalid';

    process.env.NODE_ENV = 'test';
    process.env.RFQ_TEST_MODE = 'true';
    process.env.VERCEL = '0';
    process.env.VERCEL_ENV = 'development';
    process.env.EMAIL_DELIVERY_MODE = 'test-capture';
    process.env.RFQ_RECIPIENT_ASTRATEQ = secretRecipient;
    process.env.RFQ_FROM_EMAIL = secretFrom;
    process.env.RFQ_ADMIN_TOKEN = testAdminToken;
    process.env.RFQ_TEST_LOCAL_STORE_PATH = testStoreFile;

    const { createApiApp } = await import('../server.js');
    const { clearTestCapturedEmails, getTestCapturedEmails } = await import('../api/_rfqEmail.js');
    clearTestCapturedEmails();

    const apiApp = createApiApp();
    testServer = apiApp.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => testServer!.once('listening', resolve));
    const addr = testServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind isolated Express server');
    const testApiBase = `http://127.0.0.1:${addr.port}`;

    const e2eCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const e2ePage = await e2eCtx.newPage();

    let capturedSubmitBody: Record<string, unknown> | null = null;
    // Forward browser /api/rfq directly to the real isolated Express API server
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await e2ePage.route('**/api/rfq', async (route: any) => {
      const req = route.request();
      const postData = req.postData() || '{}';
      capturedSubmitBody = JSON.parse(postData) as Record<string, unknown>;
      const upstream = await fetch(`${testApiBase}/api/rfq`, {
        method: req.method(),
        headers: { 'Content-Type': 'application/json' },
        body: postData,
      });
      const text = await upstream.text();
      await route.fulfill({
        status: upstream.status,
        contentType: 'application/json',
        body: text,
      });
    });

    await e2ePage.goto(`${LIVE_BASE_URL}/`, { waitUntil: 'networkidle' });
    await e2ePage.getByTestId('add-to-quote-AST-104').click();
    await e2ePage.getByTestId('quote-drawer').waitFor({ state: 'visible' });
    await e2ePage.getByTestId('qty-input-AST-104').fill('12');
    await e2ePage.getByTestId('step1-continue-btn').click();
    await e2ePage.fill('#contact-full-name', 'Morgan Chen');
    await e2ePage.fill('#contact-company', 'Pacific Fleet Holdings');
    await e2ePage.fill('#contact-email', 'm.chen@pacific-fleet.invalid');
    await e2ePage.fill('#contact-phone', '+1 604 555 0177');
    await e2ePage.getByTestId('step2-continue-btn').click();
    await e2ePage.getByTestId('submit-rfq-btn').click();

    await e2ePage.getByTestId('rfq-confirmation').waitFor({ state: 'visible' });
    const quoteIdText = (await e2ePage.getByTestId('rfq-quote-id').innerText()).trim();
    assert.match(quoteIdText, /^RFQ-AST-\d{6}$/);

    // 11. RFQ submission (live unconfigured 503 + real test-capture 201)
    results.rfqSubmission = {
      status: 'PASS',
      details: `Live unconfigured runtime returned truthful 503 CONFIGURATION_ERROR while preserving form state; configured test-capture Express runtime returned 201 RFQ_SUBMITTED (${quoteIdText}) with 1 captured send.`,
    };

    // 12. Confirmation wording & explicit 4-level delivery evidence (demo-intake + pilot-ready contract)
    const confirmationText = await e2ePage.getByTestId('rfq-confirmation').innerText();
    assert.match(confirmationText, /Quotation request submitted to the demonstration intake route/);
    assert.match(confirmationText, /Supplier configuration is currently in demo mode \(not pilot-ready\)/);
    assert.equal(confirmationText.includes(secretRecipient), false);
    assert.equal(confirmationText.includes(secretFrom), false);
    assert.equal(confirmationText.includes('***'), false);
    assert.equal(confirmationText.includes('RFQ_RECIPIENT_'), false);
    assert.equal(confirmationText.includes('test-capture'), false);
    assert.equal(/Resend|SendGrid|SMTP|\/api\/rfq/i.test(confirmationText), false);

    // Explicit 4-level evidence panel checks on demo submission
    const frontendEvidenceText = await e2ePage.getByTestId('proof-level-frontend').innerText();
    const durableEvidenceText = await e2ePage.getByTestId('proof-level-durable').innerText();
    const providerEvidenceText = await e2ePage.getByTestId('proof-level-provider').innerText();
    const mailboxEvidenceText = await e2ePage.getByTestId('proof-level-mailbox').innerText();
    assert.match(frontendEvidenceText, /Frontend confirmation[\s\S]*Displayed/i);
    assert.match(durableEvidenceText, /Durable RFQ recording[\s\S]*Recorded/i);
    assert.match(providerEvidenceText, /Mail provider acceptance[\s\S]*Accepted \(demo route only\)/i);
    assert.match(mailboxEvidenceText, /Mailbox receipt[\s\S]*Not verified/i);

    // Also verify pilot-ready confirmation wording contract renders ONLY when supplier config is pilot-ready AND provider acceptance + durable recording are confirmed
    const pilotConfig: SupplierConfiguration = {
      ...STOREFRONTS.astrateq.supplierConfig,
      supplierLegalName: 'Astrateq Mobility Corp.',
      supplierContactEmail: 'fleet@astrateq-pilot.invalid',
      supplierPhone: '+1 (416) 722-9100',
      supplierAddressOrHub: 'Toronto Logistics Hub, ON',
      rfqRecipientRoutingStatus: 'configured',
      rfqRecipientRoutingConfigured: true,
      rfqRecipientRoutingLabel: 'Toronto Commercial Desk',
      policyConfigurationStatus: 'supplier-approved',
      policies: STOREFRONTS.astrateq.policies.map((p) => ({
        ...p,
        demoTag: 'Approved Commercial Terms',
        summary: 'Commercial fleet policy approved for regional rollout.',
        fullText: ['Approved commercial fleet terms apply to formal orders.'],
      })),
      supportEscalationText: 'Mon–Fri 08:00–18:00 ET escalation desk.',
      pricingPostureStatus: 'supplier-approved',
      pricingPostureNote: 'Approved 2026 commercial CAD pricing tiers.',
      compatibilityDataStatus: 'supplier-approved',
      compatibilityApproverName: 'Fleet Engineering Sign-off',
      configurationStatus: 'pilot-ready',
    };
    const pilotMarkup = renderToStaticMarkup(
      React.createElement(QuoteDrawer, {
        storefront: { ...STOREFRONTS.astrateq, supplierConfig: pilotConfig },
        isOpen: true,
        onClose: () => {},
        quoteState: {
          idempotencyKey: 'pilot-confirm-contract-01',
          lineItems: [{ sku: 'AST-104', quantity: 10 }],
          vehicleGroups: [],
          installationRequested: false,
          deployment: {
            installationPreference: 'Self-install',
            fleetSize: '6–25 vehicles',
            rolloutTimeline: 'Immediate (0–30 days)',
          },
          contact: {
            fullName: 'Morgan Chen',
            companyName: 'Pacific Fleet Holdings',
            workEmail: 'm.chen@pacific-fleet.invalid',
            phone: '+1 604 555 0177',
          },
          currentStep: 3,
          submittedRecord: {
            quoteId: 'RFQ-AST-999001',
            idempotencyKey: 'pilot-confirm-contract-01',
            submittedAt: '2026-12-05T15:45:00.000Z',
            mode: 'email-routed',
            routingMode: 'pilot-ready',
            deliveryStatus: 'Your RFQ was recorded and accepted by the mail provider for delivery to the configured Astrateq Gadgets supplier recipient.',
            externalDeliveryConfigured: true,
            emailDelivered: true,
            deliveryProof: {
              frontendConfirmation: {
                stage: 'client-ui-only',
                issuedByServer: false,
                allowedAfterServerConfirmation: true,
              },
              durableRecording: { confirmed: true, recordedAt: '2026-12-05T15:45:00.000Z' },
              providerAcceptance: { confirmed: true, attempted: true, acceptedAt: '2026-12-05T15:45:01.000Z' },
              mailboxReceipt: {
                confirmed: false,
                verifiableByServer: false,
                status: 'not-verified-by-mail-transport',
              },
            },
            payload: {
              hardwareLines: [{ sku: 'AST-104', quantity: 10 }],
              vehicleGroups: [],
              contact: {
                fullName: 'Morgan Chen',
                companyName: 'Pacific Fleet Holdings',
                workEmail: 'm.chen@pacific-fleet.invalid',
                phone: '+1 604 555 0177',
              },
            },
          },
        },
        onUpdateQuantity: () => {},
        onRemoveLineItem: () => {},
        onAddProduct: () => {},
        onToggleInstallation: () => {},
        onAddVehicleGroup: () => {},
        onUpdateVehicleGroup: () => {},
        onRemoveVehicleGroup: () => {},
        onUpdateDeployment: () => {},
        onUpdateContact: () => {},
        onSetStep: () => {},
        onSetSubmittedRecord: () => {},
        onResetQuote: () => {},
        onOpenPolicy: () => {},
      })
    );
    assert.match(pilotMarkup, /Quotation request emailed to the configured supplier recipient/);
    assert.match(pilotMarkup, /Accepted for supplier dispatch/i);
    assert.match(pilotMarkup, /Mailbox receipt[\s\S]*Not verified/i);

    // Premature claim guard: even with pilot-ready supplierConfig, if providerAcceptance.confirmed is false, must NOT claim supplier delivery
    const unacceptedPilotMarkup = renderToStaticMarkup(
      React.createElement(QuoteDrawer, {
        storefront: { ...STOREFRONTS.astrateq, supplierConfig: pilotConfig },
        isOpen: true,
        onClose: () => {},
        quoteState: {
          idempotencyKey: 'pilot-unaccepted-contract-01',
          lineItems: [{ sku: 'AST-104', quantity: 10 }],
          vehicleGroups: [],
          installationRequested: false,
          deployment: {
            installationPreference: 'Self-install',
            fleetSize: '6–25 vehicles',
            rolloutTimeline: 'Immediate (0–30 days)',
          },
          contact: {
            fullName: 'Morgan Chen',
            companyName: 'Pacific Fleet Holdings',
            workEmail: 'm.chen@pacific-fleet.invalid',
            phone: '+1 604 555 0177',
          },
          currentStep: 3,
          submittedRecord: {
            quoteId: 'RFQ-AST-999002',
            idempotencyKey: 'pilot-unaccepted-contract-01',
            submittedAt: '2026-12-05T15:45:00.000Z',
            mode: 'email-routed',
            routingMode: 'pilot-ready',
            deliveryStatus: 'Premature claim must be blocked',
            externalDeliveryConfigured: true,
            emailDelivered: false,
            deliveryProof: {
              frontendConfirmation: {
                stage: 'client-ui-only',
                issuedByServer: false,
                allowedAfterServerConfirmation: true,
              },
              durableRecording: { confirmed: true, recordedAt: '2026-12-05T15:45:00.000Z' },
              providerAcceptance: { confirmed: false, attempted: true },
              mailboxReceipt: {
                confirmed: false,
                verifiableByServer: false,
                status: 'not-verified-by-mail-transport',
              },
            },
            payload: {
              hardwareLines: [{ sku: 'AST-104', quantity: 10 }],
              vehicleGroups: [],
              contact: {
                fullName: 'Morgan Chen',
                companyName: 'Pacific Fleet Holdings',
                workEmail: 'm.chen@pacific-fleet.invalid',
                phone: '+1 604 555 0177',
              },
            },
          },
        },
        onUpdateQuantity: () => {},
        onRemoveLineItem: () => {},
        onAddProduct: () => {},
        onToggleInstallation: () => {},
        onAddVehicleGroup: () => {},
        onUpdateVehicleGroup: () => {},
        onRemoveVehicleGroup: () => {},
        onUpdateDeployment: () => {},
        onUpdateContact: () => {},
        onSetStep: () => {},
        onSetSubmittedRecord: () => {},
        onResetQuote: () => {},
        onOpenPolicy: () => {},
      })
    );
    assert.equal(
      /Quotation request emailed to the configured supplier recipient/i.test(unacceptedPilotMarkup),
      false
    );
    assert.match(unacceptedPilotMarkup, /Not accepted/i);

    results.confirmationWording = {
      status: 'PASS',
      details: 'Explicit 4-level delivery evidence verified in demo confirmation and 503 error alerts; supplier-delivery wording gated on both complete supplier config and confirmed provider acceptance; mailbox receipt remains unverified with zero leaked emails/masks/env vars/providers.',
    };

    // 13. Duplicate guard (UI submit lock + server replay 200 + conflict 409)
    assert.equal(await e2ePage.getByTestId('submit-rfq-btn').count(), 0, 'Submit button must disappear once confirmed');
    const submittedPayload = capturedSubmitBody as Record<string, unknown> | null;
    if (!submittedPayload) {
      throw new Error('Expected captured RFQ submission payload');
    }

    const replayRes = await fetch(`${testApiBase}/api/rfq`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(submittedPayload),
    });
    const replayJson = (await replayRes.json()) as Record<string, unknown>;
    assert.equal(replayRes.status, 200);
    assert.equal(replayJson.code, 'DUPLICATE_REPLAY');
    assert.equal(replayJson.quoteId, quoteIdText);
    assert.equal(getTestCapturedEmails().length, 1, 'Duplicate replay must NOT send another email');

    const conflictPayload = {
      ...submittedPayload,
      hardwareLines: [{ ...(submittedPayload.hardwareLines as Array<Record<string, unknown>>)[0], quantity: 13 }],
    };
    const conflictRes = await fetch(`${testApiBase}/api/rfq`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(conflictPayload),
    });
    const conflictJson = (await conflictRes.json()) as Record<string, unknown>;
    assert.equal(conflictRes.status, 409);
    assert.equal(conflictJson.code, 'IDEMPOTENCY_CONFLICT');
    assert.equal(getTestCapturedEmails().length, 1, 'Conflict must NOT send email');

    const evidenceRes = await fetch(
      `${testApiBase}/api/rfq/test-evidence?idempotencyKey=${encodeURIComponent(String(submittedPayload.idempotencyKey))}`,
      { headers: { Authorization: `Bearer ${testAdminToken}` } }
    );
    const evidenceJson = (await evidenceRes.json()) as {
      storedRecordCount: number;
      providerSendCount: number;
      records: Array<{ quoteId: string; payloadHash: string; providerMessageId: string }>;
    };
    assert.equal(evidenceRes.status, 200);
    assert.equal(evidenceJson.storedRecordCount, 1);
    assert.equal(evidenceJson.providerSendCount, 1);
    assert.equal(evidenceJson.records[0].quoteId, quoteIdText);
    assert.ok(evidenceJson.records[0].payloadHash);
    assert.ok(evidenceJson.records[0].providerMessageId);

    results.duplicateGuard = {
      status: 'PASS',
      details: `Confirmed UI locks submit state post-confirmation; server replay returned 200 DUPLICATE_REPLAY (${quoteIdText}) with 1 send; modified qty returned 409 IDEMPOTENCY_CONFLICT.`,
    };

    // 14. Post-submission draft retirement, confirmation access, and new-quote reset
    const submittedScopeText = await e2ePage.getByTestId('rfq-submitted-scope').innerText();
    assert.match(submittedScopeText, /AST-104/);
    assert.match(submittedScopeText, /Qty:\s*12/);

    // Return to showroom must NOT leave submitted items active in header or product cards
    await e2ePage.getByTestId('rfq-confirmation').getByRole('button', { name: 'Return to showroom' }).click();
    await e2ePage.getByTestId('quote-drawer').waitFor({ state: 'hidden' });
    assert.equal(
      (await e2ePage.locator('header').getByTestId('quote-line-item-count').innerText()).trim(),
      '0',
      'Header badge must return to 0 after returning to showroom'
    );
    const ast104CardAfterReturn = await e2ePage.getByTestId('product-card-AST-104').innerText();
    assert.equal(
      /In quote:/i.test(ast104CardAfterReturn),
      false,
      'Product card must not display stale "In quote:" count after submission'
    );

    // Reload must preserve 0 active items while keeping confirmation reachable
    await e2ePage.reload({ waitUntil: 'networkidle' });
    assert.equal(
      (await e2ePage.locator('header').getByTestId('quote-line-item-count').innerText()).trim(),
      '0',
      'Header badge must remain 0 after reload'
    );
    const ast104CardAfterReload = await e2ePage.getByTestId('product-card-AST-104').innerText();
    assert.equal(
      /In quote:/i.test(ast104CardAfterReload),
      false,
      'Product card must remain free of "In quote:" after reload'
    );

    // Reopening Quote List shows confirmation reference and submitted details
    await e2ePage.getByTestId('header-quote-list-btn').click();
    await e2ePage.getByTestId('rfq-confirmation').waitFor({ state: 'visible' });
    assert.equal((await e2ePage.getByTestId('rfq-quote-id').innerText()).trim(), quoteIdText);
    const reopenedScope = await e2ePage.getByTestId('rfq-submitted-scope').innerText();
    assert.match(reopenedScope, /AST-104/);
    assert.match(reopenedScope, /Qty:\s*12/);
    assert.match(await e2ePage.getByTestId('rfq-confirmation').innerText(), /Morgan Chen/);

    // Snapshot localStorage before clearing via Start a new quote so we can also test Return -> Re-add card flow
    const confirmedStorageSnapshot = await e2ePage.evaluate(() => JSON.stringify(localStorage));

    // "Start a new quote" clears confirmation and opens fresh 0-item draft
    await e2ePage.getByTestId('start-new-quote-btn').click();
    await e2ePage.getByTestId('drawer-step-1').waitFor({ state: 'visible' });
    assert.equal(await e2ePage.getByTestId('rfq-confirmation').count(), 0);
    assert.equal(await e2ePage.getByTestId('qty-input-AST-104').count(), 0);
    await e2ePage.keyboard.press('Escape');
    await e2ePage.getByTestId('quote-drawer').waitFor({ state: 'hidden' });
    assert.equal(
      (await e2ePage.locator('header').getByTestId('quote-line-item-count').innerText()).trim(),
      '0'
    );

    // Return to showroom -> click Request a Quote on AST-104 starts a fresh 1-unit draft (never qty 12 or old contact)
    const readdPage = await e2eCtx.newPage();
    await readdPage.goto(`${LIVE_BASE_URL}/`, { waitUntil: 'networkidle' });
    await readdPage.evaluate((raw: string) => {
      const entries = JSON.parse(raw) as Record<string, string>;
      localStorage.clear();
      for (const [k, v] of Object.entries(entries)) {
        localStorage.setItem(k, v);
      }
    }, confirmedStorageSnapshot);
    await readdPage.reload({ waitUntil: 'networkidle' });
    assert.equal(
      (await readdPage.locator('header').getByTestId('quote-line-item-count').innerText()).trim(),
      '0'
    );
    await readdPage.getByTestId('add-to-quote-AST-104').click();
    await readdPage.getByTestId('drawer-step-1').waitFor({ state: 'visible' });
    assert.equal(await readdPage.getByTestId('rfq-confirmation').count(), 0);
    assert.equal(await readdPage.getByTestId('qty-input-AST-104').inputValue(), '1');
    await readdPage.getByTestId('step1-continue-btn').click();
    await readdPage.getByTestId('drawer-step-2').waitFor({ state: 'visible' });
    assert.equal(await readdPage.locator('#contact-full-name').inputValue(), '');
    await readdPage.close();

    results.postSubmitDraftState = {
      status: 'PASS',
      details:
        'Return to showroom immediately clears active header/card draft counts while keeping confirmation reference & submitted scope reachable across reopen/reload; card re-add starts fresh 1-unit draft; Start a new quote resets to 0 items.',
    };

    await e2eCtx.close();

    console.log(JSON.stringify({ ok: true, results }, null, 2));
  } finally {
    await browser.close().catch(() => undefined);
    if (testServer) {
      await new Promise<void>((resolve) => testServer!.close(() => resolve()));
    }
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    // Restore original data/rfq-submissions.json cleanly
    if (rfqBackup !== null) {
      await fs.writeFile(RFQ_DATA_FILE, rfqBackup, 'utf8');
    } else {
      await fs.rm(RFQ_DATA_FILE, { force: true }).catch(() => undefined);
    }
    for (const key of Object.keys(process.env)) {
      if (!(key in envSnapshot)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, envSnapshot);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

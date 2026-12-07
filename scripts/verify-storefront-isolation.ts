import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { processRfqSubmission } from '../api/_rfqCore';
import { getEmailRoutingConfig, clearTestCapturedEmails, getTestCapturedEmails } from '../api/_rfqEmail';
import {
  STOREFRONTS,
  STOREFRONT_ORDER,
  evaluateStorefrontVehicleFitment,
  type StorefrontId,
} from '../src/data/storefronts';
import { SUPPLIER_CONFIGS, checkSupplierConfigurationCompleteness } from '../src/data/supplierConfig';
import { answerSpecAssistQuestion } from '../src/utils/specAssistEngine';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Header } from '../src/components/Header';
import { TrustPillarsStrip } from '../src/components/CategoryShowcase';
import { HeroSection } from '../src/components/HeroSection';
import { ProcessSection } from '../src/components/ProcessSection';
import { QuoteDrawer } from '../src/components/QuoteDrawer';

const require = createRequire('/usr/local/share/bun-global/node_modules/playwright/package.json');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = require('playwright') as { chromium: { launch: (opts: { headless: boolean }) => Promise<any> } };

const BASE_URL = 'http://127.0.0.1:3000/';

async function verifyBackendAndDomainIsolation() {
  // 1. Catalog SKU sets must be strictly disjoint across all 4 storefronts
  const skuToStorefront = new Map<string, StorefrontId>();
  for (const id of STOREFRONT_ORDER) {
    const sf = STOREFRONTS[id];
    assert.ok(sf.products.length > 0, `${id} should have products`);
    for (const p of sf.products) {
      assert.equal(
        skuToStorefront.has(p.sku),
        false,
        `Duplicate SKU ${p.sku} shared between ${skuToStorefront.get(p.sku)} and ${id}`
      );
      skuToStorefront.set(p.sku, id);
    }
    assert.equal(sf.supplierConfig.storefrontId, id);
    assert.equal(sf.supplierConfig.storefrontCode, SUPPLIER_CONFIGS[id].storefrontCode);
    assert.equal(sf.policies.length, SUPPLIER_CONFIGS[id].policies.length);
  }

  // 2. Compatibility matrix & fitment isolation
  const rivian = {
    year: '2025',
    make: 'Rivian',
    model: 'EDV 700',
    vehicleClass: 'Commercial EV',
  };
  const astFitment = evaluateStorefrontVehicleFitment('astrateq', rivian, 'EV Port', 'AST-104');
  assert.equal(astFitment.status, 'verified', 'Rivian EDV 700 + AST-104 should be verified on Astrateq');

  const nltFitment = evaluateStorefrontVehicleFitment('northlink', rivian, 'EV Port', 'NLT-415');
  assert.equal(
    nltFitment.status,
    'requires-verification',
    'NorthLink has an empty matrix and must not inherit Astrateq verified Rivian rule'
  );

  const vdsOnVehicleFitment = evaluateStorefrontVehicleFitment(
    'voltdepot',
    { year: '2025', make: 'Ford', model: 'E-Transit', vehicleClass: 'Cargo Van' },
    'EV Port',
    'VDS-220'
  );
  assert.equal(
    vdsOnVehicleFitment.status,
    'not-compatible',
    'VoltDepot stationary charger VDS-220 must evaluate as not-compatible on-vehicle'
  );

  const tnuFitment = evaluateStorefrontVehicleFitment('truenorth', rivian, 'EV Port', 'TNU-105');
  assert.equal(
    tnuFitment.status,
    'requires-verification',
    'TrueNorth must not inherit Astrateq verified Rivian rule'
  );

  // 3. SpecAssist isolation (foreign SKUs must NOT resolve)
  const nltAskingAst = answerSpecAssistQuestion('What is the price of AST-208?', 'northlink');
  assert.ok(
    !nltAskingAst.answer.includes('$429') && nltAskingAst.matchedSkus.length === 0,
    'NorthLink SpecAssist must not disclose Astrateq AST-208 specs or prices'
  );
  const nltAskingOwn = answerSpecAssistQuestion('What is the price of NLT-415?', 'northlink');
  assert.ok(nltAskingOwn.matchedSkus.includes('NLT-415'));

  const vdsAskingNlt = answerSpecAssistQuestion('Tell me about NLT-415', 'voltdepot');
  assert.ok(!vdsAskingNlt.matchedSkus.includes('NLT-415'));

  // 4. Routing env var isolation (no shared RFQ_RECIPIENT_EMAIL fallback; no RFQ_PILOT_STOREFRONT_ID bleed)
  const prevEnv = { ...process.env };
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rfq-iso-'));
  try {
    process.env.RFQ_TEST_LOCAL_STORE_PATH = path.join(tmpDir, 'rfqs.json');
    process.env.RFQ_TEST_MODE = 'true';
    process.env.EMAIL_DELIVERY_MODE = 'test-capture';
    process.env.RFQ_FROM_EMAIL = 'intake@test-fleet.invalid';
    process.env.RFQ_RECIPIENT_EMAIL = 'shared-leak@test-fleet.invalid';
    process.env.RFQ_PILOT_STOREFRONT_ID = 'northlink';
    delete process.env.RFQ_RECIPIENT_ASTRATEQ;
    process.env.RFQ_RECIPIENT_NORTHLINK = 'northlink-inbox@test-fleet.invalid';
    delete process.env.RFQ_RECIPIENT_VOLTDEPOT;
    delete process.env.RFQ_RECIPIENT_TRUENORTH;

    const astRouting = getEmailRoutingConfig('astrateq');
    const nltRouting = getEmailRoutingConfig('northlink');
    const vdsRouting = getEmailRoutingConfig('voltdepot');
    const tnuRouting = getEmailRoutingConfig('truenorth');

    assert.equal(astRouting.configured, false);
    assert.equal(astRouting.pilotStorefrontId, 'astrateq');
    assert.equal(nltRouting.configured, true);
    assert.equal(nltRouting.recipientEmail, 'northlink-inbox@test-fleet.invalid');
    assert.equal(vdsRouting.configured, false, 'VoltDepot must NOT fall back to RFQ_RECIPIENT_EMAIL');
    assert.equal(vdsRouting.recipientEmail, '');
    assert.equal(tnuRouting.configured, false, 'TrueNorth must NOT fall back to RFQ_RECIPIENT_EMAIL');

    // Reject cross-storefront SKU on /api/rfq submission
    const crossSkuRes = await processRfqSubmission({
      idempotencyKey: 'iso-cross-sku-check-001',
      storefrontId: 'northlink',
      storefrontCode: 'NLT',
      brand: 'NorthLink Telematics',
      hardwareLines: [{ sku: 'AST-208', quantity: 5 }],
      vehicleGroups: [],
      deployment: {
        installationPreference: 'Self-Install Fleet Kits',
        fleetSize: '6–25 vehicles',
        rolloutTimeline: '30–60 Days',
      },
      contact: {
        fullName: 'Taylor Grant',
        companyName: 'North Transport',
        workEmail: 't.grant@test-fleet.invalid',
        phone: '+1 416 555 0199',
      },
    });
    assert.equal(crossSkuRes.httpStatus, 400);
    assert.equal(crossSkuRes.body.code, 'VALIDATION_ERROR');
    assert.ok(
      (crossSkuRes.body.fieldErrors as Record<string, string>)['hardwareLines.0.sku']?.includes('does not belong')
    );

    // Reject mismatched brand on submission
    const brandMismatchRes = await processRfqSubmission({
      idempotencyKey: 'iso-brand-mismatch-001',
      storefrontId: 'voltdepot',
      storefrontCode: 'VDS',
      brand: 'Astrateq Gadgets',
      hardwareLines: [{ sku: 'VDS-110', quantity: 2 }],
      vehicleGroups: [],
      deployment: {
        installationPreference: 'Authorized Network Coordinator',
        fleetSize: '6–25 EVs',
        rolloutTimeline: 'Immediate (0–30 Days)',
      },
      contact: {
        fullName: 'Taylor Grant',
        companyName: 'Depot Power Inc.',
        workEmail: 't.grant@test-fleet.invalid',
        phone: '+1 416 555 0199',
      },
    });
    assert.equal(brandMismatchRes.httpStatus, 400);
    assert.ok((brandMismatchRes.body.fieldErrors as Record<string, string>).brand);

    // Valid NorthLink SKU submits to NorthLink routing only
    clearTestCapturedEmails();
    const validNltRes = await processRfqSubmission({
      idempotencyKey: 'iso-valid-nlt-001',
      storefrontId: 'northlink',
      storefrontCode: 'NLT',
      brand: 'NorthLink Telematics',
      hardwareLines: [{ sku: 'NLT-415', quantity: 4 }],
      vehicleGroups: [],
      deployment: {
        installationPreference: 'Self-Install Fleet Kits',
        fleetSize: '6–25 vehicles',
        rolloutTimeline: '30–60 Days',
      },
      contact: {
        fullName: 'Taylor Grant',
        companyName: 'North Transport',
        workEmail: 't.grant@test-fleet.invalid',
        phone: '+1 416 555 0199',
      },
    });
    assert.equal(validNltRes.httpStatus, 201);
    const captured = getTestCapturedEmails();
    assert.equal(captured.length, 1);
    assert.equal(captured[0].storefrontId, 'northlink');
    assert.match(captured[0].recipientMasked, /test-fleet\.invalid$/);
  } finally {
    process.env = prevEnv;
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }

  // 5. Verify live /api/health storefront query param isolation
  for (const id of STOREFRONT_ORDER) {
    const res = await fetch(`${BASE_URL}api/health?storefront=${id}`);
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      storefrontId: string;
      routingConfigured: boolean;
      supplierPilotReady: boolean;
      storefronts: Record<string, { supplierConfigurationStatus: string; routingConfigured: boolean }>;
    };
    assert.equal(json.storefrontId, id);
    assert.equal(
      json.supplierPilotReady,
      checkSupplierConfigurationCompleteness(SUPPLIER_CONFIGS[id]).isPilotReady
    );
    assert.equal(Object.keys(json.storefronts).length, 4);
  }
  const badHealth = await fetch(`${BASE_URL}api/health?storefront=unknown`);
  assert.equal(badHealth.status, 400);

  // 6. Verify TrueNorth sample-hub label turns off automatically when supplierAddressOrHub is configured
  const configuredTrueNorthStorefront = {
    ...STOREFRONTS.truenorth,
    supplierConfig: {
      ...STOREFRONTS.truenorth.supplierConfig,
      supplierAddressOrHub: 'Concord Commercial Upfit Hub, ON',
    },
  };
  const configuredHeroMarkup = renderToStaticMarkup(
    React.createElement(HeroSection, {
      storefront: configuredTrueNorthStorefront,
      deployment: {
        installationPreference: configuredTrueNorthStorefront.deploymentOptions.installationPreferences[0],
        fleetSize: configuredTrueNorthStorefront.deploymentOptions.fleetSizes[0],
        rolloutTimeline: configuredTrueNorthStorefront.deploymentOptions.rolloutTimelines[0],
        upfitLocation: configuredTrueNorthStorefront.upfitLocations?.[0],
      },
      onUpdateDeployment: () => {},
      onOpenDrawer: () => {},
      onSetStep: () => {},
      onAttachVehicle: () => {},
      onAddProduct: () => {},
      onSelectCategory: () => {},
      attachedGroupCount: 0,
    })
  );
  assert.equal(configuredHeroMarkup.includes('truenorth-hub-sample-label'), false);
  assert.match(configuredHeroMarkup, /Supplier-Configured Upfitting Hubs/);
  assert.match(configuredHeroMarkup, /Selected Upfit Hub for RFQ:/);

  const configuredDrawerMarkup = renderToStaticMarkup(
    React.createElement(QuoteDrawer, {
      storefront: configuredTrueNorthStorefront,
      isOpen: true,
      onClose: () => {},
      quoteState: {
        idempotencyKey: 'tn-hub-configured-check-01',
        lineItems: [{ sku: 'TNU-105', quantity: 2 }],
        vehicleGroups: [],
        installationRequested: false,
        deployment: {
          installationPreference: configuredTrueNorthStorefront.deploymentOptions.installationPreferences[0],
          fleetSize: configuredTrueNorthStorefront.deploymentOptions.fleetSizes[0],
          rolloutTimeline: configuredTrueNorthStorefront.deploymentOptions.rolloutTimelines[0],
          upfitLocation: configuredTrueNorthStorefront.upfitLocations?.[0],
        },
        contact: {
          fullName: '',
          companyName: '',
          workEmail: '',
          phone: '',
        },
        currentStep: 1,
        submittedRecord: null,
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
  assert.equal(configuredDrawerMarkup.includes('drawer-upfit-hub-sample-label'), false);
  assert.match(configuredDrawerMarkup, /Upfitting hub location/);
  assert.match(configuredDrawerMarkup, /Toronto, Calgary, Vancouver, or Montreal hubs/);

  const configuredHeaderMarkup = renderToStaticMarkup(
    React.createElement(Header, {
      storefront: configuredTrueNorthStorefront,
      lineItemCount: 0,
      searchQuery: '',
      onSearchChange: () => {},
      onSelectCategory: () => {},
      onOpenDrawer: () => {},
    })
  );
  assert.match(configuredHeaderMarkup, /Find a Location/);
  assert.match(configuredHeaderMarkup, /Locations/);
  assert.equal(configuredHeaderMarkup.includes('Sample Hub Scenarios'), false);

  const configuredPillarsMarkup = renderToStaticMarkup(
    React.createElement(TrustPillarsStrip, {
      storefront: configuredTrueNorthStorefront,
    })
  );
  assert.match(configuredPillarsMarkup, /Multiple Locations/);
  assert.match(configuredPillarsMarkup, /Canadian regional bays/);
  assert.equal(configuredPillarsMarkup.includes('Sample Hub Scenarios'), false);

  const configuredProcessMarkup = renderToStaticMarkup(
    React.createElement(ProcessSection, {
      theme: configuredTrueNorthStorefront.theme,
      steps: configuredTrueNorthStorefront.processSteps,
      storefrontId: configuredTrueNorthStorefront.id,
      supplierConfig: configuredTrueNorthStorefront.supplierConfig,
    })
  );
  assert.match(configuredProcessMarkup, /Select hub, chassis &amp; trade/);
  assert.match(configuredProcessMarkup, /Choose your Canadian installation hub/);
  assert.equal(configuredProcessMarkup.includes('Preview sample hub, chassis'), false);
}

async function verifyBrowserIsolation() {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    // Storefront 1 (Astrateq): verify catalog SKUs, add AST-208, attach Rivian EDV 700, edit qty, fill contact
    await page.waitForSelector('[data-testid="product-card-AST-208"]');
    assert.equal(await page.locator('[data-testid="product-card-NLT-415"]').count(), 0);
    assert.equal(await page.locator('[data-testid="product-card-VDS-110"]').count(), 0);
    assert.equal(await page.locator('[data-testid="product-card-TNU-105"]').count(), 0);

    // Check Rivian EDV 700 in FitmentFinder on Astrateq -> Verified
    await page.locator('#fitment-year').selectOption('2025');
    await page.locator('#fitment-make').selectOption('Rivian');
    await page.locator('#fitment-model').selectOption('EDV 700');
    await page.locator('#fitment-class').selectOption('Commercial EV');
    await page.getByRole('button', { name: /Check Compatibility/i }).click();
    const astFinderStatus = await page.locator('[data-testid="fitment-result-panel"]').innerText();
    assert.match(astFinderStatus, /Verified/i);
    await page.getByRole('button', { name: /Attach vehicle to quote/i }).click();

    // Add AST-208 -> opens drawer, bump qty to 2, open manual vehicle form, go to Step 2 and fill contact
    await page.locator('[data-testid="add-to-quote-AST-208"]').click();
    await page.waitForSelector('[data-testid="quote-drawer"]');
    await page.locator('[data-testid="qty-inc-AST-208"]').click();
    assert.equal(await page.locator('[data-testid="qty-input-AST-208"]').inputValue(), '2');
    await page.locator('[data-testid="power-source-select-0"]').selectOption('EV Port');
    await page.locator('[data-testid="step1-continue-btn"]').click();
    await page.locator('#contact-full-name').fill('Astrateq Buyer');
    await page.locator('#contact-company').fill('Astrateq Fleet Inc');
    await page.locator('#contact-email').fill('ast-buyer@test-fleet.invalid');
    await page.locator('#contact-phone').fill('416-555-0111');
    // Close drawer before switching via StorefrontSwitcher
    await page.getByLabel('Close quote drawer').click();

    // Switch to Storefront 2 (NorthLink Telematics)
    await page.locator('[data-testid="switch-store-northlink"]').click();
    await page.waitForSelector('[data-testid="product-card-NLT-415"]');
    assert.equal(await page.locator('[data-testid="product-card-AST-208"]').count(), 0);
    assert.match(await page.title(), /NorthLink Telematics/);

    // Verify Rivian EDV 700 is NOT pre-verified on NorthLink (empty matrix -> Requires confirmation)
    await page.locator('#fitment-year').selectOption('2025');
    await page.locator('#fitment-make').selectOption('Rivian');
    await page.locator('#fitment-model').selectOption('EDV 700');
    await page.locator('#fitment-class').selectOption('Commercial EV');
    await page.getByRole('button', { name: /Check Compatibility/i }).click();
    const nltFinderStatus = await page.locator('[data-testid="fitment-result-panel"]').innerText();
    assert.match(nltFinderStatus, /Requires confirmation/i);

    // Open NorthLink Quote Drawer -> must have 0 items, 0 vehicle groups, Step 1, NO Astrateq data
    await page.getByRole('button', { name: /Open Quote Drawer/i }).first().click();
    await page.waitForSelector('[data-testid="quote-drawer"]');
    assert.match(await page.locator('[data-testid="drawer-step-indicator"]').innerText(), /STEP 01 OF 03/);
    assert.equal(await page.locator('[data-testid="drawer-line-AST-208"]').count(), 0);
    assert.equal(await page.locator('[data-testid="vehicle-group-card-0"]').count(), 0);
    assert.equal(await page.locator('#deploy-fleet-size').inputValue(), '6–25 vehicles');
    await page.getByLabel('Close quote drawer').click();

    // Add NLT-415 to NorthLink quote so both Astrateq and NorthLink have distinct persisted quotes
    await page.locator('[data-testid="add-to-quote-NLT-415"]').click();
    await page.waitForSelector('[data-testid="drawer-line-NLT-415"]');
    await page.getByLabel('Close quote drawer').click();

    // Switch to Storefront 3 (VoltDepot Systems)
    await page.locator('[data-testid="switch-store-voltdepot"]').click();
    await page.waitForSelector('[data-testid="product-card-VDS-110"]');
    assert.equal(await page.locator('[data-testid="product-card-NLT-415"]').count(), 0);
    assert.match(await page.title(), /VoltDepot Systems/);
    const vdPolicyText = await page.locator('#policies').innerText();
    assert.match(vdPolicyText, /VoltDepot Systems/);
    assert.ok(!vdPolicyText.includes('Astrateq Gadgets'));

    // Switch to Storefront 4 (TrueNorth Upfitting)
    await page.locator('[data-testid="switch-store-truenorth"]').click();
    await page.waitForSelector('[data-testid="product-card-TNU-105"]');
    assert.equal(await page.locator('[data-testid="product-card-VDS-110"]').count(), 0);
    assert.match(await page.title(), /TrueNorth Upfitting/);

    // Verify TrueNorth hub selector clearly labels options as sample scenario data while supplier hub config is pending
    const tnSampleLabel = await page.getByTestId('truenorth-hub-sample-label').innerText();
    assert.match(tnSampleLabel, /Sample scenario data only/i);
    assert.match(tnSampleLabel, /not pilot-ready/i);
    const tnSelectedStatus = await page.getByTestId('truenorth-selected-hub-status').innerText();
    assert.match(tnSelectedStatus, /Selected sample scenario hub for RFQ:/i);
    assert.match(tnSelectedStatus, /supplier hub pending/i);
    const tnPoliciesText = await page.locator('#policies').innerText();
    assert.match(tnPoliciesText, /Pending supplier address \/ distribution hub configuration/i);
    assert.match(tnPoliciesText, /Not pilot-ready — demo mode/i);

    // Surrounding nav, hero strip, and STEP 01/03 copy must align with sample-data disclosure
    const tnHeaderText = await page.locator('header').innerText();
    assert.match(tnHeaderText, /Sample Hubs/);
    assert.match(tnHeaderText, /Sample Hub Scenarios/);
    assert.equal(tnHeaderText.includes('Find a Location'), false);

    const tnHeroHubPillarText = await page.getByTestId('truenorth-hero-hub-pillar').innerText();
    assert.match(tnHeroHubPillarText, /Sample Hub Scenarios/);
    assert.match(tnHeroHubPillarText, /Supplier hub pending \(demo only\)/i);
    assert.equal(tnHeroHubPillarText.includes('Multiple Locations'), false);
    assert.equal(tnHeroHubPillarText.includes('Canadian regional bays'), false);

    const tnStep1ProcessText = await page.getByTestId('truenorth-process-step-01').innerText();
    assert.match(tnStep1ProcessText, /Preview sample hub, chassis & trade/i);
    assert.match(tnStep1ProcessText, /Preview sample scenario hub options \(supplier hub configuration pending\)/i);
    assert.equal(tnStep1ProcessText.includes('Choose your Canadian installation hub'), false);

    const tnStep3ProcessText = await page.getByTestId('truenorth-process-step-03').innerText();
    assert.match(tnStep3ProcessText, /Submit demonstration upfit RFQ/i);

    // Also verify TrueNorth QuoteDrawer Step 1 labels the hub selector & install note as sample scenario
    await page.getByTestId('add-to-quote-TNU-105').click();
    await page.waitForSelector('[data-testid="quote-drawer"]');
    assert.match(
      await page.getByTestId('drawer-upfit-hub-sample-label').innerText(),
      /Sample scenario options only — supplier hub configuration pending/i
    );
    const tnDrawerStep1Text = await page.getByTestId('drawer-step-1').innerText();
    assert.equal(tnDrawerStep1Text.includes('Toronto, Calgary, Vancouver, or Montreal hubs'), false);
    assert.match(tnDrawerStep1Text, /actual bay locations require supplier hub configuration/i);
    await page.getByLabel('Close quote drawer').click();

    // Switch back to Astrateq and verify Astrateq's quote state stayed isolated (still has AST-208 qty 2 & Rivian group, NO NLT-415)
    await page.locator('[data-testid="switch-store-astrateq"]').click();
    await page.waitForSelector('[data-testid="product-card-AST-208"]');
    await page.getByRole('button', { name: /Quote/i }).first().click();
    await page.waitForSelector('[data-testid="quote-drawer"]');
    assert.equal(await page.locator('#contact-full-name').inputValue(), 'Astrateq Buyer');
    await page.getByRole('button', { name: /Back to Deployment/i }).click();
    assert.equal(await page.locator('[data-testid="qty-input-AST-208"]').inputValue(), '2');
    assert.equal(await page.locator('[data-testid="drawer-line-NLT-415"]').count(), 0);
    await page.getByLabel('Close quote drawer').click();

    // Inject corrupted/cross-storefront localStorage for northlink and verify sanitization on reload
    await page.evaluate(() => {
      window.localStorage.setItem(
        'astrateq_fleet_quote_v1_northlink',
        JSON.stringify({
          idempotencyKey: 'corrupted-cross-storefront-001',
          lineItems: [
            { sku: 'AST-208', quantity: 9 },
            { sku: 'NLT-415', quantity: 3 },
          ],
          vehicleGroups: [],
          installationRequested: false,
          deployment: {
            installationPreference: 'Turnkey Upfitting Bay Install',
            fleetSize: '100+ EVs (Multi-Site)',
            rolloutTimeline: 'Invalid Timeline',
          },
          contact: { fullName: '', companyName: '', workEmail: '', phone: '' },
          currentStep: 1,
          submittedRecord: {
            mode: 'demo-intake',
            idempotencyKey: 'corrupted-cross-storefront-001',
            submittedAt: new Date().toISOString(),
            deliveryStatus: 'Demo',
            externalDeliveryConfigured: false,
            payload: { storefrontId: 'astrateq' },
          },
        })
      );
    });
    await page.goto(`${BASE_URL}?store=northlink`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Open Quote Drawer/i }).first().click();
    await page.waitForSelector('[data-testid="quote-drawer"]');
    assert.equal(await page.locator('[data-testid="drawer-line-AST-208"]').count(), 0, 'Foreign SKU AST-208 stripped');
    assert.equal(await page.locator('[data-testid="drawer-line-NLT-415"]').count(), 1, 'Valid NLT-415 kept');
    assert.equal(await page.locator('[data-testid="rfq-confirmation"]').count(), 0, 'Foreign submittedRecord stripped');
    assert.equal(await page.locator('#deploy-fleet-size').inputValue(), '6–25 vehicles', 'Foreign fleetSize reset to NorthLink default');
  } finally {
    await browser.close();
  }
}

async function main() {
  await verifyBackendAndDomainIsolation();
  await verifyBrowserIsolation();
  console.log('ALL STOREFRONT ISOLATION CHECKS PASSED (DOMAIN + API + PLAYWRIGHT E2E)');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

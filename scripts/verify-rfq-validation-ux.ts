import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { processRfqSubmission } from '../api/_rfqCore';
import { FitmentFinder } from '../src/components/FitmentFinder';
import { QuoteDrawer } from '../src/components/QuoteDrawer';
import { STOREFRONTS } from '../src/data/storefronts';
import type { PersistedQuoteState } from '../src/types/quote';
import {
  isValidContactEmail,
  isValidContactPhone,
  parsePositiveWholeNumber,
  validateContactFields,
  validateManualVehicleInput,
  validateStep1State,
} from '../src/utils/rfqValidation';

function buildBaseQuoteState(overrides: Partial<PersistedQuoteState> = {}): PersistedQuoteState {
  return {
    idempotencyKey: 'ast-validation-test-key-001',
    lineItems: [{ sku: 'AST-208', quantity: 10 }],
    vehicleGroups: [
      {
        id: 'vg-1',
        year: '2025',
        make: 'Rivian',
        model: 'EDV 700',
        vehicleClass: 'Commercial Van',
        vehicleCount: 5,
        powerSource: 'EV Port',
        addedFrom: 'finder',
      },
    ],
    installationRequested: false,
    deployment: {
      installationPreference: 'Self-Install Fleet Kits',
      fleetSize: '10-24 Vehicles',
      rolloutTimeline: '30-60 Days',
    },
    contact: {
      fullName: 'Jordan Alvarez',
      companyName: 'Northern Corridor Logistics Ltd.',
      workEmail: 'buyer@verification-fleet.invalid',
      phone: '+1 (416) 555-0148',
      provinceOrRegion: 'Ontario',
      projectNotes: 'Regression test payload',
    },
    currentStep: 1,
    submittedRecord: null,
    ...overrides,
  };
}

async function run() {
  // 1. Invalid Email cases
  const invalidEmails = [
    '',
    '   ',
    'not-an-email',
    'missing-tld@domain',
    'bad..dots@domain..invalid',
    '.leading@domain.com',
    'trailing.@domain.com',
    'user@.domain.com',
  ];
  for (const email of invalidEmails) {
    const res = validateContactFields({
      fullName: 'Jordan Alvarez',
      companyName: 'Northern Corridor Logistics Ltd.',
      workEmail: email,
      phone: '+1 (416) 555-0148',
    });
    assert.equal(res.hasErrors, true, `Expected email "${email}" to fail`);
    assert.ok(res.errors.workEmail, `Expected field-specific workEmail error for "${email}"`);
    assert.equal(res.firstErrorField, 'workEmail', `Expected focus on workEmail for "${email}"`);
    assert.equal(isValidContactEmail(email), false);
  }

  // 2. Invalid Phone cases
  const invalidPhones = ['', '   ', '123', '12345abc', 'not-a-phone', '1'.repeat(25)];
  for (const phone of invalidPhones) {
    const res = validateContactFields({
      fullName: 'Jordan Alvarez',
      companyName: 'Northern Corridor Logistics Ltd.',
      workEmail: 'buyer@verification-fleet.invalid',
      phone,
    });
    assert.equal(res.hasErrors, true, `Expected phone "${phone}" to fail`);
    assert.ok(res.errors.phone, `Expected field-specific phone error for "${phone}"`);
    assert.equal(res.firstErrorField, 'phone', `Expected focus on phone for "${phone}"`);
    assert.equal(isValidContactPhone(phone), false);
  }

  // 3. Missing Contact Name & Company (including 1-char name matching server min: 2)
  {
    const missingName = validateContactFields({
      fullName: '',
      companyName: 'Northern Corridor Logistics Ltd.',
      workEmail: 'buyer@verification-fleet.invalid',
      phone: '+1 (416) 555-0148',
    });
    assert.equal(missingName.hasErrors, true);
    assert.equal(missingName.errors.fullName, 'Full name is required.');
    assert.equal(missingName.firstErrorField, 'fullName');

    const shortName = validateContactFields({
      fullName: 'J',
      companyName: 'Northern Corridor Logistics Ltd.',
      workEmail: 'buyer@verification-fleet.invalid',
      phone: '+1 (416) 555-0148',
    });
    assert.equal(shortName.hasErrors, true);
    assert.equal(shortName.errors.fullName, 'Full name must be at least 2 characters.');
    assert.equal(shortName.firstErrorField, 'fullName');

    const missingCompany = validateContactFields({
      fullName: 'Jordan Alvarez',
      companyName: '   ',
      workEmail: 'buyer@verification-fleet.invalid',
      phone: '+1 (416) 555-0148',
    });
    assert.equal(missingCompany.hasErrors, true);
    assert.equal(missingCompany.errors.companyName, 'Company name is required.');
    assert.equal(missingCompany.firstErrorField, 'companyName');

    // Combined invalid fields show ALL field errors simultaneously while focusing first error
    const allBad = validateContactFields({
      fullName: '',
      companyName: '',
      workEmail: 'bad-email',
      phone: '123abc',
    });
    assert.ok(allBad.errors.fullName);
    assert.ok(allBad.errors.companyName);
    assert.ok(allBad.errors.workEmail);
    assert.ok(allBad.errors.phone);
    assert.equal(allBad.firstErrorField, 'fullName');
  }

  // 4. Missing Power Source on vehicle group
  {
    const res = validateStep1State({
      lineItems: [{ sku: 'AST-208', quantity: 10 }],
      lineQtyDrafts: {},
      vehicleGroups: [
        {
          id: 'vg-missing-power',
          year: '2025',
          make: 'Rivian',
          model: 'EDV 700',
          vehicleClass: 'Commercial Van',
          vehicleCount: 5,
          powerSource: '',
          addedFrom: 'finder',
        },
      ],
      groupCountDrafts: {},
      installationRequested: false,
      manualForm: { open: false, year: '', make: '', model: '', vehicleClass: '', qtyDraft: '1' },
    });
    assert.equal(res.hasErrors, true);
    assert.ok(res.groupPowerErrors['vg-missing-power']);
    assert.deepEqual(res.firstFocusTarget, {
      type: 'group-power',
      groupId: 'vg-missing-power',
    });
  }

  // 5 & 6. Missing, Zero, Negative & Non-integer Quantities (hardware line items & vehicle groups)
  for (const badQty of ['', '   ', '0', '-1', '-25', '2.5', 'abc', '100001']) {
    const hwParse = parsePositiveWholeNumber(badQty, 'hardware');
    assert.equal(hwParse.valid, false, `Hardware qty "${badQty}" must fail`);

    const vehParse = parsePositiveWholeNumber(badQty, 'vehicle');
    assert.equal(vehParse.valid, false, `Vehicle qty "${badQty}" must fail`);

    const lineStep = validateStep1State({
      lineItems: [{ sku: 'AST-208', quantity: 10 }],
      lineQtyDrafts: { 'AST-208': badQty },
      vehicleGroups: [],
      groupCountDrafts: {},
      installationRequested: false,
      manualForm: { open: false, year: '', make: '', model: '', vehicleClass: '', qtyDraft: '1' },
    });
    assert.equal(lineStep.hasErrors, true);
    assert.ok(lineStep.lineQtyErrors['AST-208']);
    assert.deepEqual(lineStep.firstFocusTarget, { type: 'line-qty', sku: 'AST-208' });

    const groupStep = validateStep1State({
      lineItems: [],
      lineQtyDrafts: {},
      vehicleGroups: [
        {
          id: 'vg-qty',
          year: '2025',
          make: 'Rivian',
          model: 'EDV 700',
          vehicleClass: 'Commercial Van',
          vehicleCount: 5,
          powerSource: 'EV Port',
          addedFrom: 'finder',
        },
      ],
      groupCountDrafts: { 'vg-qty': badQty },
      installationRequested: false,
      manualForm: { open: false, year: '', make: '', model: '', vehicleClass: '', qtyDraft: '1' },
    });
    assert.equal(groupStep.hasErrors, true);
    assert.ok(groupStep.groupCountErrors['vg-qty']);
    assert.deepEqual(groupStep.firstFocusTarget, { type: 'group-count', groupId: 'vg-qty' });
  }

  // 7. Incomplete Vehicle Groups (manual form partial fields, manual qty 0/-1, or persisted incomplete group)
  {
    const manualMissing = validateManualVehicleInput({
      year: '2025',
      make: 'Ford',
      model: '',
      vehicleClass: '',
      qtyDraft: '0',
    });
    assert.equal(manualMissing.hasErrors, true);
    assert.equal(manualMissing.errors.year, undefined);
    assert.equal(manualMissing.errors.make, undefined);
    assert.ok(manualMissing.errors.model);
    assert.ok(manualMissing.errors.vehicleClass);
    assert.ok(manualMissing.errors.qty);
    assert.equal(manualMissing.firstErrorField, 'model');

    const openManualIncomplete = validateStep1State({
      lineItems: [{ sku: 'AST-208', quantity: 10 }],
      lineQtyDrafts: {},
      vehicleGroups: [],
      groupCountDrafts: {},
      installationRequested: false,
      manualForm: {
        open: true,
        year: '2025',
        make: '',
        model: '',
        vehicleClass: '',
        qtyDraft: '-2',
      },
    });
    assert.equal(openManualIncomplete.hasErrors, true);
    assert.ok(openManualIncomplete.manualErrors.make);
    assert.ok(openManualIncomplete.manualErrors.model);
    assert.ok(openManualIncomplete.manualErrors.vehicleClass);
    assert.ok(openManualIncomplete.manualErrors.qty);
    assert.deepEqual(openManualIncomplete.firstFocusTarget, { type: 'manual', field: 'make' });

    const persistedIncomplete = validateStep1State({
      lineItems: [],
      lineQtyDrafts: {},
      vehicleGroups: [
        {
          id: 'vg-incomplete',
          year: '2025',
          make: 'Ford',
          model: '',
          vehicleClass: 'Commercial Van',
          vehicleCount: 2,
          powerSource: 'OBD-II',
          addedFrom: 'manual',
        },
      ],
      groupCountDrafts: {},
      installationRequested: false,
      manualForm: { open: false, year: '', make: '', model: '', vehicleClass: '', qtyDraft: '1' },
    });
    assert.equal(persistedIncomplete.hasErrors, true);
    assert.ok(persistedIncomplete.groupCompletenessErrors['vg-incomplete']);
  }

  // 8. SSR DOM contract verification for QuoteDrawer & FitmentFinder
  {
    const step1Html = renderToStaticMarkup(
      React.createElement(QuoteDrawer, {
        storefront: STOREFRONTS.astrateq,
        isOpen: true,
        onClose: () => {},
        quoteState: buildBaseQuoteState({ currentStep: 1 }),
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
    assert.match(step1Html, /data-testid="qty-input-AST-208"/);
    assert.match(step1Html, /data-testid="group-count-input-0"/);
    assert.match(step1Html, /data-testid="power-source-select-0"/);

    const step2Html = renderToStaticMarkup(
      React.createElement(QuoteDrawer, {
        storefront: STOREFRONTS.astrateq,
        isOpen: true,
        onClose: () => {},
        quoteState: buildBaseQuoteState({ currentStep: 2 }),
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
    assert.match(step2Html, /id="step-2-contact-form"[^>]*noValidate=""/i);
    assert.match(step2Html, /id="contact-full-name"[^>]*aria-required="true"/);
    assert.match(step2Html, /id="contact-company"[^>]*aria-required="true"/);
    assert.match(step2Html, /id="contact-email"[^>]*aria-required="true"/);
    assert.match(step2Html, /id="contact-phone"[^>]*aria-required="true"/);

    const finderHtml = renderToStaticMarkup(
      React.createElement(FitmentFinder, {
        theme: STOREFRONTS.astrateq.theme,
        storefrontId: 'astrateq',
        layout: 'horizontal-bar',
        onAttachVehicle: () => {},
        onAddProduct: () => {},
        attachedGroupCount: 0,
      })
    );
    assert.match(finderHtml, /Check Compatibility/);
    assert.doesNotMatch(finderHtml, /<button[^>]*disabled=""[^>]*><span>Check Compatibility/);
  }

  // 9. Valid TEST data regression + server-side validation parity
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rfq-val-ux-'));
  const envSnapshot = { ...process.env };
  process.env.NODE_ENV = 'test';
  process.env.RFQ_TEST_MODE = 'true';
  process.env.VERCEL = '0';
  process.env.VERCEL_ENV = 'development';
  process.env.EMAIL_DELIVERY_MODE = 'test-capture';
  process.env.RFQ_RECIPIENT_ASTRATEQ = 'rfq-recipient-secret@internal-test.invalid';
  process.env.RFQ_FROM_EMAIL = 'rfq-sender-secret@internal-test.invalid';
  process.env.RFQ_TEST_LOCAL_STORE_PATH = path.join(tmpDir, 'rfq-store.json');

  try {
    const validState = buildBaseQuoteState();
    const step1Valid = validateStep1State({
      lineItems: validState.lineItems,
      lineQtyDrafts: {},
      vehicleGroups: validState.vehicleGroups,
      groupCountDrafts: {},
      installationRequested: validState.installationRequested,
      manualForm: { open: false, year: '', make: '', model: '', vehicleClass: '', qtyDraft: '1' },
    });
    assert.equal(step1Valid.hasErrors, false);

    const contactValid = validateContactFields(validState.contact);
    assert.equal(contactValid.hasErrors, false);

    const { clearTestCapturedEmails, getTestCapturedEmails } = await import('../api/_rfqEmail.js');
    clearTestCapturedEmails();

    const validSubmitResult = await processRfqSubmission({
      idempotencyKey: validState.idempotencyKey,
      createdAt: new Date().toISOString(),
      currency: 'CAD',
      storefrontId: 'astrateq',
      storefrontCode: 'AST',
      brand: 'Astrateq Gadgets',
      hardwareLines: [
        {
          sku: 'AST-208',
          name: 'Fleet Dual Dashcam Pro',
          category: 'Dashcams & ADAS',
          quantity: 10,
          unitLabel: 'unit',
          activeTier: '10-49 Units',
          unitPriceCad: 289,
          lineTotalCad: 2890,
        },
      ],
      installationCoordinationRequested: false,
      vehicleGroups: [
        {
          id: 'vg-1',
          year: '2025',
          make: 'Rivian',
          model: 'EDV 700',
          vehicleClass: 'Commercial Van',
          vehicleCount: 5,
          powerSource: 'EV Port',
          fitmentStatus: 'verified',
          fitmentLabel: 'Verified Fitment',
        },
      ],
      deployment: validState.deployment,
      contact: validState.contact,
    });

    assert.equal(validSubmitResult.httpStatus, 201);
    assert.equal(validSubmitResult.body.ok, true);
    assert.equal(validSubmitResult.body.code, 'RFQ_SUBMITTED');
    assert.match(String(validSubmitResult.body.quoteId), /^RFQ-AST-\d{6}$/);
    assert.equal(getTestCapturedEmails().length, 1);

    // Server parity check for invalid payload
    const serverInvalid = await processRfqSubmission({
      idempotencyKey: 'ast-invalid-test-key-002',
      storefrontId: 'astrateq',
      storefrontCode: 'AST',
      hardwareLines: [{ sku: 'AST-208', quantity: 0 }],
      vehicleGroups: [
        {
          year: '2025',
          make: 'Rivian',
          model: 'EDV 700',
          vehicleClass: 'Commercial Van',
          vehicleCount: -2,
          powerSource: '',
        },
      ],
      deployment: validState.deployment,
      contact: {
        fullName: '',
        companyName: '',
        workEmail: 'bad..dots@domain..invalid',
        phone: '12345abc',
      },
    });
    assert.equal(serverInvalid.httpStatus, 400);
    assert.equal(serverInvalid.body.code, 'VALIDATION_ERROR');
    const serverFieldErrors = (serverInvalid.body.fieldErrors ?? {}) as Record<string, string>;
    assert.ok(serverFieldErrors['hardwareLines.0.quantity']);
    assert.ok(serverFieldErrors['vehicleGroups.0.vehicleCount']);
    assert.ok(serverFieldErrors['vehicleGroups.0.powerSource']);
    assert.ok(serverFieldErrors['contact.fullName']);
    assert.ok(serverFieldErrors['contact.companyName']);
    assert.ok(serverFieldErrors['contact.workEmail']);
    assert.ok(serverFieldErrors['contact.phone']);
  } finally {
    process.env = envSnapshot;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  console.log('ALL RFQ VALIDATION UX & TEST REGRESSION CHECKS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

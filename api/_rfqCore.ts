import {
  EmailDeliveryTimeoutError,
  getEmailRoutingConfig,
  redactRuntimeSecrets,
  sendRfqEmail,
  STOREFRONT_ROUTING_MAP,
  type EmailDeliveryResult,
  type EmailRoutingConfig,
  type RfqEmailRecord,
  type StorefrontRoutingMeta,
} from './_rfqEmail.js';
import {
  computeCanonicalPayloadHash,
  findRfqByIdempotencyKey,
  generateUniqueQuoteId,
  getStorageBackendInfo,
  IdempotencyLockTimeoutError,
  saveRfqEntry,
  StorageUnavailableError,
  withIdempotencyLock,
  type PersistedEmailDeliveryMeta,
  type PersistedRfqEntry,
} from './_rfqStore.js';

import {
  SUPPLIER_CONFIGS,
  checkSupplierConfigurationCompleteness,
  type SupplierStorefrontId,
} from '../src/data/supplierConfig.js';
import { STOREFRONTS, type StorefrontId } from '../src/data/storefronts.js';

export type RfqOutcomeCode =
  | 'RFQ_SUBMITTED'
  | 'DUPLICATE_REPLAY'
  | 'VALIDATION_ERROR'
  | 'SPAM_REJECTED'
  | 'RATE_LIMITED'
  | 'IDEMPOTENCY_CONFLICT'
  | 'IDEMPOTENCY_IN_PROGRESS'
  | 'STORAGE_ERROR'
  | 'CONFIGURATION_ERROR'
  | 'PROVIDER_ERROR'
  | 'PROVIDER_TIMEOUT';

export interface RfqDeliveryProof {
  frontendConfirmation: {
    stage: 'client-ui-only';
    issuedByServer: false;
    allowedAfterServerConfirmation: boolean;
  };
  durableRecording: {
    confirmed: boolean;
    recordedAt?: string;
  };
  providerAcceptance: {
    confirmed: boolean;
    attempted: boolean;
    acceptedAt?: string;
  };
  mailboxReceipt: {
    confirmed: false;
    verifiableByServer: false;
    status: 'not-verified-by-mail-transport' | 'pending-screenshot-verification';
  };
}

export interface RfqProcessResult {
  httpStatus: number;
  body: Record<string, unknown>;
}

export interface RfqSubmissionDeps {
  sendEmail?: (record: RfqEmailRecord, config: EmailRoutingConfig) => Promise<EmailDeliveryResult>;
  isSupplierPilotReady?: (storefrontId: SupplierStorefrontId) => boolean;
  getEmailConfig?: (
    storefrontIdOrCode?: string,
    options?: { rfqMode?: 'demo' | 'controlled-test' }
  ) => EmailRoutingConfig;
}

function buildDeliveryProof(params: {
  durableRecorded: boolean;
  recordedAt?: string;
  providerAttempted: boolean;
  providerAccepted: boolean;
  acceptedAt?: string;
  allowFrontendConfirmation: boolean;
  rfqMode?: 'demo' | 'controlled-test';
}): RfqDeliveryProof {
  return {
    frontendConfirmation: {
      stage: 'client-ui-only',
      issuedByServer: false,
      allowedAfterServerConfirmation: params.allowFrontendConfirmation,
    },
    durableRecording: {
      confirmed: params.durableRecorded,
      ...(params.durableRecorded && params.recordedAt ? { recordedAt: params.recordedAt } : {}),
    },
    providerAcceptance: {
      confirmed: params.providerAccepted,
      attempted: params.providerAttempted,
      ...(params.providerAccepted && params.acceptedAt ? { acceptedAt: params.acceptedAt } : {}),
    },
    mailboxReceipt: {
      confirmed: false,
      verifiableByServer: false,
      status:
        params.rfqMode === 'controlled-test'
          ? 'pending-screenshot-verification'
          : 'not-verified-by-mail-transport',
    },
  };
}

function buildPublicEmailDeliveryMeta(meta: {
  configured: boolean;
  attempted: boolean;
  delivered: boolean;
  sentAt?: string;
}) {
  return {
    configured: meta.configured,
    attempted: meta.attempted,
    delivered: meta.delivered,
    ...(meta.sentAt ? { sentAt: meta.sentAt } : {}),
  };
}

function toPublicRfqRecord(entry: PersistedRfqEntry) {
  const entryRfqMode =
    entry.payload?.rfqMode === 'controlled-test' ? 'controlled-test' : 'demo';
  return {
    quoteId: entry.quoteId,
    idempotencyKey: entry.idempotencyKey,
    payloadHash: entry.payloadHash,
    storefrontId: entry.storefrontId,
    storefrontCode: entry.storefrontCode,
    brand: entry.brand,
    status: entry.status,
    createdAt: entry.createdAt || entry.persistedAt,
    persistedAt: entry.persistedAt,
    updatedAt: entry.updatedAt,
    emailDelivery: buildPublicEmailDeliveryMeta({
      configured: Boolean(entry.emailDelivery?.configured),
      attempted: Boolean(entry.emailDelivery?.attempted),
      delivered: Boolean(entry.emailDelivery?.delivered),
      sentAt: entry.emailDelivery?.sentAt,
    }),
    deliveryProof: buildDeliveryProof({
      durableRecorded: true,
      recordedAt: entry.persistedAt,
      providerAttempted: Boolean(entry.emailDelivery?.attempted),
      providerAccepted: entry.status === 'delivered' && Boolean(entry.emailDelivery?.delivered),
      acceptedAt: entry.emailDelivery?.sentAt,
      allowFrontendConfirmation:
        entry.status === 'delivered' && Boolean(entry.emailDelivery?.delivered),
      rfqMode: entryRfqMode,
    }),
    payload: entry.payload,
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const PHONE_FORMAT_RE = /^[+\d().\-\s/]+(?:\s*(?:ext\.?|x)\s*\d{1,6})?$/i;
const VEHICLE_YEAR_RE = /^(?:19[89]\d|20[0-3]\d)(?:\s*[-–/]\s*(?:19[89]\d|20[0-3]\d))?$/;
const ALLOWED_POWER_SOURCES = new Set([
  'OBD-II',
  'J1939',
  '12V',
  '24V',
  'USB-C',
  'EV Port',
  "I don't know",
]);
const MAX_RFQ_PAYLOAD_BYTES = 1024 * 1024;

function isValidContactEmail(email: string): boolean {
  if (!EMAIL_RE.test(email) || email.length > 254) return false;
  const [local, domain, ...extra] = email.split('@');
  if (!local || !domain || extra.length > 0) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return false;
  return domain.split('.').every((label) => label.length >= 1 && label.length <= 63);
}

function isValidContactPhone(phone: string): boolean {
  if (!PHONE_FORMAT_RE.test(phone)) return false;
  const digits = phone.replace(/\D/g, '').length;
  return digits >= 7 && digits <= 20;
}

async function saveRfqEntryWithRetry(entry: PersistedRfqEntry): Promise<boolean> {
  try {
    const first = await saveRfqEntry(entry);
    if (first) return true;
  } catch {
    // retry once after short backoff
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  try {
    return await saveRfqEntry(entry);
  } catch {
    return false;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readBoundedString(
  value: unknown,
  field: string,
  opts: { required?: boolean; min?: number; max: number },
  fieldErrors: Record<string, string>
): string {
  if (value === undefined || value === null) {
    if (opts.required) {
      fieldErrors[field] = `${field} is required.`;
    }
    return '';
  }
  if (typeof value !== 'string') {
    fieldErrors[field] = `${field} must be a string.`;
    return '';
  }
  const trimmed = value.trim();
  if (opts.required && trimmed.length === 0) {
    fieldErrors[field] = `${field} is required.`;
    return '';
  }
  if (opts.min && trimmed.length > 0 && trimmed.length < opts.min) {
    fieldErrors[field] = `${field} must be at least ${opts.min} characters.`;
    return '';
  }
  if (trimmed.length > opts.max) {
    fieldErrors[field] = `${field} must be ${opts.max} characters or fewer.`;
    return '';
  }
  return trimmed;
}

function resolveStorefrontFromBody(
  body: Record<string, unknown>,
  fieldErrors: Record<string, string>
): StorefrontRoutingMeta | null {
  const rawId = typeof body.storefrontId === 'string' ? body.storefrontId.trim().toLowerCase() : '';
  const rawCode =
    typeof body.storefrontCode === 'string' ? body.storefrontCode.trim().toUpperCase() : '';

  if (!rawId && !rawCode) {
    fieldErrors.storefrontCode = 'storefrontCode or storefrontId is required.';
    return null;
  }

  let matchedById: StorefrontRoutingMeta | undefined;
  if (rawId) {
    matchedById = STOREFRONT_ROUTING_MAP[rawId];
    if (!matchedById) {
      fieldErrors.storefrontId = 'Unsupported storefrontId.';
      return null;
    }
  }

  let matchedByCode: StorefrontRoutingMeta | undefined;
  if (rawCode) {
    matchedByCode = Object.values(STOREFRONT_ROUTING_MAP).find((m) => m.code === rawCode);
    if (!matchedByCode) {
      fieldErrors.storefrontCode = 'Unsupported storefrontCode.';
      return null;
    }
  }

  if (matchedById && matchedByCode && matchedById.id !== matchedByCode.id) {
    fieldErrors.storefrontCode = 'storefrontCode does not match storefrontId.';
    return null;
  }

  return matchedByCode || matchedById || null;
}

export async function processRfqSubmission(
  rawBody: unknown,
  deps: RfqSubmissionDeps = {}
): Promise<RfqProcessResult> {
  if (!isPlainObject(rawBody)) {
    return {
      httpStatus: 400,
      body: {
        ok: false,
        code: 'VALIDATION_ERROR' satisfies RfqOutcomeCode,
        error: 'Request body must be a JSON object.',
      },
    };
  }

  try {
    if (Buffer.byteLength(JSON.stringify(rawBody), 'utf8') > MAX_RFQ_PAYLOAD_BYTES) {
      return {
        httpStatus: 413,
        body: {
          ok: false,
          code: 'VALIDATION_ERROR' satisfies RfqOutcomeCode,
          error: 'Request body exceeds 1 MB limit.',
        },
      };
    }
  } catch {
    return {
      httpStatus: 400,
      body: {
        ok: false,
        code: 'VALIDATION_ERROR' satisfies RfqOutcomeCode,
        error: 'Request body could not be serialized.',
      },
    };
  }

  // Honeypot anti-automation trap: reject silently-filled hidden bot fields without affecting legitimate submissions
  for (const trapKey of ['honeypot', 'companyWebsite', 'website'] as const) {
    const trapVal = rawBody[trapKey];
    if (typeof trapVal === 'string' && trapVal.trim().length > 0) {
      return {
        httpStatus: 400,
        body: {
          ok: false,
          code: 'SPAM_REJECTED' satisfies RfqOutcomeCode,
          error: 'RFQ submission could not be accepted.',
        },
      };
    }
  }

  const fieldErrors: Record<string, string> = {};

  const idempotencyKey = readBoundedString(
    rawBody.idempotencyKey,
    'idempotencyKey',
    { required: true, min: 8, max: 128 },
    fieldErrors
  );
  if (idempotencyKey && !IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
    fieldErrors.idempotencyKey =
      'idempotencyKey must contain only letters, numbers, dots, underscores, colons, or hyphens (8-128 chars).';
  }

  const storefrontMeta = resolveStorefrontFromBody(rawBody, fieldErrors);

  let rfqMode: 'demo' | 'controlled-test' = 'demo';
  if (rawBody.rfqMode !== undefined) {
    const modeVal = readBoundedString(
      rawBody.rfqMode,
      'rfqMode',
      { required: true, max: 40 },
      fieldErrors
    ).toLowerCase();
    if (modeVal !== 'demo' && modeVal !== 'controlled-test') {
      fieldErrors.rfqMode = 'rfqMode must be demo or controlled-test.';
    } else if (
      modeVal === 'controlled-test' &&
      storefrontMeta &&
      storefrontMeta.id !== 'astrateq'
    ) {
      fieldErrors.rfqMode = 'Controlled test mode is only supported for storefront astrateq.';
    } else if (modeVal === 'demo' || modeVal === 'controlled-test') {
      rfqMode = modeVal;
    }
  }

  const storefrontCatalogSkus = storefrontMeta
    ? new Set(STOREFRONTS[storefrontMeta.id as StorefrontId].products.map((p) => p.sku))
    : null;

  if (rawBody.brand !== undefined) {
    const brandVal = readBoundedString(rawBody.brand, 'brand', { required: true, max: 120 }, fieldErrors);
    const matchesControlledTestBrand =
      storefrontMeta?.id === 'astrateq' &&
      rfqMode === 'controlled-test' &&
      brandVal.toLowerCase() === 'astrateq test supplier (prototype only)';
    if (
      brandVal &&
      storefrontMeta &&
      !matchesControlledTestBrand &&
      brandVal.toLowerCase() !== storefrontMeta.brand.toLowerCase()
    ) {
      fieldErrors.brand = `brand does not match storefront ${storefrontMeta.id}.`;
    }
  }

  // Validate hardware line items
  if (rawBody.hardwareLines !== undefined && !Array.isArray(rawBody.hardwareLines)) {
    fieldErrors.hardwareLines = 'hardwareLines must be an array.';
  }
  const rawLines = Array.isArray(rawBody.hardwareLines) ? rawBody.hardwareLines : [];
  if (rawLines.length > 50) {
    fieldErrors.hardwareLines = 'A maximum of 50 hardware line items is supported per RFQ.';
  }

  const sanitizedLines: Array<Record<string, unknown>> = [];
  rawLines.forEach((line, idx) => {
    if (!isPlainObject(line)) {
      fieldErrors[`hardwareLines.${idx}`] = 'Each hardware line item must be an object.';
      return;
    }
    const sku = readBoundedString(
      line.sku,
      `hardwareLines.${idx}.sku`,
      { required: true, max: 64 },
      fieldErrors
    );
    if (sku && storefrontCatalogSkus && !storefrontCatalogSkus.has(sku)) {
      fieldErrors[`hardwareLines.${idx}.sku`] =
        `SKU ${sku} does not belong to the ${storefrontMeta!.brand} catalog.`;
    }
    const qty = line.quantity;
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || qty > 100000) {
      fieldErrors[`hardwareLines.${idx}.quantity`] =
        'Line item quantity must be a whole number between 1 and 100,000.';
    }

    const name = readBoundedString(
      line.name,
      `hardwareLines.${idx}.name`,
      { max: 200 },
      fieldErrors
    );
    const category = readBoundedString(
      line.category,
      `hardwareLines.${idx}.category`,
      { max: 100 },
      fieldErrors
    );
    const unitLabel = readBoundedString(
      line.unitLabel,
      `hardwareLines.${idx}.unitLabel`,
      { max: 40 },
      fieldErrors
    );
    const activeTier = readBoundedString(
      line.activeTier,
      `hardwareLines.${idx}.activeTier`,
      { max: 80 },
      fieldErrors
    );
    const pricingNote = readBoundedString(
      line.pricingNote,
      `hardwareLines.${idx}.pricingNote`,
      { max: 200 },
      fieldErrors
    );

    const unitPriceCad =
      line.unitPriceCad === null || line.unitPriceCad === undefined
        ? null
        : typeof line.unitPriceCad === 'number' && Number.isFinite(line.unitPriceCad) && line.unitPriceCad >= 0
          ? line.unitPriceCad
          : (fieldErrors[`hardwareLines.${idx}.unitPriceCad`] = 'unitPriceCad must be a non-negative number or null.',
            null);

    const lineTotalCad =
      line.lineTotalCad === null || line.lineTotalCad === undefined
        ? null
        : typeof line.lineTotalCad === 'number' && Number.isFinite(line.lineTotalCad) && line.lineTotalCad >= 0
          ? line.lineTotalCad
          : (fieldErrors[`hardwareLines.${idx}.lineTotalCad`] = 'lineTotalCad must be a non-negative number or null.',
            null);

    sanitizedLines.push({
      sku,
      ...(name ? { name } : {}),
      ...(category ? { category } : {}),
      quantity: qty,
      ...(unitLabel ? { unitLabel } : {}),
      ...(activeTier ? { activeTier } : {}),
      unitPriceCad,
      lineTotalCad,
      ...(pricingNote ? { pricingNote } : {}),
    });
  });

  // Validate vehicle groups
  if (rawBody.vehicleGroups !== undefined && !Array.isArray(rawBody.vehicleGroups)) {
    fieldErrors.vehicleGroups = 'vehicleGroups must be an array.';
  }
  const rawGroups = Array.isArray(rawBody.vehicleGroups) ? rawBody.vehicleGroups : [];
  if (rawGroups.length > 50) {
    fieldErrors.vehicleGroups = 'A maximum of 50 vehicle groups is supported per RFQ.';
  }

  const sanitizedGroups: Array<Record<string, unknown>> = [];
  rawGroups.forEach((grp, idx) => {
    if (!isPlainObject(grp)) {
      fieldErrors[`vehicleGroups.${idx}`] = 'Each vehicle group must be an object.';
      return;
    }
    const year = readBoundedString(
      grp.year,
      `vehicleGroups.${idx}.year`,
      { required: true, max: 20 },
      fieldErrors
    );
    if (year && !VEHICLE_YEAR_RE.test(year)) {
      fieldErrors[`vehicleGroups.${idx}.year`] =
        'vehicleGroups year must be a valid 4-digit model year (e.g. 2025).';
    }
    const make = readBoundedString(
      grp.make,
      `vehicleGroups.${idx}.make`,
      { required: true, max: 60 },
      fieldErrors
    );
    const model = readBoundedString(
      grp.model,
      `vehicleGroups.${idx}.model`,
      { required: true, max: 80 },
      fieldErrors
    );
    const vehicleClass = readBoundedString(
      grp.vehicleClass,
      `vehicleGroups.${idx}.vehicleClass`,
      { required: true, max: 60 },
      fieldErrors
    );
    const powerSource = readBoundedString(
      grp.powerSource,
      `vehicleGroups.${idx}.powerSource`,
      { required: true, max: 40 },
      fieldErrors
    );
    if (powerSource && !ALLOWED_POWER_SOURCES.has(powerSource)) {
      fieldErrors[`vehicleGroups.${idx}.powerSource`] =
        'powerSource must be one of OBD-II, J1939, 12V, 24V, USB-C, EV Port, or I don\'t know.';
    }
    const vehicleCount = grp.vehicleCount;
    if (
      typeof vehicleCount !== 'number' ||
      !Number.isInteger(vehicleCount) ||
      vehicleCount < 1 ||
      vehicleCount > 100000
    ) {
      fieldErrors[`vehicleGroups.${idx}.vehicleCount`] =
        'vehicleCount must be a whole number between 1 and 100,000.';
    }
    const groupLabel = readBoundedString(
      grp.groupLabel,
      `vehicleGroups.${idx}.groupLabel`,
      { max: 100 },
      fieldErrors
    );
    const fitmentStatus = readBoundedString(
      grp.fitmentStatus,
      `vehicleGroups.${idx}.fitmentStatus`,
      { max: 40 },
      fieldErrors
    );
    const fitmentLabel = readBoundedString(
      grp.fitmentLabel,
      `vehicleGroups.${idx}.fitmentLabel`,
      { max: 120 },
      fieldErrors
    );
    const id = readBoundedString(grp.id, `vehicleGroups.${idx}.id`, { max: 80 }, fieldErrors);

    sanitizedGroups.push({
      ...(id ? { id } : {}),
      ...(groupLabel ? { groupLabel } : {}),
      year,
      make,
      model,
      vehicleClass,
      vehicleCount,
      powerSource,
      ...(fitmentStatus ? { fitmentStatus } : {}),
      ...(fitmentLabel ? { fitmentLabel } : {}),
    });
  });

  const installationCoordinationRequested = Boolean(rawBody.installationCoordinationRequested);
  if (
    sanitizedLines.length === 0 &&
    sanitizedGroups.length === 0 &&
    !installationCoordinationRequested
  ) {
    fieldErrors.rfqScope =
      'Include at least one hardware item, vehicle group, or installation coordination request.';
  }

  // Validate deployment object
  const sanitizedDeployment: Record<string, string> = {};
  if (!isPlainObject(rawBody.deployment)) {
    fieldErrors.deployment = 'Deployment details object is required.';
  } else {
    const dep = rawBody.deployment;
    sanitizedDeployment.installationPreference = readBoundedString(
      dep.installationPreference,
      'deployment.installationPreference',
      { required: true, max: 160 },
      fieldErrors
    );
    sanitizedDeployment.fleetSize = readBoundedString(
      dep.fleetSize,
      'deployment.fleetSize',
      { required: true, max: 100 },
      fieldErrors
    );
    sanitizedDeployment.rolloutTimeline = readBoundedString(
      dep.rolloutTimeline,
      'deployment.rolloutTimeline',
      { required: true, max: 100 },
      fieldErrors
    );

    const optionalDeploymentKeys = [
      'vehicleTypes',
      'trackingRequirements',
      'connectivityPreference',
      'chargingType',
      'chargingBays',
      'siteConditions',
      'electricalService',
      'siteLocation',
      'vehicleUse',
      'requiredEquipment',
      'upfitLocation',
    ] as const;

    for (const key of optionalDeploymentKeys) {
      const val = readBoundedString(dep[key], `deployment.${key}`, { max: 200 }, fieldErrors);
      if (val) sanitizedDeployment[key] = val;
    }

    const additionalEquipmentNotes = readBoundedString(
      dep.additionalEquipmentNotes,
      'deployment.additionalEquipmentNotes',
      { max: 2000 },
      fieldErrors
    );
    if (additionalEquipmentNotes) {
      const linkMatches = additionalEquipmentNotes.match(/https?:\/\//gi) ?? [];
      if (linkMatches.length > 5) {
        fieldErrors['deployment.additionalEquipmentNotes'] =
          'Additional equipment notes contain too many URLs.';
      } else {
        sanitizedDeployment.additionalEquipmentNotes = additionalEquipmentNotes;
      }
    }
  }

  // Validate contact object & project notes
  const sanitizedContact: Record<string, string> = {};
  if (!isPlainObject(rawBody.contact)) {
    fieldErrors.contact = 'Procurement contact details are required.';
  } else {
    const c = rawBody.contact;
    sanitizedContact.fullName = readBoundedString(
      c.fullName,
      'contact.fullName',
      { required: true, min: 2, max: 120 },
      fieldErrors
    );
    if (sanitizedContact.fullName && /[\r\n]/.test(sanitizedContact.fullName)) {
      fieldErrors['contact.fullName'] = 'Full name cannot contain line breaks.';
    }
    sanitizedContact.companyName = readBoundedString(
      c.companyName,
      'contact.companyName',
      { required: true, min: 1, max: 160 },
      fieldErrors
    );
    if (sanitizedContact.companyName && /[\r\n]/.test(sanitizedContact.companyName)) {
      fieldErrors['contact.companyName'] = 'Company name cannot contain line breaks.';
    }
    const workEmail = readBoundedString(
      c.workEmail,
      'contact.workEmail',
      { required: true, max: 254 },
      fieldErrors
    );
    if (workEmail && (!isValidContactEmail(workEmail) || /[\r\n]/.test(workEmail))) {
      fieldErrors['contact.workEmail'] = 'A valid business email address is required.';
    } else {
      sanitizedContact.workEmail = workEmail;
    }

    const phone = readBoundedString(
      c.phone,
      'contact.phone',
      { required: true, max: 40 },
      fieldErrors
    );
    if (phone && (!isValidContactPhone(phone) || /[\r\n]/.test(phone))) {
      fieldErrors['contact.phone'] =
        'A valid contact telephone number (7 to 20 digits, standard formatting) is required.';
    } else {
      sanitizedContact.phone = phone;
    }

    const provinceOrRegion = readBoundedString(
      c.provinceOrRegion,
      'contact.provinceOrRegion',
      { max: 120 },
      fieldErrors
    );
    if (provinceOrRegion) {
      sanitizedContact.provinceOrRegion = provinceOrRegion;
    }

    const projectNotes = readBoundedString(
      c.projectNotes,
      'contact.projectNotes',
      { max: 3000 },
      fieldErrors
    );
    if (projectNotes) {
      const linkMatches = projectNotes.match(/https?:\/\//gi) ?? [];
      if (linkMatches.length > 5) {
        fieldErrors['contact.projectNotes'] = 'Project notes contain too many URLs.';
      } else {
        sanitizedContact.projectNotes = projectNotes;
      }
    }
  }

  const errorKeys = Object.keys(fieldErrors);
  if (errorKeys.length > 0 || !storefrontMeta) {
    const firstMessage =
      fieldErrors[errorKeys[0]] || 'Please review your quotation request details.';
    return {
      httpStatus: 400,
      body: {
        ok: false,
        code: 'VALIDATION_ERROR' satisfies RfqOutcomeCode,
        error: firstMessage,
        fieldErrors,
      },
    };
  }

  // Canonical semantic payload (never includes client-supplied recipient overrides or volatile timestamps)
  const storefrontConfig = STOREFRONTS[storefrontMeta.id as StorefrontId];
  const effectiveBrand =
    rfqMode === 'controlled-test' && storefrontMeta.id === 'astrateq'
      ? 'Astrateq Test Supplier (prototype only)'
      : storefrontMeta.brand;
  const canonicalPayload: Record<string, unknown> = {
    currency: storefrontConfig.currency,
    storefrontId: storefrontMeta.id,
    storefrontCode: storefrontMeta.code,
    brand: effectiveBrand,
    ...(rfqMode === 'controlled-test' ? { rfqMode: 'controlled-test' } : {}),
    hardwareLines: sanitizedLines,
    installationCoordinationRequested,
    vehicleGroups: sanitizedGroups,
    deployment: sanitizedDeployment,
    contact: sanitizedContact,
  };

  const payloadHash = computeCanonicalPayloadHash(canonicalPayload);
  const storageInfo = getStorageBackendInfo();
  const dispatchEmail = deps.sendEmail ?? sendRfqEmail;
  const storefrontId = storefrontMeta.id as SupplierStorefrontId;
  const supplierPilotReady =
    rfqMode === 'controlled-test'
      ? false
      : deps.isSupplierPilotReady
        ? deps.isSupplierPilotReady(storefrontId)
        : checkSupplierConfigurationCompleteness(SUPPLIER_CONFIGS[storefrontId]).isPilotReady;
  const routingMode = supplierPilotReady
    ? 'pilot-ready'
    : rfqMode === 'controlled-test'
      ? 'controlled-test'
      : 'demo';

  try {
    return await withIdempotencyLock(idempotencyKey, async () => {
      let existing: PersistedRfqEntry | null = null;
      try {
        existing = await findRfqByIdempotencyKey(idempotencyKey);
      } catch {
        return {
          httpStatus: 503,
          body: {
            ok: false,
            code: 'STORAGE_ERROR' satisfies RfqOutcomeCode,
            error: 'Durable RFQ intake storage lookup failed. No supplier email was sent.',
            recordPreserved: false,
            routingMode,
            supplierConfigurationStatus: routingMode,
            supplierPilotReady,
            deliveryProof: buildDeliveryProof({
              durableRecorded: false,
              providerAttempted: false,
              providerAccepted: false,
              allowFrontendConfirmation: false,
              rfqMode,
            }),
          },
        };
      }

      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          return {
            httpStatus: 409,
            body: {
              ok: false,
              code: 'IDEMPOTENCY_CONFLICT' satisfies RfqOutcomeCode,
              error:
                'This submission reference was already used for a different quotation request. Start a new quote to submit updated details.',
              deliveryProof: buildDeliveryProof({
                durableRecorded: false,
                providerAttempted: false,
                providerAccepted: false,
                allowFrontendConfirmation: false,
                rfqMode,
              }),
            },
          };
        }

        if (existing.status === 'delivered' && existing.emailDelivery?.delivered) {
          const createdTimestamp = existing.createdAt || existing.persistedAt;
          const existingRfqMode =
            existing.payload?.rfqMode === 'controlled-test' ? 'controlled-test' : 'demo';
          const publicEmailDelivery = buildPublicEmailDeliveryMeta({
            configured: true,
            attempted: true,
            delivered: true,
            sentAt: existing.emailDelivery.sentAt,
          });
          const deliveryProof = buildDeliveryProof({
            durableRecorded: true,
            recordedAt: existing.persistedAt,
            providerAttempted: true,
            providerAccepted: true,
            acceptedAt: existing.emailDelivery.sentAt,
            allowFrontendConfirmation: true,
            rfqMode: existingRfqMode,
          });
          return {
            httpStatus: 200,
            body: {
              ok: true,
              code: 'DUPLICATE_REPLAY' satisfies RfqOutcomeCode,
              deduplicated: true,
              quoteId: existing.quoteId,
              createdAt: createdTimestamp,
              persistedAt: existing.persistedAt,
              status: existing.status,
              routingMode,
              supplierConfigurationStatus: routingMode,
              supplierPilotReady,
              externalDeliveryConfigured: supplierPilotReady,
              emailDelivery: publicEmailDelivery,
              deliveryProof,
              record: toPublicRfqRecord({
                ...existing,
                createdAt: createdTimestamp,
              }),
            },
          };
        }
      }

      const quoteId = existing?.quoteId || (await generateUniqueQuoteId(storefrontMeta.code));
      const createdAt = existing?.createdAt || existing?.persistedAt || new Date().toISOString();
      const persistedAt = existing?.persistedAt || createdAt;
      const storedPayload: Record<string, unknown> = {
        ...canonicalPayload,
        idempotencyKey,
        quoteId,
        persistedAt,
      };

      const resolveEmailConfig = deps.getEmailConfig ?? getEmailRoutingConfig;
      const emailConfig = resolveEmailConfig(storefrontMeta.id, { rfqMode });

      if (!emailConfig.configured || !storageInfo.durable) {
        const internalReasons: string[] = [];
        if (!emailConfig.configured) {
          internalReasons.push(`Email routing missing: ${emailConfig.missingConfig.join(', ')}`);
        }
        if (!storageInfo.durable) {
          internalReasons.push(`Durable idempotency storage missing: ${storageInfo.missingConfig.join(', ')}`);
        }
        const internalConfigMessage = `RFQ configuration incomplete. ${internalReasons.join('; ')}.`;
        const publicConfigMessage =
          rfqMode === 'controlled-test'
            ? !emailConfig.configured && !storageInfo.durable
              ? 'Controlled test RFQ submission could not be completed because the test inbox destination or verified sender is not configured and durable intake recording is not active.'
              : !emailConfig.configured
                ? 'Controlled test RFQ submission could not be completed because the test inbox destination or verified sender configuration is incomplete.'
                : 'Controlled test RFQ submission could not be completed because durable intake recording is not yet active.'
            : !emailConfig.configured && !storageInfo.durable
              ? 'RFQ submission could not be completed because the RFQ destination is pending supplier confirmation and intake recording is not yet active.'
              : !emailConfig.configured
                ? 'RFQ submission could not be completed because the RFQ destination is pending supplier confirmation.'
                : 'RFQ submission could not be completed because intake recording is not yet active.';

        const emailDeliveryMeta: PersistedEmailDeliveryMeta = {
          configured: emailConfig.configured,
          attempted: false,
          delivered: false,
          error: internalConfigMessage,
          missingConfig: emailConfig.missingConfig,
        };
        const entry: PersistedRfqEntry = {
          quoteId,
          idempotencyKey,
          payloadHash,
          storefrontId: storefrontMeta.id,
          storefrontCode: storefrontMeta.code,
          brand: effectiveBrand,
          status: 'configuration_error',
          createdAt,
          persistedAt,
          updatedAt: new Date().toISOString(),
          emailDelivery: emailDeliveryMeta,
          payload: storedPayload,
        };
        const recordPreserved = storageInfo.durable
          ? await saveRfqEntryWithRetry(entry)
          : false;

        return {
          httpStatus: 503,
          body: {
            ok: false,
            code: 'CONFIGURATION_ERROR' satisfies RfqOutcomeCode,
            error: publicConfigMessage,
            routingConfigured: emailConfig.configured,
            storageConfigured: storageInfo.durable,
            routingMode,
            supplierConfigurationStatus: routingMode,
            supplierPilotReady,
            quoteId: recordPreserved ? quoteId : undefined,
            recordPreserved,
            emailDelivery: buildPublicEmailDeliveryMeta({
              configured: emailConfig.configured,
              attempted: false,
              delivered: false,
            }),
            deliveryProof: buildDeliveryProof({
              durableRecorded: recordPreserved,
              recordedAt: recordPreserved ? persistedAt : undefined,
              providerAttempted: false,
              providerAccepted: false,
              allowFrontendConfirmation: false,
              rfqMode,
            }),
          },
        };
      }

      // Record durably before calling external email provider so provider dispatch never proceeds without durable storage.
      const preDispatchEntry: PersistedRfqEntry = {
        quoteId,
        idempotencyKey,
        payloadHash,
        storefrontId: storefrontMeta.id,
        storefrontCode: storefrontMeta.code,
        brand: effectiveBrand,
        status: 'pending_delivery',
        createdAt,
        persistedAt,
        updatedAt: new Date().toISOString(),
        emailDelivery: {
          configured: true,
          attempted: false,
          delivered: false,
        },
        payload: storedPayload,
      };
      const preRecorded = await saveRfqEntryWithRetry(preDispatchEntry);
      if (!preRecorded) {
        return {
          httpStatus: 503,
          body: {
            ok: false,
            code: 'STORAGE_ERROR' satisfies RfqOutcomeCode,
            error:
              'Durable RFQ intake storage failed before dispatch. Your entered quote data has been preserved; no supplier email was sent.',
            recordPreserved: false,
            routingMode,
            supplierConfigurationStatus: routingMode,
            supplierPilotReady,
            deliveryProof: buildDeliveryProof({
              durableRecorded: false,
              providerAttempted: false,
              providerAccepted: false,
              allowFrontendConfirmation: false,
              rfqMode,
            }),
          },
        };
      }

      try {
        const delivery = await dispatchEmail(
          {
            quoteId,
            storefrontId: storefrontMeta.id,
            brand: effectiveBrand,
            persistedAt,
            payload: storedPayload,
          },
          emailConfig
        );

        if (!delivery.delivered) {
          throw new Error('Email provider did not confirm acceptance.');
        }

        const emailDeliveryMeta: PersistedEmailDeliveryMeta = {
          configured: true,
          attempted: true,
          delivered: true,
          provider: delivery.provider,
          recipientMasked: delivery.recipientMasked,
          messageId: delivery.messageId,
          sentAt: delivery.sentAt,
        };

        const entry: PersistedRfqEntry = {
          quoteId,
          idempotencyKey,
          payloadHash,
          storefrontId: storefrontMeta.id,
          storefrontCode: storefrontMeta.code,
          brand: effectiveBrand,
          status: 'delivered',
          createdAt,
          persistedAt,
          updatedAt: new Date().toISOString(),
          emailDelivery: emailDeliveryMeta,
          payload: storedPayload,
        };

        const recordPreserved = await saveRfqEntryWithRetry(entry);
        if (!recordPreserved) {
          return {
            httpStatus: 503,
            body: {
              ok: false,
              code: 'STORAGE_ERROR' satisfies RfqOutcomeCode,
              error:
                'Durable RFQ recording could not be confirmed after provider acceptance. Your entered quote data has been preserved.',
              quoteId,
              recordPreserved: false,
              routingMode,
              supplierConfigurationStatus: routingMode,
              supplierPilotReady,
              emailDelivery: buildPublicEmailDeliveryMeta({
                configured: true,
                attempted: true,
                delivered: true,
                sentAt: delivery.sentAt,
              }),
              deliveryProof: buildDeliveryProof({
                durableRecorded: false,
                providerAttempted: true,
                providerAccepted: true,
                acceptedAt: delivery.sentAt,
                allowFrontendConfirmation: false,
                rfqMode,
              }),
            },
          };
        }

        const publicEmailDelivery = buildPublicEmailDeliveryMeta({
          configured: true,
          attempted: true,
          delivered: true,
          sentAt: delivery.sentAt,
        });
        const deliveryProof = buildDeliveryProof({
          durableRecorded: true,
          recordedAt: persistedAt,
          providerAttempted: true,
          providerAccepted: true,
          acceptedAt: delivery.sentAt,
          allowFrontendConfirmation: true,
          rfqMode,
        });

        return {
          httpStatus: 201,
          body: {
            ok: true,
            code: 'RFQ_SUBMITTED' satisfies RfqOutcomeCode,
            deduplicated: false,
            quoteId,
            createdAt,
            persistedAt,
            status: entry.status,
            recordPreserved: true,
            routingMode,
            supplierConfigurationStatus: routingMode,
            supplierPilotReady,
            externalDeliveryConfigured: supplierPilotReady,
            emailDelivery: publicEmailDelivery,
            deliveryProof,
            record: toPublicRfqRecord(entry),
          },
        };
      } catch (err) {
        const isTimeout = err instanceof EmailDeliveryTimeoutError;
        const msg = err instanceof Error ? err.message : 'Unknown email provider error.';
        const emailDeliveryMeta: PersistedEmailDeliveryMeta = {
          configured: true,
          attempted: true,
          delivered: false,
          error: redactRuntimeSecrets(msg),
        };

        const entry: PersistedRfqEntry = {
          quoteId,
          idempotencyKey,
          payloadHash,
          storefrontId: storefrontMeta.id,
          storefrontCode: storefrontMeta.code,
          brand: effectiveBrand,
          status: 'delivery_failed',
          createdAt,
          persistedAt,
          updatedAt: new Date().toISOString(),
          emailDelivery: emailDeliveryMeta,
          payload: storedPayload,
        };
        const recordPreserved = await saveRfqEntryWithRetry(entry);

        return {
          httpStatus: isTimeout ? 504 : 502,
          body: {
            ok: false,
            code: (isTimeout ? 'PROVIDER_TIMEOUT' : 'PROVIDER_ERROR') satisfies RfqOutcomeCode,
            error:
              rfqMode === 'controlled-test'
                ? isTimeout
                  ? 'Controlled test RFQ delivery timed out before mail provider acceptance was confirmed.'
                  : 'Controlled test RFQ delivery failed before mail provider acceptance was confirmed.'
                : isTimeout
                  ? 'RFQ intake delivery timed out before provider acceptance was confirmed.'
                  : 'RFQ intake delivery failed before provider acceptance was confirmed.',
            quoteId: recordPreserved ? quoteId : undefined,
            recordPreserved,
            routingMode,
            supplierConfigurationStatus: routingMode,
            supplierPilotReady,
            emailDelivery: buildPublicEmailDeliveryMeta({
              configured: true,
              attempted: true,
              delivered: false,
            }),
            deliveryProof: buildDeliveryProof({
              durableRecorded: recordPreserved,
              recordedAt: recordPreserved ? persistedAt : undefined,
              providerAttempted: true,
              providerAccepted: false,
              allowFrontendConfirmation: false,
              rfqMode,
            }),
          },
        };
      }
    });
  } catch (err) {
    if (err instanceof IdempotencyLockTimeoutError) {
      return {
        httpStatus: 409,
        body: {
          ok: false,
          code: 'IDEMPOTENCY_IN_PROGRESS' satisfies RfqOutcomeCode,
          error: err.message,
        },
      };
    }
    if (err instanceof StorageUnavailableError) {
      console.error('[rfq] storage unavailable:', redactRuntimeSecrets(err.message));
      return {
        httpStatus: 503,
        body: {
          ok: false,
          code: 'STORAGE_ERROR' satisfies RfqOutcomeCode,
          error:
            'Durable RFQ intake storage is temporarily unavailable. Your entered quote data has been preserved; no supplier email was sent.',
          recordPreserved: false,
          routingMode,
          supplierConfigurationStatus: routingMode,
          supplierPilotReady,
          deliveryProof: buildDeliveryProof({
            durableRecorded: false,
            providerAttempted: false,
            providerAccepted: false,
            allowFrontendConfirmation: false,
            rfqMode,
          }),
        },
      };
    }
    const safeMsg = err instanceof Error ? redactRuntimeSecrets(err.message) : 'Unexpected storage/processing error.';
    console.error('[rfq] unexpected submission error:', safeMsg);
    throw err;
  }
}

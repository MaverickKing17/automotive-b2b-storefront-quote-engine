import type {
  ContactDetails,
  PowerSourceOption,
  QuoteLineItem,
  VehicleGroup,
} from '../types/quote';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_FORMAT_RE = /^[+\d().\-\s/]+(?:\s*(?:ext\.?|x)\s*\d{1,6})?$/i;
const VEHICLE_YEAR_RE = /^(?:19[89]\d|20[0-3]\d)(?:\s*[-–/]\s*(?:19[89]\d|20[0-3]\d))?$/;
const WHOLE_INT_RE = /^-?\d+$/;

export const MAX_RFQ_QUANTITY = 100000;

export const ALLOWED_POWER_SOURCES = new Set<string>([
  'OBD-II',
  'J1939',
  '12V',
  '24V',
  'USB-C',
  'EV Port',
  "I don't know",
]);

export function isValidContactEmail(email: string): boolean {
  const trimmed = email.trim();
  if (!EMAIL_RE.test(trimmed) || trimmed.length > 254) return false;
  const [local, domain, ...extra] = trimmed.split('@');
  if (!local || !domain || extra.length > 0) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return false;
  return domain.split('.').every((label) => label.length >= 1 && label.length <= 63);
}

export function isValidContactPhone(phone: string): boolean {
  const trimmed = phone.trim();
  if (!trimmed || trimmed.length > 40) return false;
  if (!PHONE_FORMAT_RE.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, '').length;
  return digits >= 7 && digits <= 20;
}

export function parsePositiveWholeNumber(
  raw: string,
  noun: 'hardware' | 'vehicle'
): { valid: true; value: number } | { valid: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      valid: false,
      error:
        noun === 'vehicle'
          ? 'Vehicle quantity is required (enter 1 or more).'
          : 'Quantity is required (enter 1 or more).',
    };
  }

  if (!WHOLE_INT_RE.test(trimmed)) {
    return {
      valid: false,
      error:
        noun === 'vehicle'
          ? 'Enter a whole vehicle quantity of 1 or more.'
          : 'Enter a whole quantity of 1 or more.',
    };
  }

  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return {
      valid: false,
      error:
        noun === 'vehicle'
          ? 'Vehicle quantity must be 1 or more (cannot be zero or negative).'
          : 'Quantity must be 1 or more (cannot be zero or negative).',
    };
  }

  if (parsed > MAX_RFQ_QUANTITY) {
    return {
      valid: false,
      error:
        noun === 'vehicle'
          ? `Vehicle quantity cannot exceed ${MAX_RFQ_QUANTITY.toLocaleString('en-CA')}.`
          : `Quantity cannot exceed ${MAX_RFQ_QUANTITY.toLocaleString('en-CA')}.`,
    };
  }

  return { valid: true, value: parsed };
}

export type ManualVehicleField = 'year' | 'make' | 'model' | 'vehicleClass' | 'qty';
export type ManualVehicleErrors = Partial<Record<ManualVehicleField, string>>;

export function validateManualVehicleInput(fields: {
  year: string;
  make: string;
  model: string;
  vehicleClass: string;
  qtyDraft: string;
}): {
  errors: ManualVehicleErrors;
  firstErrorField: ManualVehicleField | null;
  parsedQty: number | null;
  hasErrors: boolean;
} {
  const errors: ManualVehicleErrors = {};
  const year = fields.year.trim();
  const make = fields.make.trim();
  const model = fields.model.trim();
  const vehicleClass = fields.vehicleClass.trim();

  if (!year) {
    errors.year = 'Select a vehicle model year.';
  } else if (!VEHICLE_YEAR_RE.test(year)) {
    errors.year = 'Select a valid 4-digit vehicle model year.';
  }
  if (!make) {
    errors.make = 'Select a vehicle make.';
  }
  if (!model) {
    errors.model = 'Select a vehicle model or chassis.';
  }
  if (!vehicleClass) {
    errors.vehicleClass = 'Select a vehicle class.';
  }

  const qtyCheck = parsePositiveWholeNumber(fields.qtyDraft, 'vehicle');
  if (!qtyCheck.valid) {
    errors.qty = qtyCheck.error;
  }

  const order: ManualVehicleField[] = ['year', 'make', 'model', 'vehicleClass', 'qty'];
  const firstErrorField = order.find((key) => Boolean(errors[key])) ?? null;

  return {
    errors,
    firstErrorField,
    parsedQty: qtyCheck.valid ? qtyCheck.value : null,
    hasErrors: firstErrorField !== null,
  };
}

export type ContactField = 'fullName' | 'companyName' | 'workEmail' | 'phone';
export type ContactFieldErrors = Partial<Record<ContactField, string>>;

export function validateSingleContactField(
  field: ContactField,
  value: string
): string | undefined {
  const trimmed = value.trim();
  if (field === 'fullName') {
    if (!trimmed) return 'Full name is required.';
    if (trimmed.length < 2) return 'Full name must be at least 2 characters.';
    if (trimmed.length > 120) return 'Full name must be 120 characters or fewer.';
    return undefined;
  }
  if (field === 'companyName') {
    if (!trimmed) return 'Company name is required.';
    if (trimmed.length > 160) return 'Company name must be 160 characters or fewer.';
    return undefined;
  }
  if (field === 'workEmail') {
    if (!trimmed) return 'Work email is required.';
    if (!isValidContactEmail(trimmed)) {
      return 'Enter a valid business email address (e.g., name@company.com).';
    }
    return undefined;
  }
  if (!trimmed) return 'Phone number is required.';
  if (!isValidContactPhone(trimmed)) {
    return 'Enter a valid telephone number (7 to 20 digits, standard formatting).';
  }
  return undefined;
}

export function validateContactFields(contact: ContactDetails): {
  errors: ContactFieldErrors;
  firstErrorField: ContactField | null;
  hasErrors: boolean;
} {
  const errors: ContactFieldErrors = {};
  const fields: ContactField[] = ['fullName', 'companyName', 'workEmail', 'phone'];

  for (const field of fields) {
    const err = validateSingleContactField(field, contact[field] ?? '');
    if (err) {
      errors[field] = err;
    }
  }

  const firstErrorField = fields.find((f) => Boolean(errors[f])) ?? null;
  return {
    errors,
    firstErrorField,
    hasErrors: firstErrorField !== null,
  };
}

export type Step1FocusTarget =
  | { type: 'line-qty'; sku: string }
  | { type: 'manual'; field: ManualVehicleField }
  | { type: 'group-count'; groupId: string }
  | { type: 'group-power'; groupId: string }
  | { type: 'add-manual-vehicle-btn' };

export interface Step1ValidationResult {
  hasErrors: boolean;
  lineQtyErrors: Record<string, string>;
  groupCountErrors: Record<string, string>;
  groupPowerErrors: Record<string, string>;
  groupCompletenessErrors: Record<string, string>;
  manualErrors: ManualVehicleErrors;
  manualPendingIncomplete: boolean;
  bannerError: string | null;
  firstFocusTarget: Step1FocusTarget | null;
}

export function isValidPowerSourceValue(powerSource: PowerSourceOption | string): boolean {
  return Boolean(powerSource) && ALLOWED_POWER_SOURCES.has(powerSource);
}

export function validateStep1State(params: {
  lineItems: QuoteLineItem[];
  lineQtyDrafts: Record<string, string>;
  vehicleGroups: VehicleGroup[];
  groupCountDrafts: Record<string, string>;
  installationRequested: boolean;
  manualForm: {
    open: boolean;
    year: string;
    make: string;
    model: string;
    vehicleClass: string;
    qtyDraft: string;
  };
}): Step1ValidationResult {
  const lineQtyErrors: Record<string, string> = {};
  const groupCountErrors: Record<string, string> = {};
  const groupPowerErrors: Record<string, string> = {};
  const groupCompletenessErrors: Record<string, string> = {};
  let manualErrors: ManualVehicleErrors = {};
  let manualPendingIncomplete = false;
  let firstFocusTarget: Step1FocusTarget | null = null;

  for (const item of params.lineItems) {
    const raw =
      params.lineQtyDrafts[item.sku] !== undefined
        ? params.lineQtyDrafts[item.sku]
        : String(item.quantity);
    const check = parsePositiveWholeNumber(raw, 'hardware');
    if (!check.valid) {
      lineQtyErrors[item.sku] = check.error;
      if (!firstFocusTarget) {
        firstFocusTarget = { type: 'line-qty', sku: item.sku };
      }
    }
  }

  for (const group of params.vehicleGroups) {
    const missingParts: string[] = [];
    if (!group.year?.trim() || !VEHICLE_YEAR_RE.test(group.year.trim())) missingParts.push('year');
    if (!group.make?.trim()) missingParts.push('make');
    if (!group.model?.trim()) missingParts.push('model');
    if (!group.vehicleClass?.trim()) missingParts.push('vehicle class');

    if (missingParts.length > 0) {
      groupCompletenessErrors[group.id] = `Vehicle group is incomplete (missing ${missingParts.join(', ')}). Remove and re-add this vehicle group.`;
    }

    const rawCount =
      params.groupCountDrafts[group.id] !== undefined
        ? params.groupCountDrafts[group.id]
        : String(group.vehicleCount);
    const countCheck = parsePositiveWholeNumber(rawCount, 'vehicle');
    if (!countCheck.valid) {
      groupCountErrors[group.id] = countCheck.error;
      if (!firstFocusTarget) {
        firstFocusTarget = { type: 'group-count', groupId: group.id };
      }
    }

    if (!isValidPowerSourceValue(group.powerSource)) {
      groupPowerErrors[group.id] =
        `Select a power source for ${group.year || 'this'} ${group.make || 'vehicle'} ${group.model || 'group'}.`.trim();
      if (!firstFocusTarget) {
        firstFocusTarget = { type: 'group-power', groupId: group.id };
      }
    }
  }

  const manualHasAnyInput = Boolean(
    params.manualForm.year.trim() ||
      params.manualForm.make.trim() ||
      params.manualForm.model.trim() ||
      params.manualForm.vehicleClass.trim() ||
      (params.manualForm.qtyDraft.trim() !== '' && params.manualForm.qtyDraft.trim() !== '1')
  );

  const emptyScope =
    params.lineItems.length === 0 &&
    params.vehicleGroups.length === 0 &&
    !params.installationRequested;

  if (params.manualForm.open && (manualHasAnyInput || emptyScope)) {
    const manualCheck = validateManualVehicleInput({
      year: params.manualForm.year,
      make: params.manualForm.make,
      model: params.manualForm.model,
      vehicleClass: params.manualForm.vehicleClass,
      qtyDraft: params.manualForm.qtyDraft,
    });
    if (manualCheck.hasErrors) {
      manualErrors = manualCheck.errors;
      manualPendingIncomplete = true;
      if (!firstFocusTarget && manualCheck.firstErrorField) {
        firstFocusTarget = { type: 'manual', field: manualCheck.firstErrorField };
      }
    } else if (manualHasAnyInput) {
      manualPendingIncomplete = true;
    }
  }

  let bannerError: string | null = null;
  if (emptyScope) {
    bannerError = 'Add at least one hardware item or vehicle group before continuing.';
    if (!firstFocusTarget) {
      firstFocusTarget = { type: 'add-manual-vehicle-btn' };
    }
  } else if (
    Object.keys(lineQtyErrors).length > 0 ||
    Object.keys(groupCountErrors).length > 0 ||
    Object.keys(groupPowerErrors).length > 0 ||
    Object.keys(groupCompletenessErrors).length > 0
  ) {
    bannerError = 'Fix the highlighted fields above before continuing.';
  } else if (manualPendingIncomplete) {
    bannerError = Object.keys(manualErrors).length > 0
      ? 'Complete all required manual vehicle group fields and click "Add vehicle group", or click "Cancel".'
      : 'Click "Add vehicle group" to attach your manual vehicle group, or click "Cancel".';
  }

  const hasErrors = Boolean(
    emptyScope ||
      Object.keys(lineQtyErrors).length > 0 ||
      Object.keys(groupCountErrors).length > 0 ||
      Object.keys(groupPowerErrors).length > 0 ||
      Object.keys(groupCompletenessErrors).length > 0 ||
      manualPendingIncomplete
  );

  return {
    hasErrors,
    lineQtyErrors,
    groupCountErrors,
    groupPowerErrors,
    groupCompletenessErrors,
    manualErrors,
    manualPendingIncomplete,
    bannerError,
    firstFocusTarget,
  };
}

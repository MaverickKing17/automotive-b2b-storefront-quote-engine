import { clientConfig, type PolicyItem } from './clientConfig.js';

export type SupplierStorefrontId = 'astrateq' | 'northlink' | 'voltdepot' | 'truenorth';
export type SupplierStorefrontCode = 'AST' | 'NLT' | 'VDS' | 'TNU';
export type SupplierConfigurationStatus = 'demo' | 'pilot-ready';
export type RfqRoutingStatus = 'pending' | 'configured';
export type PolicyConfigurationStatus = 'demo-placeholder' | 'supplier-approved';
export type PricingPostureStatus = 'demo-sample' | 'supplier-approved';
export type CompatibilityDataStatus = 'demo-unverified' | 'supplier-approved';

export type SupplierConfigFieldKey =
  | 'supplierLegalName'
  | 'supplierDisplayName'
  | 'supplierContactEmail'
  | 'supplierPhone'
  | 'supplierAddressOrHub'
  | 'rfqRecipientRouting'
  | 'policyText'
  | 'supportEscalationText'
  | 'pricingPosture'
  | 'compatibilityDataApprover';

export interface SupplierConfiguration {
  storefrontId: SupplierStorefrontId;
  storefrontCode: SupplierStorefrontCode;
  /** Authorized legal entity name (blank until real supplier is onboarded). */
  supplierLegalName: string;
  /** Storefront display name shown in UI chrome. */
  supplierDisplayName: string;
  /** Public supplier buyer-support contact email (blank when pending configuration). */
  supplierContactEmail: string;
  /** Public supplier telephone number (blank when pending configuration). */
  supplierPhone: string;
  /** Supplier physical address or regional distribution hub (blank when pending configuration). */
  supplierAddressOrHub: string;
  /** Server-side RFQ routing readiness status ('pending' until destination inbox is confirmed). */
  rfqRecipientRoutingStatus: RfqRoutingStatus;
  /** Explicit server-side routing confirmation flag (actual recipient stays server-only). */
  rfqRecipientRoutingConfigured: boolean;
  /** Non-secret routing label (never store an email address or internal technical identifier). */
  rfqRecipientRoutingLabel: string;
  /** Whether published policies are demo placeholders or supplier-approved legal terms. */
  policyConfigurationStatus: PolicyConfigurationStatus;
  /** Active storefront policy documents. */
  policies: PolicyItem[];
  /** Buyer technical support & RMA escalation guidance (blank when pending configuration). */
  supportEscalationText: string;
  /** Whether published CAD prices are sample demo tiers or supplier-approved pricing posture. */
  pricingPostureStatus: PricingPostureStatus;
  /** Supplier-approved commercial pricing posture summary (blank in demo mode). */
  pricingPostureNote: string;
  /** Whether vehicle/hardware compatibility records are demo-unverified or supplier-approved. */
  compatibilityDataStatus: CompatibilityDataStatus;
  /** Designated supplier compatibility-data approver name or role (blank in demo mode). */
  compatibilityApproverName: string;
  /** Declared target mode; effective readiness stays 'demo' unless all required approvals pass. */
  configurationStatus: SupplierConfigurationStatus;
}

export interface MissingSupplierField {
  key: SupplierConfigFieldKey;
  label: string;
  reason: string;
}

export interface SupplierReadinessReport {
  storefrontId: SupplierStorefrontId;
  storefrontCode: SupplierStorefrontCode;
  declaredStatus: SupplierConfigurationStatus;
  effectiveStatus: SupplierConfigurationStatus;
  isPilotReady: boolean;
  isComplete: boolean;
  requiredFieldCount: number;
  configuredFieldCount: number;
  configuredFields: SupplierConfigFieldKey[];
  missingFields: MissingSupplierField[];
  approvalFlags: {
    rfqRoutingConfigured: boolean;
    policiesSupplierApproved: boolean;
    pricingSupplierApproved: boolean;
    compatibilitySupplierApproved: boolean;
  };
  resolvedDisplay: {
    supplierName: string;
    legalNameDisplay: string;
    contactEmailDisplay: string;
    phoneDisplay: string;
    addressOrHubDisplay: string;
    rfqRoutingDisplay: string;
    policyStatusLabel: string;
    supportEscalationDisplay: string;
    pricingPostureDisplay: string;
    compatibilityApproverDisplay: string;
    configurationModeDisplay: string;
  };
}

const PLACEHOLDER_TEXT_RE =
  /\b(demo|placeholder|pending configuration|config required|configuration required|sample|tbd|to be determined|unconfigured)\b/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESERVED_EXAMPLE_EMAIL_RE = /(@example\.com$|@example\.org$|@example\.net$|\.example$)/i;
const FICTIONAL_555_PHONE_RE = /\b555[-.\s]?01\d{2}\b/;

function isPlaceholderValue(value: string | undefined | null): boolean {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return true;
  return PLACEHOLDER_TEXT_RE.test(trimmed);
}

function isValidNonPlaceholderEmail(email: string | undefined | null): boolean {
  const trimmed = (email ?? '').trim();
  if (!trimmed || !EMAIL_RE.test(trimmed)) return false;
  if (RESERVED_EXAMPLE_EMAIL_RE.test(trimmed)) return false;
  if (isPlaceholderValue(trimmed)) return false;
  return true;
}

function isValidNonPlaceholderPhone(phone: string | undefined | null): boolean {
  const trimmed = (phone ?? '').trim();
  if (!trimmed || isPlaceholderValue(trimmed)) return false;
  if (FICTIONAL_555_PHONE_RE.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 20;
}

function sanitizeRoutingLabelForDisplay(
  label: string,
  status: RfqRoutingStatus,
  isConfigured: boolean
): string {
  const trimmed = label.trim();
  if (
    status !== 'configured' ||
    !isConfigured ||
    isPlaceholderValue(trimmed) ||
    EMAIL_RE.test(trimmed) ||
    trimmed.includes('@')
  ) {
    return 'RFQ destination pending supplier confirmation (demonstration intake route)';
  }
  return `Configured supplier intake (${trimmed})`;
}

function arePoliciesSupplierApproved(config: SupplierConfiguration): boolean {
  if (config.policyConfigurationStatus !== 'supplier-approved') {
    return false;
  }
  if (!Array.isArray(config.policies) || config.policies.length === 0) {
    return false;
  }
  return config.policies.every((pol) => {
    if (
      !pol.title.trim() ||
      !pol.summary.trim() ||
      !Array.isArray(pol.fullText) ||
      pol.fullText.length === 0
    ) {
      return false;
    }
    if (isPlaceholderValue(pol.demoTag) || isPlaceholderValue(pol.summary)) {
      return false;
    }
    return pol.fullText.every(
      (paragraph) => paragraph.trim().length > 0 && !isPlaceholderValue(paragraph)
    );
  });
}

export function checkSupplierConfigurationCompleteness(
  config: SupplierConfiguration
): SupplierReadinessReport {
  const missingFields: MissingSupplierField[] = [];
  const configuredFields: SupplierConfigFieldKey[] = [];

  const legalReady = !isPlaceholderValue(config.supplierLegalName);
  if (!legalReady) {
    missingFields.push({
      key: 'supplierLegalName',
      label: 'Supplier legal entity name',
      reason: 'Authorized supplier legal business name is not yet configured.',
    });
  } else {
    configuredFields.push('supplierLegalName');
  }

  const displayReady = !isPlaceholderValue(config.supplierDisplayName);
  if (!displayReady) {
    missingFields.push({
      key: 'supplierDisplayName',
      label: 'Supplier display name',
      reason: 'Storefront supplier display name is not yet configured.',
    });
  } else {
    configuredFields.push('supplierDisplayName');
  }

  const emailReady = isValidNonPlaceholderEmail(config.supplierContactEmail);
  if (!emailReady) {
    missingFields.push({
      key: 'supplierContactEmail',
      label: 'Public contact email',
      reason: 'Verified supplier buyer-support email address is pending configuration.',
    });
  } else {
    configuredFields.push('supplierContactEmail');
  }

  const phoneReady = isValidNonPlaceholderPhone(config.supplierPhone);
  if (!phoneReady) {
    missingFields.push({
      key: 'supplierPhone',
      label: 'Support phone',
      reason: 'Verified supplier telephone number is pending configuration.',
    });
  } else {
    configuredFields.push('supplierPhone');
  }

  const addressReady = !isPlaceholderValue(config.supplierAddressOrHub);
  if (!addressReady) {
    missingFields.push({
      key: 'supplierAddressOrHub',
      label: 'Address / distribution hub',
      reason: 'Supplier physical address or regional distribution hub is pending configuration.',
    });
  } else {
    configuredFields.push('supplierAddressOrHub');
  }

  const routingContainsEmail =
    config.rfqRecipientRoutingLabel.includes('@') ||
    EMAIL_RE.test(config.rfqRecipientRoutingLabel.trim());
  const routingConfigured =
    config.rfqRecipientRoutingStatus === 'configured' &&
    config.rfqRecipientRoutingConfigured &&
    !isPlaceholderValue(config.rfqRecipientRoutingLabel) &&
    !routingContainsEmail;
  if (!routingConfigured) {
    missingFields.push({
      key: 'rfqRecipientRouting',
      label: 'RFQ destination status',
      reason: routingContainsEmail
        ? 'Destination label must be a general desk name without an email address.'
        : 'RFQ destination pending supplier confirmation.',
    });
  } else {
    configuredFields.push('rfqRecipientRouting');
  }

  const policiesApproved = arePoliciesSupplierApproved(config);
  if (!policiesApproved) {
    missingFields.push({
      key: 'policyText',
      label: 'Policy text status',
      reason:
        'Published policy cards currently show sample demo structures and require supplier-approved legal terms.',
    });
  } else {
    configuredFields.push('policyText');
  }

  const supportReady = !isPlaceholderValue(config.supportEscalationText);
  if (!supportReady) {
    missingFields.push({
      key: 'supportEscalationText',
      label: 'Support / escalation text',
      reason:
        'Supplier technical support hours and RMA escalation instructions are pending configuration.',
    });
  } else {
    configuredFields.push('supportEscalationText');
  }

  const pricingApproved =
    config.pricingPostureStatus === 'supplier-approved' &&
    !isPlaceholderValue(config.pricingPostureNote);
  if (!pricingApproved) {
    missingFields.push({
      key: 'pricingPosture',
      label: 'Pricing posture status',
      reason:
        'Published CAD prices remain sample demonstration tiers until supplier pricing approval is recorded.',
    });
  } else {
    configuredFields.push('pricingPosture');
  }

  const compatibilityApproved =
    config.compatibilityDataStatus === 'supplier-approved' &&
    !isPlaceholderValue(config.compatibilityApproverName);
  if (!compatibilityApproved) {
    missingFields.push({
      key: 'compatibilityDataApprover',
      label: 'Compatibility-data approver status',
      reason:
        'Vehicle fitment matrix remains unapproved demonstration data until a supplier approver is designated.',
    });
  } else {
    configuredFields.push('compatibilityDataApprover');
  }

  const requiredFieldCount = 10;
  const isComplete = missingFields.length === 0;
  const allApprovalFlagsMet =
    routingConfigured && policiesApproved && pricingApproved && compatibilityApproved;
  const isPilotReady =
    isComplete && allApprovalFlagsMet && config.configurationStatus === 'pilot-ready';
  const effectiveStatus: SupplierConfigurationStatus = isPilotReady ? 'pilot-ready' : 'demo';

  const configurationModeDisplay = isPilotReady
    ? 'Pilot-ready (all required fields and supplier approvals complete)'
    : config.configurationStatus === 'pilot-ready'
      ? 'Demo mode — not pilot-ready (required supplier-approved fields missing)'
      : 'Demo mode — not pilot-ready (supplier configuration incomplete)';

  return {
    storefrontId: config.storefrontId,
    storefrontCode: config.storefrontCode,
    declaredStatus: config.configurationStatus,
    effectiveStatus,
    isPilotReady,
    isComplete,
    requiredFieldCount,
    configuredFieldCount: configuredFields.length,
    configuredFields,
    missingFields,
    approvalFlags: {
      rfqRoutingConfigured: routingConfigured,
      policiesSupplierApproved: policiesApproved,
      pricingSupplierApproved: pricingApproved,
      compatibilitySupplierApproved: compatibilityApproved,
    },
    resolvedDisplay: {
      supplierName: config.supplierDisplayName.trim() || 'Supplier name pending configuration',
      legalNameDisplay: legalReady
        ? config.supplierLegalName.trim()
        : 'Pending supplier legal entity configuration',
      contactEmailDisplay: emailReady
        ? config.supplierContactEmail.trim()
        : 'Supplier contact email pending configuration',
      phoneDisplay: phoneReady
        ? config.supplierPhone.trim()
        : 'Supplier phone pending configuration',
      addressOrHubDisplay: addressReady
        ? config.supplierAddressOrHub.trim()
        : 'Supplier address / hub pending configuration',
      rfqRoutingDisplay: sanitizeRoutingLabelForDisplay(
        config.rfqRecipientRoutingLabel,
        config.rfqRecipientRoutingStatus,
        config.rfqRecipientRoutingConfigured
      ),
      policyStatusLabel: policiesApproved
        ? 'Supplier-configured commercial policies'
        : 'Demo policy placeholders — supplier configuration required',
      supportEscalationDisplay: supportReady
        ? config.supportEscalationText.trim()
        : 'Pending supplier support & technical escalation configuration',
      pricingPostureDisplay: pricingApproved
        ? config.pricingPostureNote.trim()
        : 'Sample demonstration CAD tiers — formal supplier pricing approval pending',
      compatibilityApproverDisplay: compatibilityApproved
        ? `Supplier-approved (${config.compatibilityApproverName.trim()})`
        : 'Demo sample fitment only — compatibility-data approver pending',
      configurationModeDisplay,
    },
  };
}

export type SupplierConfigurationIntakeInput = Partial<
  Omit<SupplierConfiguration, 'storefrontId' | 'storefrontCode'>
>;

export interface RejectedSupplierIntakeField {
  key: SupplierConfigFieldKey | 'configurationStatus';
  reason: string;
}

export interface SupplierIntakeApplicationResult {
  config: SupplierConfiguration;
  readiness: SupplierReadinessReport;
  rejectedFields: RejectedSupplierIntakeField[];
}

export function applySupplierConfigurationIntake(
  baseConfig: SupplierConfiguration,
  intake: SupplierConfigurationIntakeInput
): SupplierIntakeApplicationResult {
  const rejectedFields: RejectedSupplierIntakeField[] = [];
  const next: SupplierConfiguration = {
    ...baseConfig,
    policies: [...baseConfig.policies],
  };

  if (typeof intake.supplierLegalName === 'string') {
    const val = intake.supplierLegalName.trim();
    if (val && isPlaceholderValue(val)) {
      rejectedFields.push({
        key: 'supplierLegalName',
        reason: 'Legal entity name cannot contain placeholder or demo text.',
      });
    } else {
      next.supplierLegalName = val;
    }
  }

  if (typeof intake.supplierDisplayName === 'string') {
    const val = intake.supplierDisplayName.trim();
    if (!val || isPlaceholderValue(val)) {
      rejectedFields.push({
        key: 'supplierDisplayName',
        reason: 'Display name must be a real non-placeholder storefront name.',
      });
    } else {
      next.supplierDisplayName = val;
    }
  }

  if (typeof intake.supplierContactEmail === 'string') {
    const val = intake.supplierContactEmail.trim();
    if (val && !isValidNonPlaceholderEmail(val)) {
      rejectedFields.push({
        key: 'supplierContactEmail',
        reason: 'Public contact email must be a valid non-placeholder email address.',
      });
    } else {
      next.supplierContactEmail = val;
    }
  }

  if (typeof intake.supplierPhone === 'string') {
    const val = intake.supplierPhone.trim();
    if (val && !isValidNonPlaceholderPhone(val)) {
      rejectedFields.push({
        key: 'supplierPhone',
        reason: 'Support phone must be a real non-placeholder telephone number.',
      });
    } else {
      next.supplierPhone = val;
    }
  }

  if (typeof intake.supplierAddressOrHub === 'string') {
    const val = intake.supplierAddressOrHub.trim();
    if (val && isPlaceholderValue(val)) {
      rejectedFields.push({
        key: 'supplierAddressOrHub',
        reason: 'Address or hub cannot contain placeholder or demo text.',
      });
    } else {
      next.supplierAddressOrHub = val;
    }
  }

  if (intake.rfqRecipientRoutingStatus !== undefined) {
    next.rfqRecipientRoutingStatus = intake.rfqRecipientRoutingStatus;
  }
  if (intake.rfqRecipientRoutingConfigured !== undefined) {
    next.rfqRecipientRoutingConfigured = Boolean(intake.rfqRecipientRoutingConfigured);
  }
  if (typeof intake.rfqRecipientRoutingLabel === 'string') {
    const val = intake.rfqRecipientRoutingLabel.trim();
    const hasEmail = val.includes('@') || EMAIL_RE.test(val);
    if (hasEmail) {
      rejectedFields.push({
        key: 'rfqRecipientRouting',
        reason:
          'Routing label must not contain an email address; recipient addresses remain server-only.',
      });
      next.rfqRecipientRoutingLabel = '';
      next.rfqRecipientRoutingStatus = 'pending';
      next.rfqRecipientRoutingConfigured = false;
    } else if (val && isPlaceholderValue(val)) {
      rejectedFields.push({
        key: 'rfqRecipientRouting',
        reason: 'Routing label cannot contain placeholder or demo text.',
      });
    } else {
      next.rfqRecipientRoutingLabel = val;
    }
  }

  if (intake.policyConfigurationStatus !== undefined) {
    next.policyConfigurationStatus = intake.policyConfigurationStatus;
  }
  if (Array.isArray(intake.policies) && intake.policies.length > 0) {
    next.policies = intake.policies;
  }

  if (typeof intake.supportEscalationText === 'string') {
    const val = intake.supportEscalationText.trim();
    if (val && isPlaceholderValue(val)) {
      rejectedFields.push({
        key: 'supportEscalationText',
        reason: 'Support/escalation text cannot contain placeholder or demo text.',
      });
    } else {
      next.supportEscalationText = val;
    }
  }

  if (intake.pricingPostureStatus !== undefined) {
    next.pricingPostureStatus = intake.pricingPostureStatus;
  }
  if (typeof intake.pricingPostureNote === 'string') {
    const val = intake.pricingPostureNote.trim();
    if (val && isPlaceholderValue(val)) {
      rejectedFields.push({
        key: 'pricingPosture',
        reason: 'Pricing posture note cannot contain placeholder or demo text.',
      });
    } else {
      next.pricingPostureNote = val;
    }
  }

  if (intake.compatibilityDataStatus !== undefined) {
    next.compatibilityDataStatus = intake.compatibilityDataStatus;
  }
  if (typeof intake.compatibilityApproverName === 'string') {
    const val = intake.compatibilityApproverName.trim();
    if (val && isPlaceholderValue(val)) {
      rejectedFields.push({
        key: 'compatibilityDataApprover',
        reason: 'Compatibility-data approver cannot contain placeholder or demo text.',
      });
    } else {
      next.compatibilityApproverName = val;
    }
  }

  if (intake.configurationStatus !== undefined) {
    next.configurationStatus = intake.configurationStatus;
  }

  const readiness = checkSupplierConfigurationCompleteness(next);
  if (intake.configurationStatus === 'pilot-ready' && !readiness.isPilotReady) {
    rejectedFields.push({
      key: 'configurationStatus',
      reason: `Cannot enter pilot-ready mode while ${readiness.missingFields.length} required supplier-approved field(s) remain incomplete.`,
    });
  }

  return { config: next, readiness, rejectedFields };
}

function buildDemoStorefrontPolicies(brandName: string, scopeSummary: string): PolicyItem[] {
  return [
    {
      id: 'shipping',
      title: 'Shipping Policy',
      demoTag: 'Demo placeholder — supplier config required',
      summary: `Demo placeholder policy text: Commercial dispatch and multi-site freight scheduling for ${brandName} fleet orders.`,
      fullText: [
        `Demo placeholder policy text — Shipping Policy for ${brandName} (supplier configuration required before pilot use).`,
        `${scopeSummary} Dispatch timing and pallet consolidation are confirmed on the formal fleet quote.`,
        'Orders requiring vehicle or site engineering sign-off are scheduled for dispatch once technical specifications are confirmed.',
      ],
    },
    {
      id: 'returns-rma',
      title: 'Returns & RMA Policy',
      demoTag: 'Demo placeholder — supplier config required',
      summary: `Demo placeholder policy text: Unopened commercial hardware return intake and structured RMA review for ${brandName}.`,
      fullText: [
        `Demo placeholder policy text — Returns & RMA Policy for ${brandName} (supplier configuration required before pilot use).`,
        'Return eligibility windows, restocking rules, and sealed-harness inspection terms must be replaced with supplier-approved RMA policy text.',
        'Field-installed assemblies and custom-terminated harnesses generally require bench inspection prior to credit or replacement.',
      ],
    },
    {
      id: 'warranty',
      title: 'Warranty Policy',
      demoTag: 'Demo placeholder — supplier config required',
      summary: `Demo placeholder policy text: Hardware coverage terms when installed per published electrical and mounting specs.`,
      fullText: [
        `Demo placeholder policy text — Hardware Warranty Policy for ${brandName} (supplier configuration required before pilot use).`,
        'No active manufacturer warranty is offered by this demonstration storefront.',
        'In a configured supplier rollout, approved warranty terms depend on adhering to published voltage, enclosure, and installation requirements.',
      ],
    },
    {
      id: 'privacy',
      title: 'Privacy Policy',
      demoTag: 'Demo placeholder — supplier config required',
      summary: `Demo placeholder policy text: Procurement contact, site, and vehicle data retained strictly for RFQ intake, with retention schedule awaiting supplier approval.`,
      fullText: [
        `Demo placeholder policy text — Privacy Policy for ${brandName} (supplier configuration required before pilot use).`,
        'Contact details, deployment parameters, and vehicle groups submitted through this portal are recorded for demonstration intake and quotation review.',
        'No consumer payment details are collected on this B2B quote platform.',
        'Data retention placeholder (supplier configuration required): Submitted demonstration intake entries are not governed by a live commercial retention schedule. Supplier-approved retention durations, deletion contacts, and formal legal privacy disclosures must be published before pilot launch.',
      ],
    },
    {
      id: 'terms',
      title: 'Terms & Conditions',
      demoTag: 'Demo placeholder — supplier config required',
      summary: `Demo placeholder policy text: Demonstration CAD pricing tiers, 50+ formal fleet quote terms, and engineering verification.`,
      fullText: [
        `Demo placeholder policy text — Commercial Terms & Conditions for ${brandName} (supplier configuration required before pilot use).`,
        'All published demonstration prices are stated in Canadian Dollars (CAD). Volume allocations of 50+ units are subject to formal fleet quote.',
        'Catalogue specifications and pricing in this showroom represent sample demonstration data and do not constitute a binding commercial offer or certification.',
      ],
    },
  ];
}

export const SUPPLIER_CONFIGS: Record<SupplierStorefrontId, SupplierConfiguration> = {
  astrateq: {
    storefrontId: 'astrateq',
    storefrontCode: 'AST',
    supplierLegalName: '',
    supplierDisplayName: 'Astrateq Gadgets',
    supplierContactEmail: '',
    supplierPhone: '',
    supplierAddressOrHub: '',
    rfqRecipientRoutingStatus: 'pending',
    rfqRecipientRoutingConfigured: false,
    rfqRecipientRoutingLabel: '',
    policyConfigurationStatus: 'demo-placeholder',
    policies: clientConfig.policies,
    supportEscalationText: '',
    pricingPostureStatus: 'demo-sample',
    pricingPostureNote: '',
    compatibilityDataStatus: 'demo-unverified',
    compatibilityApproverName: '',
    configurationStatus: 'demo',
  },
  northlink: {
    storefrontId: 'northlink',
    storefrontCode: 'NLT',
    supplierLegalName: '',
    supplierDisplayName: 'NorthLink Telematics',
    supplierContactEmail: '',
    supplierPhone: '',
    supplierAddressOrHub: '',
    rfqRecipientRoutingStatus: 'pending',
    rfqRecipientRoutingConfigured: false,
    rfqRecipientRoutingLabel: '',
    policyConfigurationStatus: 'demo-placeholder',
    policies: buildDemoStorefrontPolicies(
      'NorthLink Telematics',
      'Telematics kits and pre-terminated Y-splitters ship consolidated by terminal location.'
    ),
    supportEscalationText: '',
    pricingPostureStatus: 'demo-sample',
    pricingPostureNote: '',
    compatibilityDataStatus: 'demo-unverified',
    compatibilityApproverName: '',
    configurationStatus: 'demo',
  },
  voltdepot: {
    storefrontId: 'voltdepot',
    storefrontCode: 'VDS',
    supplierLegalName: '',
    supplierDisplayName: 'VoltDepot Systems',
    supplierContactEmail: '',
    supplierPhone: '',
    supplierAddressOrHub: '',
    rfqRecipientRoutingStatus: 'pending',
    rfqRecipientRoutingConfigured: false,
    rfqRecipientRoutingLabel: '',
    policyConfigurationStatus: 'demo-placeholder',
    policies: buildDemoStorefrontPolicies(
      'VoltDepot Systems',
      'Pedestals, DC fast cabinets, and load panels ship via LTL liftgate freight coordinated with site readiness.'
    ),
    supportEscalationText: '',
    pricingPostureStatus: 'demo-sample',
    pricingPostureNote: '',
    compatibilityDataStatus: 'demo-unverified',
    compatibilityApproverName: '',
    configurationStatus: 'demo',
  },
  truenorth: {
    storefrontId: 'truenorth',
    storefrontCode: 'TNU',
    supplierLegalName: '',
    supplierDisplayName: 'TrueNorth Upfitting',
    supplierContactEmail: '',
    supplierPhone: '',
    supplierAddressOrHub: '',
    rfqRecipientRoutingStatus: 'pending',
    rfqRecipientRoutingConfigured: false,
    rfqRecipientRoutingLabel: '',
    policyConfigurationStatus: 'demo-placeholder',
    policies: buildDemoStorefrontPolicies(
      'TrueNorth Upfitting',
      'Upfitting kits are staged at regional Canadian bays or palletized for fleet shop delivery.'
    ),
    supportEscalationText: '',
    pricingPostureStatus: 'demo-sample',
    pricingPostureNote: '',
    compatibilityDataStatus: 'demo-unverified',
    compatibilityApproverName: '',
    configurationStatus: 'demo',
  },
};

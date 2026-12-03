import { clientConfig, type PolicyItem } from './clientConfig';

export type SupplierStorefrontId = 'astrateq' | 'northlink' | 'voltdepot' | 'truenorth';
export type SupplierStorefrontCode = 'AST' | 'NLT' | 'VDS' | 'TNU';
export type SupplierConfigurationStatus = 'demo' | 'pilot-ready';

export type SupplierConfigFieldKey =
  | 'supplierLegalName'
  | 'supplierDisplayName'
  | 'rfqRecipientRoutingLabel'
  | 'supplierContactEmail'
  | 'supplierPhone'
  | 'supplierAddressOrHub'
  | 'policyText'
  | 'supportEscalationText';

export interface SupplierConfiguration {
  storefrontId: SupplierStorefrontId;
  storefrontCode: SupplierStorefrontCode;
  /** Authorized legal entity name (blank until real supplier is onboarded). */
  supplierLegalName: string;
  /** Storefront display name shown in UI chrome. */
  supplierDisplayName: string;
  /** Non-secret server-side RFQ routing label (never store a real recipient email here). */
  rfqRecipientRoutingLabel: string;
  /** Explicit server-side routing confirmation flag (actual email stays in server env var). */
  rfqRecipientRoutingConfigured: boolean;
  /** Server-only environment variable name used by /api/rfq. */
  rfqRecipientEnvVar: string;
  /** Public supplier buyer-support contact email (blank when pending configuration). */
  supplierContactEmail: string;
  /** Public supplier telephone number (blank when pending configuration). */
  supplierPhone: string;
  /** Supplier physical address or regional distribution hub (blank when pending configuration). */
  supplierAddressOrHub: string;
  /** Whether published policies are demo placeholders or supplier-approved text. */
  policyConfigurationStatus: 'demo-placeholder' | 'supplier-approved';
  /** Active storefront policy documents. */
  policies: PolicyItem[];
  /** Buyer technical support & RMA escalation guidance (blank when pending configuration). */
  supportEscalationText: string;
  /** Declared target mode; effective readiness is downgraded to 'demo' if any field is incomplete. */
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
  rfqRecipientEnvVar: string;
  resolvedDisplay: {
    supplierName: string;
    legalNameDisplay: string;
    rfqRoutingDisplay: string;
    contactEmailDisplay: string;
    phoneDisplay: string;
    addressOrHubDisplay: string;
    policyStatusLabel: string;
    supportEscalationDisplay: string;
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
  envVar: string,
  isConfigured: boolean
): string {
  const trimmed = label.trim();
  if (!isConfigured || isPlaceholderValue(trimmed) || EMAIL_RE.test(trimmed) || trimmed.includes('@')) {
    return `Demo placeholder — server-side RFQ recipient pending (${envVar}; recipient address never exposed to browser)`;
  }
  return trimmed;
}

function arePoliciesSupplierApproved(config: SupplierConfiguration): boolean {
  if (config.policyConfigurationStatus !== 'supplier-approved') {
    return false;
  }
  if (!Array.isArray(config.policies) || config.policies.length === 0) {
    return false;
  }
  return config.policies.every((pol) => {
    if (!pol.title.trim() || !pol.summary.trim() || !Array.isArray(pol.fullText) || pol.fullText.length === 0) {
      return false;
    }
    if (isPlaceholderValue(pol.demoTag) || isPlaceholderValue(pol.summary)) {
      return false;
    }
    return pol.fullText.every((paragraph) => paragraph.trim().length > 0 && !isPlaceholderValue(paragraph));
  });
}

export function checkSupplierConfigurationCompleteness(
  config: SupplierConfiguration
): SupplierReadinessReport {
  const missingFields: MissingSupplierField[] = [];
  const configuredFields: SupplierConfigFieldKey[] = [];

  if (isPlaceholderValue(config.supplierLegalName)) {
    missingFields.push({
      key: 'supplierLegalName',
      label: 'Supplier legal name',
      reason: 'Authorized supplier legal entity name is not configured.',
    });
  } else {
    configuredFields.push('supplierLegalName');
  }

  if (isPlaceholderValue(config.supplierDisplayName)) {
    missingFields.push({
      key: 'supplierDisplayName',
      label: 'Supplier display name',
      reason: 'Storefront display name is not configured.',
    });
  } else {
    configuredFields.push('supplierDisplayName');
  }

  const routingContainsEmail =
    config.rfqRecipientRoutingLabel.includes('@') ||
    EMAIL_RE.test(config.rfqRecipientRoutingLabel.trim());
  if (
    !config.rfqRecipientRoutingConfigured ||
    isPlaceholderValue(config.rfqRecipientRoutingLabel) ||
    routingContainsEmail
  ) {
    missingFields.push({
      key: 'rfqRecipientRoutingLabel',
      label: 'RFQ recipient routing label',
      reason: routingContainsEmail
        ? `Routing label must not expose an email address in browser code; configure ${config.rfqRecipientEnvVar} server-side and set a safe routing label.`
        : `Server-side RFQ recipient routing via ${config.rfqRecipientEnvVar} is not confirmed.`,
    });
  } else {
    configuredFields.push('rfqRecipientRoutingLabel');
  }

  if (!isValidNonPlaceholderEmail(config.supplierContactEmail)) {
    missingFields.push({
      key: 'supplierContactEmail',
      label: 'Supplier contact email',
      reason: 'Public supplier support email is missing or uses a demo/example placeholder.',
    });
  } else {
    configuredFields.push('supplierContactEmail');
  }

  if (!isValidNonPlaceholderPhone(config.supplierPhone)) {
    missingFields.push({
      key: 'supplierPhone',
      label: 'Supplier phone',
      reason: 'Supplier phone number is missing or uses a demo/555 placeholder.',
    });
  } else {
    configuredFields.push('supplierPhone');
  }

  if (isPlaceholderValue(config.supplierAddressOrHub)) {
    missingFields.push({
      key: 'supplierAddressOrHub',
      label: 'Supplier address / distribution hub',
      reason: 'Supplier physical address or distribution hub is not configured.',
    });
  } else {
    configuredFields.push('supplierAddressOrHub');
  }

  const policiesApproved = arePoliciesSupplierApproved(config);
  if (!policiesApproved) {
    missingFields.push({
      key: 'policyText',
      label: 'Policy text',
      reason: 'Policies currently use demo placeholder text instead of supplier-approved terms.',
    });
  } else {
    configuredFields.push('policyText');
  }

  if (isPlaceholderValue(config.supportEscalationText)) {
    missingFields.push({
      key: 'supportEscalationText',
      label: 'Support / escalation text',
      reason: 'Supplier technical support and escalation instructions are not configured.',
    });
  } else {
    configuredFields.push('supportEscalationText');
  }

  const requiredFieldCount = 8;
  const isComplete = missingFields.length === 0;
  const isPilotReady = isComplete && config.configurationStatus === 'pilot-ready';
  const effectiveStatus: SupplierConfigurationStatus = isPilotReady ? 'pilot-ready' : 'demo';

  const legalReady = !isPlaceholderValue(config.supplierLegalName);
  const emailReady = isValidNonPlaceholderEmail(config.supplierContactEmail);
  const phoneReady = isValidNonPlaceholderPhone(config.supplierPhone);
  const addressReady = !isPlaceholderValue(config.supplierAddressOrHub);
  const supportReady = !isPlaceholderValue(config.supportEscalationText);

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
    rfqRecipientEnvVar: config.rfqRecipientEnvVar,
    resolvedDisplay: {
      supplierName: config.supplierDisplayName.trim() || 'Supplier name pending configuration',
      legalNameDisplay: legalReady
        ? config.supplierLegalName.trim()
        : 'Demo mode — supplier legal entity name pending configuration',
      rfqRoutingDisplay: sanitizeRoutingLabelForDisplay(
        config.rfqRecipientRoutingLabel,
        config.rfqRecipientEnvVar,
        config.rfqRecipientRoutingConfigured
      ),
      contactEmailDisplay: emailReady
        ? config.supplierContactEmail.trim()
        : 'Demo placeholder — supplier contact email pending configuration (RFQs route server-side)',
      phoneDisplay: phoneReady
        ? config.supplierPhone.trim()
        : 'Demo placeholder — supplier phone pending configuration',
      addressOrHubDisplay: addressReady
        ? config.supplierAddressOrHub.trim()
        : 'Demo placeholder — supplier address & distribution hub pending configuration',
      policyStatusLabel: policiesApproved
        ? 'Supplier-configured commercial policies'
        : 'Demo policy placeholders — supplier configuration required',
      supportEscalationDisplay: supportReady
        ? config.supportEscalationText.trim()
        : 'Demo placeholder — supplier support & technical escalation text pending configuration',
    },
  };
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
      summary: `Demo placeholder policy text: Procurement contact, site, and vehicle data retained strictly for RFQ intake and engineering review.`,
      fullText: [
        `Demo placeholder policy text — Privacy Policy for ${brandName} (supplier configuration required before pilot use).`,
        'Contact details, deployment parameters, and vehicle groups submitted via the Quote Engine are sent to the RFQ backend strictly for quotation review.',
        'No consumer payment details are collected on this B2B quote platform.',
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
    rfqRecipientRoutingLabel: '',
    rfqRecipientRoutingConfigured: false,
    rfqRecipientEnvVar: 'RFQ_RECIPIENT_ASTRATEQ',
    supplierContactEmail: '',
    supplierPhone: '',
    supplierAddressOrHub: '',
    policyConfigurationStatus: 'demo-placeholder',
    policies: clientConfig.policies,
    supportEscalationText: '',
    configurationStatus: 'demo',
  },
  northlink: {
    storefrontId: 'northlink',
    storefrontCode: 'NLT',
    supplierLegalName: '',
    supplierDisplayName: 'NorthLink Telematics',
    rfqRecipientRoutingLabel: '',
    rfqRecipientRoutingConfigured: false,
    rfqRecipientEnvVar: 'RFQ_RECIPIENT_NORTHLINK',
    supplierContactEmail: '',
    supplierPhone: '',
    supplierAddressOrHub: '',
    policyConfigurationStatus: 'demo-placeholder',
    policies: buildDemoStorefrontPolicies(
      'NorthLink Telematics',
      'Telematics kits and pre-terminated Y-splitters ship consolidated by terminal location.'
    ),
    supportEscalationText: '',
    configurationStatus: 'demo',
  },
  voltdepot: {
    storefrontId: 'voltdepot',
    storefrontCode: 'VDS',
    supplierLegalName: '',
    supplierDisplayName: 'VoltDepot Systems',
    rfqRecipientRoutingLabel: '',
    rfqRecipientRoutingConfigured: false,
    rfqRecipientEnvVar: 'RFQ_RECIPIENT_VOLTDEPOT',
    supplierContactEmail: '',
    supplierPhone: '',
    supplierAddressOrHub: '',
    policyConfigurationStatus: 'demo-placeholder',
    policies: buildDemoStorefrontPolicies(
      'VoltDepot Systems',
      'Pedestals, DC fast cabinets, and load panels ship via LTL liftgate freight coordinated with site readiness.'
    ),
    supportEscalationText: '',
    configurationStatus: 'demo',
  },
  truenorth: {
    storefrontId: 'truenorth',
    storefrontCode: 'TNU',
    supplierLegalName: '',
    supplierDisplayName: 'TrueNorth Upfitting',
    rfqRecipientRoutingLabel: '',
    rfqRecipientRoutingConfigured: false,
    rfqRecipientEnvVar: 'RFQ_RECIPIENT_TRUENORTH',
    supplierContactEmail: '',
    supplierPhone: '',
    supplierAddressOrHub: '',
    policyConfigurationStatus: 'demo-placeholder',
    policies: buildDemoStorefrontPolicies(
      'TrueNorth Upfitting',
      'Upfitting kits are staged at regional Canadian bays or palletized for fleet shop delivery.'
    ),
    supportEscalationText: '',
    configurationStatus: 'demo',
  },
};

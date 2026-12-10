import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Plus,
  Minus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  HelpCircle,
  ArrowLeft,
  ArrowRight,
  Car,
  ShieldCheck,
  FileCheck2,
  Check,
  XCircle,
} from 'lucide-react';
import {
  formatCad,
  getTier1Price,
  getTierForQuantity,
  type PolicyItem,
} from '../data/clientConfig';
import {
  evaluateStorefrontVehicleFitment,
  getProductBySkuForStorefront,
  type StorefrontConfig,
  type StorefrontId,
  type StorefrontTheme,
} from '../data/storefronts';
import { checkSupplierConfigurationCompleteness } from '../data/supplierConfig';
import {
  isValidPowerSourceValue,
  parsePositiveWholeNumber,
  validateContactFields,
  validateManualVehicleInput,
  validateSingleContactField,
  validateStep1State,
  type ContactField,
  type ContactFieldErrors,
  type ManualVehicleErrors,
  type ManualVehicleField,
  type Step1FocusTarget,
} from '../utils/rfqValidation';
import { useDialogAccessibility } from '../utils/useDialogAccessibility';
import type {
  ContactDetails,
  DeploymentAnswers,
  FitmentStatus,
  PersistedQuoteState,
  PowerSourceOption,
  RfqDeliveryProof,
  SubmittedRfqRecord,
  VehicleGroup,
  VehicleSelection,
} from '../types/quote';

type DrawerFocusTarget =
  | Step1FocusTarget
  | { type: 'contact'; field: ContactField };

function getFitmentBadgeStyles(status: FitmentStatus, theme: StorefrontTheme) {
  if (status === 'verified') {
    return {
      bg: theme.badgeVerifiedBg,
      border: theme.badgeVerifiedBorder,
      text: theme.badgeVerifiedText,
    };
  }
  if (status === 'not-compatible') {
    return {
      bg: 'rgba(239, 68, 68, 0.14)',
      border: 'rgba(248, 113, 113, 0.45)',
      text: theme.isLight ? '#B91C1C' : '#F87171',
    };
  }
  return {
    bg: theme.badgeWarnBg,
    border: theme.badgeWarnBorder,
    text: theme.badgeWarnText,
  };
}

function formatSubmittedSummary(
  storefront: StorefrontConfig,
  payload: Record<string, unknown>
): string {
  const lines = Array.isArray(payload.hardwareLines) ? payload.hardwareLines : [];
  const totalUnits = lines.reduce((sum, item) => {
    const qty =
      typeof item === 'object' &&
      item !== null &&
      'quantity' in item &&
      typeof (item as { quantity: unknown }).quantity === 'number'
        ? (item as { quantity: number }).quantity
        : 0;
    return sum + qty;
  }, 0);

  const groups = Array.isArray(payload.vehicleGroups) ? payload.vehicleGroups : [];
  const totalVehicles = groups.reduce((sum, grp) => {
    const count =
      typeof grp === 'object' &&
      grp !== null &&
      'vehicleCount' in grp &&
      typeof (grp as { vehicleCount: unknown }).vehicleCount === 'number'
        ? (grp as { vehicleCount: number }).vehicleCount
        : 0;
    return sum + count;
  }, 0);

  const deploymentObj =
    typeof payload.deployment === 'object' && payload.deployment !== null
      ? (payload.deployment as Partial<DeploymentAnswers>)
      : undefined;

  const parts = [
    `${lines.length} ${lines.length === 1 ? 'line item' : 'line items'}`,
    `${totalUnits} ${totalUnits === 1 ? 'unit' : 'units'}`,
  ];

  if (groups.length > 0) {
    parts.push(
      `${groups.length} vehicle ${groups.length === 1 ? 'group' : 'groups'} (${totalVehicles} ${
        totalVehicles === 1 ? 'vehicle' : 'vehicles'
      })`
    );
  } else if (storefront.id === 'voltdepot' && storefront.chargingOptions) {
    const bays = deploymentObj?.chargingBays || storefront.chargingOptions.chargingBays[0];
    const service =
      deploymentObj?.electricalService || storefront.chargingOptions.electricalServices[0];
    parts.push(`Depot: ${bays} · ${service}`);
  } else if (storefront.id === 'truenorth') {
    const hub = deploymentObj?.upfitLocation || storefront.upfitLocations?.[0];
    if (hub) {
      parts.push(`Hub: ${hub}`);
    } else {
      parts.push('0 vehicle groups');
    }
  } else {
    parts.push('0 vehicle groups');
  }

  return parts.join(' · ');
}

const LineItemQuantityInput: React.FC<{
  sku: string;
  quantity: number;
  draftValue?: string;
  error?: string;
  inputRef?: (el: HTMLInputElement | null) => void;
  onDraftChange: (rawValue: string) => void;
  onDraftBlur: () => void;
  style: React.CSSProperties;
}> = ({
  sku,
  quantity,
  draftValue,
  error,
  inputRef,
  onDraftChange,
  onDraftBlur,
  style,
}) => {
  const displayedValue = draftValue !== undefined ? draftValue : String(quantity);

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="numeric"
      aria-label={`Quantity for ${sku}`}
      aria-invalid={Boolean(error)}
      aria-describedby={error ? `line-qty-error-${sku}` : undefined}
      data-testid={`qty-input-${sku}`}
      value={displayedValue}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
        } else if (e.key === 'Enter') {
          e.currentTarget.blur();
        }
      }}
      onChange={(e) => onDraftChange(e.target.value)}
      onBlur={onDraftBlur}
      style={style}
      className="w-16 h-10 bg-transparent text-center text-sm font-mono-tech border-x"
    />
  );
};

interface QuoteDrawerProps {
  storefront: StorefrontConfig;
  isOpen: boolean;
  onClose: () => void;
  quoteState: PersistedQuoteState;
  onUpdateQuantity: (sku: string, nextQty: number) => void;
  onRemoveLineItem: (sku: string) => void;
  onAddProduct: (sku: string) => void;
  onToggleInstallation: () => void;
  onAddVehicleGroup: (
    vehicle: VehicleSelection,
    addedFrom: 'finder' | 'manual',
    quantity?: number
  ) => void;
  onUpdateVehicleGroup: (id: string, patch: Partial<VehicleGroup>) => void;
  onRemoveVehicleGroup: (id: string) => void;
  onUpdateDeployment: (patch: Partial<DeploymentAnswers>) => void;
  onUpdateContact: (patch: Partial<ContactDetails>) => void;
  onSetStep: (step: 1 | 2 | 3) => void;
  onSetSubmittedRecord: (record: SubmittedRfqRecord | null) => void;
  onResetQuote: () => void;
  onOpenPolicy: (policy: PolicyItem) => void;
  lineQtyDrafts?: Record<string, string>;
  onLineQtyDraftsChange?: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  lineQtyErrors?: Record<string, string>;
  onLineQtyErrorsChange?: React.Dispatch<React.SetStateAction<Record<string, string>>>;
}

export const QuoteDrawer: React.FC<QuoteDrawerProps> = ({
  storefront,
  isOpen,
  onClose,
  quoteState,
  onUpdateQuantity,
  onRemoveLineItem,
  onAddProduct,
  onToggleInstallation,
  onAddVehicleGroup,
  onUpdateVehicleGroup,
  onRemoveVehicleGroup,
  onUpdateDeployment,
  onUpdateContact,
  onSetStep,
  onSetSubmittedRecord,
  onResetQuote,
  onOpenPolicy,
  lineQtyDrafts: controlledLineQtyDrafts,
  onLineQtyDraftsChange,
  lineQtyErrors: controlledLineQtyErrors,
  onLineQtyErrorsChange,
}) => {
  const drawerSupplierReadiness = checkSupplierConfigurationCompleteness(
    storefront.supplierConfig
  );
  const upfitHubConfigPending = drawerSupplierReadiness.missingFields.some(
    (f) => f.key === 'supplierAddressOrHub'
  );
  const [showManualVehicleForm, setShowManualVehicleForm] = useState(false);
  const [manualYear, setManualYear] = useState('');
  const [manualMake, setManualMake] = useState('');
  const [manualModel, setManualModel] = useState('');
  const [manualClass, setManualClass] = useState('');
  const [manualQtyDraft, setManualQtyDraft] = useState('1');
  const [manualFieldErrors, setManualFieldErrors] = useState<ManualVehicleErrors>({});

  const [localLineQtyDrafts, setLocalLineQtyDrafts] = useState<Record<string, string>>({});
  const [localLineQtyErrors, setLocalLineQtyErrors] = useState<Record<string, string>>({});
  const lineQtyDrafts = controlledLineQtyDrafts ?? localLineQtyDrafts;
  const lineQtyErrors = controlledLineQtyErrors ?? localLineQtyErrors;
  const setLineQtyDrafts: React.Dispatch<React.SetStateAction<Record<string, string>>> = (
    updater
  ) => {
    if (onLineQtyDraftsChange) {
      onLineQtyDraftsChange(updater);
    } else {
      setLocalLineQtyDrafts(updater);
    }
  };
  const setLineQtyErrors: React.Dispatch<React.SetStateAction<Record<string, string>>> = (
    updater
  ) => {
    if (onLineQtyErrorsChange) {
      onLineQtyErrorsChange(updater);
    } else {
      setLocalLineQtyErrors(updater);
    }
  };
  const [groupCountDrafts, setGroupCountDrafts] = useState<Record<string, string>>({});
  const [groupCountErrors, setGroupCountErrors] = useState<Record<string, string>>({});
  const [groupPowerErrors, setGroupPowerErrors] = useState<Record<string, string>>({});
  const [groupCompletenessErrors, setGroupCompletenessErrors] = useState<Record<string, string>>({});

  const [step1Error, setStep1Error] = useState<string | null>(null);
  const [step2FieldErrors, setStep2FieldErrors] = useState<ContactFieldErrors>({});
  const [step2Error, setStep2Error] = useState<string | null>(null);
  const [honeypotValue, setHoneypotValue] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitErrorProof, setSubmitErrorProof] = useState<RfqDeliveryProof | null>(null);
  const [pendingFocus, setPendingFocus] = useState<{
    target: DrawerFocusTarget;
    nonce: number;
  } | null>(null);

  const drawerDialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const drawerHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const drawerBodyRef = useRef<HTMLDivElement | null>(null);
  const prevOpenRef = useRef(isOpen);
  const prevViewKeyRef = useRef(
    quoteState.submittedRecord ? 'submitted' : `step-${quoteState.currentStep}`
  );
  const lineQtyRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const manualYearRef = useRef<HTMLSelectElement | null>(null);
  const manualMakeRef = useRef<HTMLSelectElement | null>(null);
  const manualModelRef = useRef<HTMLSelectElement | null>(null);
  const manualClassRef = useRef<HTMLSelectElement | null>(null);
  const manualQtyRef = useRef<HTMLInputElement | null>(null);
  const addManualVehicleBtnRef = useRef<HTMLButtonElement | null>(null);
  const groupCountRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const groupPowerRefs = useRef<Record<string, HTMLSelectElement | null>>({});
  const contactNameRef = useRef<HTMLInputElement | null>(null);
  const contactCompanyRef = useRef<HTMLInputElement | null>(null);
  const contactEmailRef = useRef<HTMLInputElement | null>(null);
  const contactPhoneRef = useRef<HTMLInputElement | null>(null);

  const requestFocus = (target: DrawerFocusTarget) => {
    setPendingFocus((prev) => ({ target, nonce: (prev?.nonce ?? 0) + 1 }));
  };

  useDialogAccessibility({
    isOpen,
    dialogRef: drawerDialogRef,
    initialFocusRef: closeBtnRef,
    onClose,
  });

  useEffect(() => {
    setSubmitError(null);
    setSubmitErrorProof(null);
  }, [storefront.id, quoteState.idempotencyKey]);

  useEffect(() => {
    setShowManualVehicleForm(false);
    setManualYear('');
    setManualMake('');
    setManualModel('');
    setManualClass('');
    setManualQtyDraft('1');
    setIsSubmitting(false);
    setPendingFocus(null);
    setLocalLineQtyDrafts({});
    setLocalLineQtyErrors({});
    setGroupCountDrafts({});
    setGroupCountErrors({});
    setGroupPowerErrors({});
    setGroupCompletenessErrors({});
    setManualFieldErrors({});
    setStep1Error(null);
    setStep2FieldErrors({});
    setStep2Error(null);
    setHoneypotValue('');
  }, [storefront.id]);

  useEffect(() => {
    if (!isOpen || !pendingFocus) return;
    const { target } = pendingFocus;
    let element: HTMLElement | null = null;

    if (target.type === 'line-qty') {
      element = lineQtyRefs.current[target.sku] ?? null;
    } else if (target.type === 'manual') {
      const manualMap: Record<ManualVehicleField, HTMLElement | null> = {
        year: manualYearRef.current,
        make: manualMakeRef.current,
        model: manualModelRef.current,
        vehicleClass: manualClassRef.current,
        qty: manualQtyRef.current,
      };
      element = manualMap[target.field] ?? null;
    } else if (target.type === 'group-count') {
      element = groupCountRefs.current[target.groupId] ?? null;
    } else if (target.type === 'group-power') {
      element = groupPowerRefs.current[target.groupId] ?? null;
    } else if (target.type === 'add-manual-vehicle-btn') {
      element = addManualVehicleBtnRef.current;
    } else if (target.type === 'contact') {
      const contactMap: Record<ContactField, HTMLElement | null> = {
        fullName: contactNameRef.current,
        companyName: contactCompanyRef.current,
        workEmail: contactEmailRef.current,
        phone: contactPhoneRef.current,
      };
      element = contactMap[target.field] ?? null;
    }

    if (element) {
      if (typeof element.scrollIntoView === 'function') {
        element.scrollIntoView({ block: 'nearest' });
      }
      element.focus();
      setPendingFocus(null);
    }
  }, [isOpen, pendingFocus, quoteState.currentStep, showManualVehicleForm]);

  useEffect(() => {
    const viewKey = quoteState.submittedRecord
      ? 'submitted'
      : `step-${quoteState.currentStep}`;
    const wasOpen = prevOpenRef.current;
    const prevViewKey = prevViewKeyRef.current;
    prevOpenRef.current = isOpen;
    prevViewKeyRef.current = viewKey;

    if (!isOpen || !wasOpen) return;
    if (prevViewKey !== viewKey) {
      if (drawerBodyRef.current) {
        drawerBodyRef.current.scrollTop = 0;
      }
      if (!pendingFocus) {
        drawerHeadingRef.current?.focus({ preventScroll: true });
      }
    }
  }, [isOpen, quoteState.currentStep, quoteState.submittedRecord, pendingFocus]);

  if (!isOpen) return null;

  const { theme } = storefront;
  const infoColor = theme.isLight ? theme.accentPrimary : theme.accentInfo;

  const {
    lineItems,
    vehicleGroups,
    installationRequested,
    deployment,
    contact,
    currentStep,
    submittedRecord,
  } = quoteState;

  const recommendedAddonProduct = getProductBySkuForStorefront(
    storefront.id,
    storefront.recommendedAddonSku
  );
  const addonInQuote = recommendedAddonProduct
    ? lineItems.some((item) => item.sku === recommendedAddonProduct.sku)
    : false;

  const manualModels = manualMake
    ? storefront.fitmentOptions.modelsByMake[manualMake] ??
      storefront.fitmentOptions.allModelsFallback
    : storefront.fitmentOptions.allModelsFallback;

  const stepLabels = {
    1: 'STEP 01 OF 03',
    2: 'STEP 02 OF 03',
    3: 'STEP 03 OF 03',
  } as const;

  const stepTitles = {
    1: 'Deployment & Hardware',
    2: 'Contact Details',
    3: 'Review & Submit',
  } as const;

  const handleManualVehicleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateManualVehicleInput({
      year: manualYear,
      make: manualMake,
      model: manualModel,
      vehicleClass: manualClass,
      qtyDraft: manualQtyDraft,
    });

    if (check.hasErrors || check.parsedQty === null) {
      setManualFieldErrors(check.errors);
      setStep1Error('Complete all required vehicle group fields before adding.');
      if (check.firstErrorField) {
        requestFocus({ type: 'manual', field: check.firstErrorField });
      }
      return;
    }

    onAddVehicleGroup(
      {
        year: manualYear,
        make: manualMake,
        model: manualModel,
        vehicleClass: manualClass,
      },
      'manual',
      check.parsedQty
    );
    setManualYear('');
    setManualMake('');
    setManualModel('');
    setManualClass('');
    setManualQtyDraft('1');
    setManualFieldErrors({});
    setShowManualVehicleForm(false);
    setStep1Error(null);
  };

  const handleStep1Continue = () => {
    const validation = validateStep1State({
      lineItems,
      lineQtyDrafts,
      vehicleGroups,
      groupCountDrafts,
      installationRequested,
      manualForm: {
        open: showManualVehicleForm,
        year: manualYear,
        make: manualMake,
        model: manualModel,
        vehicleClass: manualClass,
        qtyDraft: manualQtyDraft,
      },
    });

    setLineQtyErrors(validation.lineQtyErrors);
    setGroupCountErrors(validation.groupCountErrors);
    setGroupPowerErrors(validation.groupPowerErrors);
    setGroupCompletenessErrors(validation.groupCompletenessErrors);
    setManualFieldErrors(validation.manualErrors);
    setStep1Error(validation.bannerError);

    if (validation.hasErrors) {
      if (validation.firstFocusTarget) {
        requestFocus(validation.firstFocusTarget);
      }
      return;
    }

    onSetStep(2);
  };

  const handleContactFieldChange = (field: ContactField, value: string) => {
    onUpdateContact({ [field]: value });
    if (step2FieldErrors[field]) {
      const nextErr = validateSingleContactField(field, value);
      setStep2FieldErrors((prev) => {
        const next = { ...prev };
        if (nextErr) {
          next[field] = nextErr;
        } else {
          delete next[field];
        }
        return next;
      });
      setStep2Error(null);
    }
  };

  const handleContactFieldBlur = (field: ContactField, value: string) => {
    if (step2FieldErrors[field] || value.trim().length > 0) {
      const nextErr = validateSingleContactField(field, value);
      setStep2FieldErrors((prev) => {
        const next = { ...prev };
        if (nextErr) {
          next[field] = nextErr;
        } else {
          delete next[field];
        }
        return next;
      });
    }
  };

  const handleStep2Continue = (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateContactFields(contact);
    setStep2FieldErrors(validation.errors);

    if (validation.hasErrors) {
      setStep2Error('Fix the highlighted contact fields above before continuing.');
      if (validation.firstErrorField) {
        requestFocus({ type: 'contact', field: validation.firstErrorField });
      }
      return;
    }

    setStep2Error(null);
    onSetStep(3);
  };

  const handleSubmitRfq = async () => {
    if (isSubmitting) return;
    setSubmitError(null);
    setSubmitErrorProof(null);

    const step1Check = validateStep1State({
      lineItems,
      lineQtyDrafts,
      vehicleGroups,
      groupCountDrafts,
      installationRequested,
      manualForm: {
        open: showManualVehicleForm,
        year: manualYear,
        make: manualMake,
        model: manualModel,
        vehicleClass: manualClass,
        qtyDraft: manualQtyDraft,
      },
    });

    if (step1Check.hasErrors) {
      setLineQtyErrors(step1Check.lineQtyErrors);
      setGroupCountErrors(step1Check.groupCountErrors);
      setGroupPowerErrors(step1Check.groupPowerErrors);
      setGroupCompletenessErrors(step1Check.groupCompletenessErrors);
      setManualFieldErrors(step1Check.manualErrors);
      setStep1Error(step1Check.bannerError);
      setSubmitError(
        `${step1Check.bannerError || 'Complete required deployment and vehicle fields before submitting.'} Your entered data has been preserved.`
      );
      onSetStep(1);
      if (step1Check.firstFocusTarget) {
        requestFocus(step1Check.firstFocusTarget);
      }
      return;
    }

    const contactCheck = validateContactFields(contact);
    if (contactCheck.hasErrors) {
      setStep2FieldErrors(contactCheck.errors);
      setStep2Error('Fix the highlighted contact fields above before submitting.');
      setSubmitError(
        'Complete all required procurement contact fields correctly before submitting. Your entered data has been preserved.'
      );
      onSetStep(2);
      if (contactCheck.firstErrorField) {
        requestFocus({ type: 'contact', field: contactCheck.firstErrorField });
      }
      return;
    }

    setIsSubmitting(true);

    const computedLines = lineItems.map((item) => {
      const product = getProductBySkuForStorefront(storefront.id, item.sku);
      if (!product) {
        return { sku: item.sku, quantity: item.quantity };
      }
      const tier = getTierForQuantity(product, item.quantity);
      const lineTotal = tier.unitPrice !== null ? tier.unitPrice * item.quantity : null;
      return {
        sku: product.sku,
        name: product.name,
        category: product.category,
        quantity: item.quantity,
        unitLabel: product.unitLabel,
        activeTier: tier.label,
        unitPriceCad: tier.unitPrice,
        lineTotalCad: lineTotal,
        pricingNote: tier.unitPrice === null ? tier.formalQuoteText : undefined,
      };
    });

    const computedGroups = vehicleGroups.map((group) => {
      const fitment = evaluateStorefrontVehicleFitment(storefront.id, group, group.powerSource);
      return {
        id: group.id,
        groupLabel: group.groupLabel?.trim() || undefined,
        year: group.year,
        make: group.make,
        model: group.model,
        vehicleClass: group.vehicleClass,
        vehicleCount: group.vehicleCount,
        powerSource: group.powerSource,
        fitmentStatus: fitment.status,
        fitmentLabel: fitment.drawerBadgeText,
      };
    });

    const storefrontCodeMap: Record<StorefrontId, string> = {
      astrateq: 'AST',
      northlink: 'NLT',
      voltdepot: 'VDS',
      truenorth: 'TNU',
    };

    const createdAt = new Date().toISOString();
    const draftIdempotencyKey = quoteState.idempotencyKey;
    const isControlledTestSubmission = drawerSupplierReadiness.isControlledTest;
    const payload = {
      idempotencyKey: draftIdempotencyKey,
      createdAt,
      currency: storefront.currency,
      storefrontId: storefront.id,
      storefrontCode: storefrontCodeMap[storefront.id],
      brand: storefront.brandName,
      ...(isControlledTestSubmission ? { rfqMode: 'controlled-test' } : {}),
      hardwareLines: computedLines,
      installationCoordinationRequested: installationRequested,
      vehicleGroups: computedGroups,
      deployment,
      contact: {
        ...contact,
        fullName: contact.fullName.trim(),
        companyName: contact.companyName.trim(),
        workEmail: contact.workEmail.trim(),
        phone: contact.phone.trim(),
        provinceOrRegion: contact.provinceOrRegion?.trim() || '',
        projectNotes: contact.projectNotes?.trim() || '',
      },
      honeypot: honeypotValue,
    };

    const externalWebhook = storefront.webhookUrl.trim();
    const targetEndpoint = externalWebhook || '/api/rfq';
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);

    try {
      const response = await fetch(targetEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      let responseData: Record<string, unknown> | null = null;
      try {
        responseData = (await response.json()) as Record<string, unknown>;
      } catch {
        responseData = null;
      }

      const proofObj =
        responseData &&
        typeof responseData.deliveryProof === 'object' &&
        responseData.deliveryProof !== null
          ? (responseData.deliveryProof as RfqDeliveryProof)
          : undefined;

      if (!response.ok) {
        if (proofObj) {
          setSubmitErrorProof(proofObj);
        }
        const serverError =
          responseData && typeof responseData.error === 'string' ? responseData.error : null;
        const preservedQuoteId =
          responseData && typeof responseData.quoteId === 'string' && responseData.quoteId.trim()
            ? responseData.quoteId.trim()
            : null;
        if (response.status === 404 && !externalWebhook) {
          throw new Error(
            'Submission failed: the quotation intake service is unavailable in this deployment. Your entered quote data has been preserved.'
          );
        }
        throw new Error(
          serverError
            ? `${serverError}${preservedQuoteId ? ` (Saved reference: ${preservedQuoteId})` : ''} Your entered quote data has been preserved.`
            : `Submission failed (HTTP ${response.status}). Your entered quote data has been preserved.`
        );
      }

      if (!externalWebhook) {
        const emailMeta =
          responseData &&
          typeof responseData.emailDelivery === 'object' &&
          responseData.emailDelivery !== null
            ? (responseData.emailDelivery as { delivered?: unknown })
            : null;
        const durableRecordedOk = proofObj
          ? proofObj.durableRecording?.confirmed === true
          : responseData?.recordPreserved !== false;
        const providerAcceptedOk = proofObj
          ? proofObj.providerAcceptance?.confirmed === true
          : emailMeta?.delivered === true;
        const frontendConfirmationAllowed = proofObj
          ? proofObj.frontendConfirmation?.allowedAfterServerConfirmation === true
          : true;
        if (
          !responseData ||
          responseData.ok !== true ||
          typeof responseData.quoteId !== 'string' ||
          !responseData.quoteId.trim() ||
          !durableRecordedOk ||
          !providerAcceptedOk ||
          !frontendConfirmationAllowed
        ) {
          if (proofObj) {
            setSubmitErrorProof(proofObj);
          }
          throw new Error(
            'The quotation intake service did not confirm durable recording and mail acceptance with a quote reference. Your entered quote data has been preserved.'
          );
        }
      }

      const supplierReadiness = checkSupplierConfigurationCompleteness(storefront.supplierConfig);
      const isSupplierComplete = supplierReadiness.isPilotReady;
      const isControlledTest =
        supplierReadiness.isControlledTest || responseData?.routingMode === 'controlled-test';
      const serverPilotReady =
        typeof responseData?.supplierPilotReady === 'boolean'
          ? responseData.supplierPilotReady
          : responseData?.routingMode === 'pilot-ready';

      const returnedQuoteId =
        responseData && typeof responseData.quoteId === 'string' && responseData.quoteId.trim()
          ? responseData.quoteId.trim()
          : undefined;
      const persistedAt =
        responseData && typeof responseData.persistedAt === 'string'
          ? responseData.persistedAt
          : createdAt;
      const persistedRecordPayload =
        responseData &&
        typeof responseData.record === 'object' &&
        responseData.record !== null &&
        'payload' in responseData.record &&
        typeof (responseData.record as { payload?: unknown }).payload === 'object' &&
        (responseData.record as { payload?: unknown }).payload !== null
          ? ((responseData.record as { payload: Record<string, unknown> }).payload)
          : payload;

      const emailDeliveryObj =
        responseData &&
        typeof responseData.emailDelivery === 'object' &&
        responseData.emailDelivery !== null
          ? (responseData.emailDelivery as {
              configured?: boolean;
              attempted?: boolean;
              delivered?: boolean;
            })
          : undefined;

      const externalConfigured = Boolean(externalWebhook);
      const durableRecorded = proofObj ? proofObj.durableRecording?.confirmed === true : true;
      const emailDelivered = Boolean(
        proofObj ? proofObj.providerAcceptance?.confirmed : emailDeliveryObj?.delivered
      );
      const isPilotConfirmedEmail =
        !externalConfigured &&
        durableRecorded &&
        emailDelivered &&
        isSupplierComplete &&
        serverPilotReady;
      const isPilotConfirmedWebhook =
        externalConfigured && durableRecorded && isSupplierComplete && serverPilotReady;
      const routingMode: 'demo' | 'controlled-test' | 'pilot-ready' =
        isPilotConfirmedEmail || isPilotConfirmedWebhook
          ? 'pilot-ready'
          : isControlledTest
            ? 'controlled-test'
            : 'demo';

      const mode: SubmittedRfqRecord['mode'] = isPilotConfirmedWebhook
        ? 'webhook'
        : isPilotConfirmedEmail
          ? 'email-routed'
          : 'demo-intake';

      const deliveryStatus = isPilotConfirmedWebhook
        ? 'Submitted and accepted by the configured supplier destination.'
        : isPilotConfirmedEmail
          ? `Your RFQ was recorded and accepted by the mail provider for delivery to the configured ${storefront.brandName} supplier recipient (mailbox receipt requires confirmation in the recipient mail system).`
          : isControlledTest
            ? 'Submitted in controlled test mode for Astrateq Test Supplier (prototype only). Recorded and accepted by the mail provider for dispatch to the controlled test inbox; test inbox receipt is pending screenshot verification, and no supplier mailbox receipt or commercial order processing is claimed.'
            : 'Submitted to the demonstration intake route. Supplier configuration is currently in demo mode (not pilot-ready), so live supplier delivery and commercial order processing are inactive.';

      onSetSubmittedRecord({
        quoteId: returnedQuoteId,
        idempotencyKey: draftIdempotencyKey,
        submittedAt: persistedAt,
        mode,
        routingMode,
        rfqMode: isControlledTest ? 'controlled-test' : 'demo',
        deliveryStatus,
        externalDeliveryConfigured: isPilotConfirmedEmail || isPilotConfirmedWebhook,
        emailDelivered,
        deliveryProof: proofObj,
        payload: persistedRecordPayload,
      });
      setLineQtyDrafts({});
      setLineQtyErrors({});
      setGroupCountDrafts({});
      setGroupCountErrors({});
      setGroupPowerErrors({});
      setGroupCompletenessErrors({});
      setManualFieldErrors({});
      setStep1Error(null);
      setStep2FieldErrors({});
      setStep2Error(null);
      setHoneypotValue('');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setSubmitError(
          'Request timed out after 15 seconds while waiting for confirmation. Your entered quote data has been preserved; please retry.'
        );
      } else {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to reach the quotation intake service. Your entered quote data has been preserved; please try again.';
        setSubmitError(message);
      }
    } finally {
      window.clearTimeout(timeoutId);
      setIsSubmitting(false);
    }
  };

  const handleStartNewQuote = () => {
    setLineQtyDrafts({});
    setLineQtyErrors({});
    setGroupCountDrafts({});
    setGroupCountErrors({});
    setGroupPowerErrors({});
    setGroupCompletenessErrors({});
    setManualFieldErrors({});
    setStep1Error(null);
    setStep2FieldErrors({});
    setStep2Error(null);
    setHoneypotValue('');
    setSubmitError(null);
    setSubmitErrorProof(null);
    onResetQuote();
  };

  const pricedSubtotal = lineItems.reduce((sum, item) => {
    const product = getProductBySkuForStorefront(storefront.id, item.sku);
    if (!product) return sum;
    const tier = getTierForQuantity(product, item.quantity);
    if (tier.unitPrice === null) return sum;
    return sum + tier.unitPrice * item.quantity;
  }, 0);

  const hasFormalQuoteLine =
    installationRequested ||
    lineItems.some((item) => {
      const product = getProductBySkuForStorefront(storefront.id, item.sku);
      return product ? getTierForQuantity(product, item.quantity).unitPrice === null : false;
    });

  const inputStyle: React.CSSProperties = {
    backgroundColor: theme.bgInput,
    borderColor: theme.borderStrong,
    color: theme.textPrimary,
  };

  const fleetSizeOptions =
    storefront.id === 'northlink' && storefront.northlinkOptions
      ? storefront.northlinkOptions.fleetSizes
      : storefront.id === 'voltdepot' && storefront.chargingOptions
        ? storefront.chargingOptions.fleetSizes
        : [...storefront.deploymentOptions.fleetSizes];

  const installOptions =
    storefront.id === 'truenorth' && storefront.upfitWorkflowOptions
      ? storefront.upfitWorkflowOptions.installationRequirements
      : [...storefront.deploymentOptions.installationPreferences];

  return (
    <div
      ref={drawerDialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-40 flex justify-end bg-black/75 focus:outline-none"
      role="dialog"
      aria-modal="true"
      aria-label="Fleet Quote Drawer"
      data-testid="quote-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          backgroundColor: theme.bgCanvas,
          borderColor: theme.borderStrong,
          color: theme.textPrimary,
        }}
        className="relative w-full max-w-2xl border-l flex flex-col h-full shadow-2xl"
      >
        {/* Drawer Header */}
        <div
          style={{
            backgroundColor: theme.bgSurface,
            borderColor: theme.border,
          }}
          className="border-b px-4 sm:px-6 py-4 flex items-center justify-between gap-4"
        >
          <div>
            <div
              data-testid="drawer-step-indicator"
              style={{ color: infoColor }}
              className="text-[11px] font-mono-tech uppercase tracking-[0.16em]"
            >
              {submittedRecord ? `RFQ SUBMITTED · ${storefront.brandTitleMain}` : `${stepLabels[currentStep]} · ${storefront.brandTitleMain}`}
            </div>
            <h2
              ref={drawerHeadingRef}
              tabIndex={-1}
              className="font-display text-lg font-bold mt-0.5 focus:outline-none"
            >
              {submittedRecord ? 'Quote Confirmation' : stepTitles[currentStep]}
            </h2>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close quote drawer"
            style={{ color: theme.textSecondary }}
            className="inline-flex items-center justify-center w-10 h-10 -mr-1.5 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Consistent 3-Step Navigation Strip */}
        {!submittedRecord && (
          <div
            style={{
              backgroundColor: theme.bgElevated,
              borderColor: theme.border,
            }}
            className="grid grid-cols-3 border-b text-[11px] font-mono-tech"
          >
            {([1, 2, 3] as const).map((stepNum) => {
              const isActive = currentStep === stepNum;
              const isPast = currentStep > stepNum;
              return (
                <button
                  key={stepNum}
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  onClick={() => {
                    if (stepNum < currentStep) {
                      onSetStep(stepNum);
                    }
                  }}
                  disabled={stepNum > currentStep}
                  style={{
                    backgroundColor: isActive ? theme.bgSurface : 'transparent',
                    color: isActive ? infoColor : isPast ? theme.textPrimary : theme.textMuted,
                    borderColor: theme.border,
                  }}
                  className={`px-2 sm:px-3 py-2.5 text-left border-r last:border-r-0 transition-colors focus-visible:relative focus-visible:z-10 ${
                    isPast ? 'cursor-pointer' : isActive ? 'font-semibold' : 'cursor-not-allowed'
                  }`}
                >
                  <div>{stepLabels[stepNum]}</div>
                  <div className="text-[10px] leading-tight opacity-80 break-words">
                    {stepTitles[stepNum]}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Drawer Scrollable Body */}
        <div ref={drawerBodyRef} className="flex-1 overflow-y-auto p-4 pb-6 sm:p-6 sm:pb-8 space-y-6">
          {submittedRecord ? (
            (() => {
              const submittedContact =
                typeof submittedRecord.payload.contact === 'object' &&
                submittedRecord.payload.contact !== null
                  ? (submittedRecord.payload.contact as Partial<ContactDetails>)
                  : contact;
              const summaryLine = formatSubmittedSummary(storefront, submittedRecord.payload);
              const isSupplierPilotReady = checkSupplierConfigurationCompleteness(
                storefront.supplierConfig
              ).isPilotReady;
              const proof = submittedRecord.deliveryProof;
              const durableRecorded = proof ? proof.durableRecording?.confirmed === true : true;
              const providerAccepted = proof
                ? proof.providerAcceptance?.confirmed === true
                : submittedRecord.emailDelivered === true;
              const frontendConfirmationDisplayed = proof
                ? proof.frontendConfirmation?.allowedAfterServerConfirmation === true
                : true;
              const isPilotWebhook =
                isSupplierPilotReady &&
                durableRecorded &&
                submittedRecord.mode === 'webhook' &&
                submittedRecord.routingMode === 'pilot-ready';
              const isPilotEmailRouted =
                isSupplierPilotReady &&
                durableRecorded &&
                providerAccepted &&
                submittedRecord.routingMode === 'pilot-ready' &&
                (submittedRecord.mode === 'email-routed' ||
                  submittedRecord.emailDelivered === true);
              const isPilotConfirmed = isPilotWebhook || isPilotEmailRouted;
              const isControlledTestConfirm =
                !isPilotConfirmed &&
                (drawerSupplierReadiness.isControlledTest ||
                  submittedRecord.routingMode === 'controlled-test' ||
                  submittedRecord.rfqMode === 'controlled-test');
              const isTestInboxPendingScreenshot =
                isControlledTestConfirm ||
                proof?.mailboxReceipt?.status === 'pending-screenshot-verification';
              const displayedStatusCopy = isPilotConfirmed
                ? submittedRecord.deliveryStatus
                : isControlledTestConfirm
                  ? 'Submitted in controlled test mode for Astrateq Test Supplier (prototype only). Recorded and accepted by the mail provider for dispatch to the controlled test inbox; test inbox receipt is pending screenshot verification, and no supplier mailbox receipt or commercial order processing is claimed.'
                  : 'Submitted to the demonstration intake route. Supplier configuration is currently in demo mode (not pilot-ready), so live supplier delivery and commercial order processing are inactive.';

              const evidenceRows = [
                {
                  testId: 'proof-level-frontend',
                  label: 'Frontend confirmation',
                  status: frontendConfirmationDisplayed ? 'Displayed' : 'Not confirmed',
                  ok: frontendConfirmationDisplayed,
                  detail:
                    'Browser confirmation screen shown after receiving an intake response (UI confirmation alone does not verify delivery).',
                },
                {
                  testId: 'proof-level-durable',
                  label: 'Durable RFQ recording',
                  status: durableRecorded ? 'Recorded' : 'Not recorded',
                  ok: durableRecorded,
                  detail: durableRecorded
                    ? isControlledTestConfirm
                      ? 'Quote reference and TEST RFQ details persisted to durable intake records.'
                      : 'Quote reference and request details persisted to durable intake records.'
                    : 'Durable intake recording could not be confirmed.',
                },
                {
                  testId: 'proof-level-provider',
                  label: 'Mail provider acceptance',
                  status: providerAccepted
                    ? isPilotConfirmed
                      ? 'Accepted for supplier dispatch'
                      : isControlledTestConfirm
                        ? 'Mail provider accepted'
                        : 'Accepted (demo route only)'
                    : 'Not accepted',
                  ok: providerAccepted && (isPilotConfirmed || isControlledTestConfirm),
                  detail: providerAccepted
                    ? isPilotConfirmed
                      ? 'Outbound mail transport accepted the RFQ for dispatch to the configured supplier destination.'
                      : isControlledTestConfirm
                        ? 'Outbound mail transport accepted this TEST RFQ for dispatch to the controlled test inbox. Supplier mailbox receipt and pilot readiness are not claimed.'
                        : 'Outbound mail transport accepted the demonstration intake request; supplier configuration is incomplete, so live supplier delivery is not claimed.'
                    : 'Outbound mail transport acceptance was not confirmed.',
                },
                {
                  testId: 'proof-level-mailbox',
                  label: isTestInboxPendingScreenshot ? 'Test inbox receipt' : 'Mailbox receipt',
                  status: isTestInboxPendingScreenshot
                    ? 'Pending screenshot verification'
                    : 'Not verified',
                  ok: false,
                  detail: isTestInboxPendingScreenshot
                    ? 'Test inbox receipt is pending screenshot verification from Dwayne. No supplier mailbox receipt, live supplier delivery, or commercial order processing is claimed.'
                    : 'Recipient inbox arrival is not verified automatically and requires a manual mailbox check.',
                },
              ];

              return (
                <div className="space-y-5" data-testid="rfq-confirmation">
                  <div
                    style={{
                      backgroundColor: theme.bgSurface,
                      borderColor: isPilotConfirmed
                        ? theme.badgeVerifiedBorder
                        : theme.badgeWarnBorder,
                    }}
                    className="border p-5 space-y-3"
                  >
                    <div
                      style={{
                        color: isPilotConfirmed ? theme.badgeVerifiedText : theme.badgeWarnText,
                      }}
                      className="flex items-center gap-2 text-xs font-mono-tech uppercase tracking-wider"
                    >
                      <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {isPilotWebhook
                          ? 'Supplier Destination Accepted'
                          : isPilotEmailRouted
                            ? 'Supplier Email Accepted'
                            : isControlledTestConfirm
                              ? 'Controlled Test Mode · TEST RFQ'
                              : 'Demonstration Intake Route'}
                      </span>
                    </div>

                    <h3 className="font-display text-xl font-bold">
                      {isPilotConfirmed
                        ? 'Quotation request emailed to the configured supplier recipient'
                        : isControlledTestConfirm
                          ? 'Test quotation request submitted (prototype testing only)'
                          : 'Quotation request submitted to the demonstration intake route'}
                    </h3>

                    {submittedRecord.quoteId && (
                      <div className="space-y-1">
                        <div
                          style={{ color: theme.textMuted }}
                          className="text-[11px] font-mono-tech uppercase tracking-wider"
                        >
                          Quote Reference
                        </div>
                        <div
                          data-testid="rfq-quote-id"
                          style={{
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.textPrimary,
                          }}
                          className="inline-block border px-3 py-1.5 font-mono-tech text-sm font-semibold tracking-wider"
                        >
                          {submittedRecord.quoteId}
                        </div>
                      </div>
                    )}

                    <p
                      data-testid="rfq-summary"
                      style={{ color: theme.textPrimary }}
                      className="text-xs font-mono-tech pt-1"
                    >
                      {summaryLine}
                    </p>

                    <p
                      data-testid="rfq-delivery-status"
                      style={{ color: theme.textSecondary }}
                      className="text-sm leading-relaxed"
                    >
                      {displayedStatusCopy}
                    </p>

                    <div
                      data-testid="rfq-delivery-evidence"
                      style={{
                        backgroundColor: theme.bgElevated,
                        borderColor: theme.border,
                      }}
                      className="border p-3.5 space-y-2.5"
                    >
                      <div
                        style={{ color: infoColor }}
                        className="text-[11px] font-mono-tech uppercase tracking-wider font-semibold"
                      >
                        Delivery Evidence Levels
                      </div>
                      <ul className="space-y-2 text-xs">
                        {evidenceRows.map((row) => (
                          <li
                            key={row.testId}
                            data-testid={row.testId}
                            style={{ borderColor: theme.border }}
                            className="border-t pt-2 first:border-t-0 first:pt-0 space-y-0.5 min-w-0"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span
                                style={{ color: theme.textPrimary }}
                                className="font-semibold"
                              >
                                {row.label}
                              </span>
                              <span
                                style={{
                                  color: row.ok ? theme.badgeVerifiedText : theme.badgeWarnText,
                                }}
                                className="font-mono-tech text-[11px] font-semibold uppercase tracking-wider"
                              >
                                {row.status}
                              </span>
                            </div>
                            <p
                              style={{ color: theme.textSecondary }}
                              className="text-[11px] leading-relaxed break-words"
                            >
                              {row.detail}
                            </p>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <p style={{ color: theme.textMuted }} className="text-xs font-mono-tech">
                      {isPilotConfirmed
                        ? 'Configured supplier intake — recorded and accepted for dispatch; mailbox receipt is governed by the recipient mail system, and 50+ unit allocations remain subject to formal supplier quotation.'
                        : isControlledTestConfirm
                          ? 'Controlled test mode — TEST RFQs only, no commercial order, no payment, no fulfilment, no supplier mailbox receipt or pilot-ready claim.'
                          : 'Demonstration storefront — no commercial order, checkout payment, or live supplier dispatch has been processed.'}
                    </p>
                  </div>

                  {(() => {
                    const submittedLines = Array.isArray(submittedRecord.payload.hardwareLines)
                      ? (submittedRecord.payload.hardwareLines as Array<{
                          sku?: unknown;
                          name?: unknown;
                          quantity?: unknown;
                          activeTier?: unknown;
                        }>)
                      : [];
                    const submittedGroups = Array.isArray(submittedRecord.payload.vehicleGroups)
                      ? (submittedRecord.payload.vehicleGroups as Array<{
                          year?: unknown;
                          make?: unknown;
                          model?: unknown;
                          vehicleClass?: unknown;
                          vehicleCount?: unknown;
                          powerSource?: unknown;
                        }>)
                      : [];
                    if (submittedLines.length === 0 && submittedGroups.length === 0) {
                      return null;
                    }
                    return (
                      <div
                        data-testid="rfq-submitted-scope"
                        style={{
                          backgroundColor: theme.bgSurface,
                          borderColor: theme.border,
                        }}
                        className="border p-4 space-y-2.5"
                      >
                        <div
                          style={{ color: infoColor }}
                          className="text-xs font-mono-tech uppercase tracking-wider"
                        >
                          Submitted Request Details
                        </div>
                        {submittedLines.length > 0 && (
                          <ul className="space-y-1.5 text-xs">
                            {submittedLines.map((line, idx) => {
                              const sku = typeof line.sku === 'string' ? line.sku : `Item ${idx + 1}`;
                              const qty = typeof line.quantity === 'number' ? line.quantity : 1;
                              const name = typeof line.name === 'string' ? line.name : '';
                              const tier = typeof line.activeTier === 'string' ? line.activeTier : '';
                              return (
                                <li
                                  key={`${sku}-${idx}`}
                                  className="flex flex-wrap items-baseline justify-between gap-2 min-w-0 [overflow-wrap:anywhere]"
                                >
                                  <span>
                                    <span className="font-mono-tech font-semibold">{sku}</span>
                                    {name ? ` — ${name}` : ''}
                                  </span>
                                  <span
                                    style={{ color: theme.textSecondary }}
                                    className="font-mono-tech"
                                  >
                                    Qty: {qty}
                                    {tier ? ` (${tier})` : ''}
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                        {submittedGroups.length > 0 && (
                          <ul
                            style={{ borderColor: theme.border }}
                            className={`space-y-1 text-xs ${
                              submittedLines.length > 0 ? 'border-t pt-2' : ''
                            }`}
                          >
                            {submittedGroups.map((grp, idx) => {
                              const count =
                                typeof grp.vehicleCount === 'number' ? grp.vehicleCount : 1;
                              const label = [grp.year, grp.make, grp.model]
                                .filter((v) => typeof v === 'string' && v.trim())
                                .join(' ');
                              const vClass =
                                typeof grp.vehicleClass === 'string' && grp.vehicleClass
                                  ? ` (${grp.vehicleClass})`
                                  : '';
                              const power =
                                typeof grp.powerSource === 'string' && grp.powerSource
                                  ? ` · ${grp.powerSource}`
                                  : '';
                              return (
                                <li
                                  key={`sub-vg-${idx}`}
                                  style={{ color: theme.textSecondary }}
                                  className="min-w-0 [overflow-wrap:anywhere]"
                                >
                                  {count} × {label || 'Vehicle group'}
                                  {vClass}
                                  {power}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    );
                  })()}

                  <div
                    style={{
                      backgroundColor: theme.bgSurface,
                      borderColor: theme.border,
                    }}
                    className="border p-4 space-y-2"
                  >
                    <div
                      style={{ color: infoColor }}
                      className="text-xs font-mono-tech uppercase tracking-wider"
                    >
                      Submitted Contact Details
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <span style={{ color: theme.textMuted }}>Name: </span>
                        <span>{submittedContact.fullName || contact.fullName}</span>
                      </div>
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <span style={{ color: theme.textMuted }}>Company: </span>
                        <span>{submittedContact.companyName || contact.companyName}</span>
                      </div>
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <span style={{ color: theme.textMuted }}>Email: </span>
                        <span>{submittedContact.workEmail || contact.workEmail}</span>
                      </div>
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <span style={{ color: theme.textMuted }}>Phone: </span>
                        <span>{submittedContact.phone || contact.phone}</span>
                      </div>
                      {(submittedContact.provinceOrRegion || contact.provinceOrRegion) && (
                        <div className="sm:col-span-2 min-w-0 [overflow-wrap:anywhere]">
                          <span style={{ color: theme.textMuted }}>Province / Region: </span>
                          <span>
                            {submittedContact.provinceOrRegion || contact.provinceOrRegion}
                          </span>
                        </div>
                      )}
                      {(submittedContact.projectNotes || contact.projectNotes) && (
                        <div className="sm:col-span-2 min-w-0 [overflow-wrap:anywhere]">
                          <span style={{ color: theme.textMuted }}>Project notes: </span>
                          <span>{submittedContact.projectNotes || contact.projectNotes}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Buyer Policies Links */}
                  <div
                    style={{
                      backgroundColor: theme.bgElevated,
                      borderColor: theme.border,
                    }}
                    className="border p-4 space-y-2"
                  >
                    <div
                      style={{ color: theme.textSecondary }}
                      className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech uppercase tracking-wider"
                    >
                      <ShieldCheck
                        style={{ color: infoColor }}
                        className="w-3.5 h-3.5"
                        aria-hidden="true"
                      />
                      <span>
                        {drawerSupplierReadiness.isPilotReady
                          ? 'Buyer Policies'
                          : drawerSupplierReadiness.isControlledTest
                            ? 'Buyer Policies (TEST RFQs Only — Prototype)'
                            : 'Buyer Policies (Demo Placeholders)'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      {storefront.policies.map((pol) => (
                        <button
                          key={pol.id}
                          type="button"
                          onClick={() => onOpenPolicy(pol)}
                          style={{ color: infoColor }}
                          className="inline-flex items-center py-1.5 min-h-[36px] hover:underline underline-offset-4 cursor-pointer"
                        >
                          {pol.title}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      onClick={handleStartNewQuote}
                      data-testid="start-new-quote-btn"
                      style={{
                        backgroundColor: theme.bgSurface,
                        borderColor: theme.borderStrong,
                        color: theme.textPrimary,
                      }}
                      className="rounded-xs border px-4 py-2.5 min-h-[40px] text-xs font-semibold cursor-pointer"
                    >
                      Start a new quote
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      style={{ backgroundColor: theme.ctaBg, color: theme.ctaText }}
                      className="rounded-xs px-5 py-2.5 min-h-[40px] text-xs font-semibold cursor-pointer"
                    >
                      Return to showroom
                    </button>
                  </div>
                </div>
              );
            })()
          ) : (
            <>
              {/* STEP 01 OF 03: DEPLOYMENT */}
              {currentStep === 1 && (
                <div className="space-y-8" data-testid="drawer-step-1">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <h3
                        style={{ color: infoColor }}
                        className="text-xs font-mono-tech uppercase tracking-wider"
                      >
                        Hardware Line Items ({lineItems.length})
                      </h3>
                      <span style={{ color: theme.textMuted }} className="text-[11px] font-mono-tech">
                        {storefront.currency} tier pricing (sample)
                      </span>
                    </div>

                    {lineItems.length === 0 ? (
                      <div
                        style={{
                          backgroundColor: theme.bgSurface,
                          borderColor: theme.borderStrong,
                          color: theme.textSecondary,
                        }}
                        className="border border-dashed p-5 text-sm"
                      >
                        No hardware SKUs added yet. Select items from the {storefront.brandName} catalog
                        or add optional equipment below.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {lineItems.map((item) => {
                          const product = getProductBySkuForStorefront(storefront.id, item.sku);
                          if (!product) return null;
                          const draftQtyRaw = lineQtyDrafts[item.sku];
                          const draftQtyCheck =
                            draftQtyRaw !== undefined
                              ? parsePositiveWholeNumber(draftQtyRaw, 'hardware')
                              : null;
                          const isInvalidQty =
                            Boolean(lineQtyErrors[item.sku]) ||
                            (draftQtyCheck !== null && !draftQtyCheck.valid);
                          const activeTier = getTierForQuantity(product, item.quantity);
                          const isFormalQuote = activeTier.unitPrice === null;
                          const lineTotal =
                            activeTier.unitPrice !== null
                              ? activeTier.unitPrice * item.quantity
                              : null;

                          return (
                            <div
                              key={item.sku}
                              data-testid={`drawer-line-${item.sku}`}
                              style={{
                                backgroundColor: theme.bgSurface,
                                borderColor: theme.border,
                              }}
                              className="border p-4 space-y-3"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <div
                                    style={{ color: isInvalidQty ? theme.badgeWarnText : infoColor }}
                                    className="text-xs font-mono-tech"
                                  >
                                    {product.sku} · {isInvalidQty ? 'Quantity pending' : activeTier.label}
                                  </div>
                                  <div className="font-display text-sm font-bold mt-0.5">
                                    {product.name}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLineQtyDrafts((prev) => {
                                      if (!(item.sku in prev)) return prev;
                                      const next = { ...prev };
                                      delete next[item.sku];
                                      return next;
                                    });
                                    setLineQtyErrors((prev) => {
                                      if (!(item.sku in prev)) return prev;
                                      const next = { ...prev };
                                      delete next[item.sku];
                                      return next;
                                    });
                                    onRemoveLineItem(item.sku);
                                  }}
                                  aria-label={`Remove ${product.sku}`}
                                  style={{ color: theme.textMuted }}
                                  className="inline-flex items-center justify-center w-9 h-9 -mr-1 -mt-1 cursor-pointer hover:opacity-80 shrink-0"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>

                              {!isInvalidQty && item.lastTierChangedTo && (
                                <div
                                  data-testid={`tier-changed-${item.sku}`}
                                  style={{
                                    backgroundColor: theme.badgeVerifiedBg,
                                    borderColor: theme.badgeVerifiedBorder,
                                    color: theme.badgeVerifiedText,
                                  }}
                                  className="text-[11px] font-mono-tech border px-2.5 py-1 inline-block"
                                >
                                  Tier changed: {item.lastTierChangedTo}
                                </div>
                              )}

                              <div className="space-y-1.5 pt-1">
                                <div className="flex flex-wrap items-center justify-between gap-4">
                                  <div
                                    style={{
                                      backgroundColor: theme.bgInput,
                                      borderColor: lineQtyErrors[item.sku]
                                        ? theme.badgeWarnBorder
                                        : theme.borderStrong,
                                    }}
                                    className="inline-flex items-center border"
                                  >
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        const nextQty = Math.max(1, item.quantity - 1);
                                        setLineQtyDrafts((prev) => {
                                          if (!(item.sku in prev)) return prev;
                                          const next = { ...prev };
                                          delete next[item.sku];
                                          return next;
                                        });
                                        setLineQtyErrors((prev) => {
                                          if (!(item.sku in prev)) return prev;
                                          const next = { ...prev };
                                          delete next[item.sku];
                                          return next;
                                        });
                                        onUpdateQuantity(item.sku, nextQty);
                                      }}
                                      aria-label={`Decrease quantity of ${product.sku}`}
                                      style={{ color: theme.textSecondary }}
                                      className="w-10 h-10 flex items-center justify-center cursor-pointer"
                                    >
                                      <Minus className="w-3.5 h-3.5" />
                                    </button>
                                    <LineItemQuantityInput
                                      sku={product.sku}
                                      quantity={item.quantity}
                                      draftValue={lineQtyDrafts[item.sku]}
                                      error={lineQtyErrors[item.sku]}
                                      inputRef={(el) => {
                                        lineQtyRefs.current[item.sku] = el;
                                      }}
                                      onDraftChange={(raw) => {
                                        setLineQtyDrafts((prev) => ({
                                          ...prev,
                                          [item.sku]: raw,
                                        }));
                                        const check = parsePositiveWholeNumber(raw, 'hardware');
                                        if (check.valid) {
                                          setLineQtyErrors((prev) => {
                                            if (!(item.sku in prev)) return prev;
                                            const next = { ...prev };
                                            delete next[item.sku];
                                            return next;
                                          });
                                          setStep1Error(null);
                                          if (check.value !== item.quantity) {
                                            onUpdateQuantity(item.sku, check.value);
                                          }
                                        } else {
                                          setLineQtyErrors((prev) => ({
                                            ...prev,
                                            [item.sku]: check.error,
                                          }));
                                        }
                                      }}
                                      onDraftBlur={() => {
                                        const currentRaw =
                                          lineQtyDrafts[item.sku] !== undefined
                                            ? lineQtyDrafts[item.sku]
                                            : String(item.quantity);
                                        const check = parsePositiveWholeNumber(currentRaw, 'hardware');
                                        if (check.valid) {
                                          if (check.value !== item.quantity) {
                                            onUpdateQuantity(item.sku, check.value);
                                          }
                                          setLineQtyDrafts((prev) => {
                                            if (!(item.sku in prev)) return prev;
                                            const next = { ...prev };
                                            delete next[item.sku];
                                            return next;
                                          });
                                          setLineQtyErrors((prev) => {
                                            if (!(item.sku in prev)) return prev;
                                            const next = { ...prev };
                                            delete next[item.sku];
                                            return next;
                                          });
                                        } else {
                                          setLineQtyErrors((prev) => ({
                                            ...prev,
                                            [item.sku]: check.error,
                                          }));
                                        }
                                      }}
                                      style={{
                                        borderColor: lineQtyErrors[item.sku]
                                          ? theme.badgeWarnBorder
                                          : theme.borderStrong,
                                        color: theme.textPrimary,
                                      }}
                                    />
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        const nextQty = Math.min(100000, item.quantity + 1);
                                        setLineQtyDrafts((prev) => {
                                          if (!(item.sku in prev)) return prev;
                                          const next = { ...prev };
                                          delete next[item.sku];
                                          return next;
                                        });
                                        setLineQtyErrors((prev) => {
                                          if (!(item.sku in prev)) return prev;
                                          const next = { ...prev };
                                          delete next[item.sku];
                                          return next;
                                        });
                                        onUpdateQuantity(item.sku, nextQty);
                                      }}
                                      aria-label={`Increase quantity of ${product.sku}`}
                                      data-testid={`qty-inc-${item.sku}`}
                                      style={{ color: theme.textSecondary }}
                                      className="w-10 h-10 flex items-center justify-center cursor-pointer"
                                    >
                                      <Plus className="w-3.5 h-3.5" />
                                    </button>
                                  </div>

                                  <div className="text-left sm:text-right font-mono-tech">
                                    {isInvalidQty ? (
                                      <>
                                        <div style={{ color: theme.textSecondary }} className="text-xs">
                                          Awaiting valid quantity
                                        </div>
                                        <div
                                          data-testid={`line-total-${item.sku}`}
                                          style={{ color: theme.badgeWarnText }}
                                          className="text-xs font-semibold mt-0.5"
                                        >
                                          Invalid quantity — total pending
                                        </div>
                                      </>
                                    ) : isFormalQuote ? (
                                      <div
                                        style={{ color: theme.badgeWarnText }}
                                        className="text-xs font-semibold"
                                      >
                                        {activeTier.formalQuoteText}
                                      </div>
                                    ) : (
                                      <>
                                        <div style={{ color: theme.textSecondary }} className="text-xs">
                                          {formatCad(activeTier.unitPrice!, storefront.currency)} / {product.unitLabel}
                                        </div>
                                        <div
                                          data-testid={`line-total-${item.sku}`}
                                          className="text-sm font-bold mt-0.5"
                                        >
                                          {formatCad(lineTotal!, storefront.currency)}
                                        </div>
                                      </>
                                    )}
                                  </div>
                                </div>
                                {lineQtyErrors[item.sku] && (
                                  <p
                                    id={`line-qty-error-${item.sku}`}
                                    data-testid={`line-qty-error-${item.sku}`}
                                    role="alert"
                                    style={{ color: theme.badgeWarnText }}
                                    className="text-[11px] font-medium"
                                  >
                                    {lineQtyErrors[item.sku]}
                                  </p>
                                )}
                              </div>

                              {/* Fitment Badge PER attached vehicle group */}
                              <div
                                style={{ borderColor: theme.border }}
                                className="border-t pt-2.5 space-y-1.5"
                              >
                                {vehicleGroups.length === 0 ? (
                                  <div
                                    data-testid={`line-fitment-unchecked-${item.sku}`}
                                    style={{
                                      backgroundColor: theme.badgeWarnBg,
                                      borderColor: theme.badgeWarnBorder,
                                      color: theme.badgeWarnText,
                                    }}
                                    className="inline-flex items-start gap-1.5 text-[11px] font-mono-tech border px-2.5 py-1"
                                  >
                                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                    <span>Fitment not checked — add your vehicle</span>
                                  </div>
                                ) : (
                                  vehicleGroups.map((group) => {
                                    const evalResult = evaluateStorefrontVehicleFitment(
                                      storefront.id,
                                      group,
                                      group.powerSource,
                                      item.sku
                                    );
                                    const badge = getFitmentBadgeStyles(evalResult.status, theme);
                                    return (
                                      <div
                                        key={group.id}
                                        style={{
                                          backgroundColor: badge.bg,
                                          borderColor: badge.border,
                                          color: badge.text,
                                        }}
                                        className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tech px-2.5 py-1 border"
                                      >
                                        <span style={{ color: theme.textPrimary }}>
                                          {group.year} {group.make} {group.model}
                                        </span>
                                        <span className="inline-flex items-start gap-1 font-semibold">
                                          {evalResult.status === 'verified' ? (
                                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                          ) : evalResult.status === 'not-compatible' ? (
                                            <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                          ) : (
                                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                          )}
                                          <span>{evalResult.drawerBadgeText}</span>
                                        </span>
                                      </div>
                                    );
                                  })
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Optional Add-ons Area */}
                  <div
                    style={{
                      backgroundColor: theme.bgElevated,
                      borderColor: theme.border,
                    }}
                    className="border p-4 space-y-3"
                  >
                    <div
                      style={{ color: theme.textSecondary }}
                      className="text-xs font-mono-tech uppercase tracking-wider"
                    >
                      Optional Add-ons (Buyer-Added Only)
                    </div>

                    {recommendedAddonProduct && (
                      <div
                        style={{
                          backgroundColor: theme.bgSurface,
                          borderColor: theme.border,
                        }}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border p-3"
                      >
                        <div>
                          <div className="text-xs font-semibold">{recommendedAddonProduct.name}</div>
                          <div
                            style={{ color: theme.textSecondary }}
                            className="text-[11px] font-mono-tech mt-0.5"
                          >
                            From {formatCad(getTier1Price(recommendedAddonProduct), storefront.currency)} /{' '}
                            {recommendedAddonProduct.unitLabel} ·{' '}
                            {recommendedAddonProduct.specs.interface}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={addonInQuote}
                          onClick={() => {
                            if (!addonInQuote) {
                              onAddProduct(recommendedAddonProduct.sku);
                            }
                          }}
                          style={
                            theme.isLight
                              ? {
                                  backgroundColor: theme.ctaBg,
                                  borderColor: theme.ctaBg,
                                  color: theme.ctaText,
                                }
                              : {
                                  borderColor: theme.ctaBg,
                                  color: theme.accentPrimary,
                                }
                          }
                          className="inline-flex items-center justify-center self-start sm:self-center gap-1 rounded-xs border px-3 py-2 min-h-[36px] text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-default whitespace-nowrap shrink-0"
                        >
                          {addonInQuote ? (
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>{addonInQuote ? 'In quote' : 'Add'}</span>
                        </button>
                      </div>
                    )}

                    <div
                      style={{
                        backgroundColor: theme.bgSurface,
                        borderColor: theme.border,
                      }}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border p-3"
                    >
                      <div>
                        <div className="text-xs font-semibold">
                          {storefront.installationAddonLabel}
                        </div>
                        <div style={{ color: theme.textSecondary }} className="text-[11px] mt-0.5">
                          {storefront.id === 'truenorth' && upfitHubConfigPending
                            ? 'Sample scenario installation coordination — actual bay locations require supplier hub configuration.'
                            : storefront.installationAddonNote}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={onToggleInstallation}
                        style={
                          installationRequested
                            ? {
                                backgroundColor: theme.badgeVerifiedBg,
                                borderColor: theme.badgeVerifiedBorder,
                                color: theme.badgeVerifiedText,
                              }
                            : theme.isLight
                              ? {
                                  backgroundColor: theme.ctaBg,
                                  borderColor: theme.ctaBg,
                                  color: theme.ctaText,
                                }
                              : {
                                  borderColor: theme.ctaBg,
                                  color: theme.accentPrimary,
                                }
                        }
                        className="inline-flex items-center justify-center self-start sm:self-center gap-1 rounded-xs border px-3 py-2 min-h-[36px] text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {installationRequested ? (
                          <>
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Added (Remove)</span>
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Add</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Vehicle Groups */}
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <h3
                        style={{ color: infoColor }}
                        className="text-xs font-mono-tech uppercase tracking-wider"
                      >
                        Vehicle Groups ({vehicleGroups.length})
                      </h3>
                      <button
                        ref={addManualVehicleBtnRef}
                        type="button"
                        data-testid="toggle-manual-vehicle-btn"
                        onClick={() => {
                          setShowManualVehicleForm((v) => {
                            const next = !v;
                            if (!next) {
                              setManualFieldErrors({});
                              setStep1Error(null);
                            }
                            return next;
                          });
                        }}
                        style={{ color: infoColor }}
                        className="inline-flex items-center gap-1.5 py-1.5 min-h-[36px] text-xs font-medium hover:underline cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{showManualVehicleForm ? 'Cancel' : 'Add vehicle group manually'}</span>
                      </button>
                    </div>

                    {showManualVehicleForm && (
                      <form
                        noValidate
                        onSubmit={handleManualVehicleAdd}
                        data-testid="manual-vehicle-form"
                        style={{
                          backgroundColor: theme.bgElevated,
                          borderColor: theme.borderStrong,
                        }}
                        className="mb-4 border p-4 space-y-3"
                      >
                        <div
                          style={{ color: theme.textSecondary }}
                          className="text-xs font-mono-tech uppercase"
                        >
                          Add Manual Vehicle Group
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <select
                              ref={manualYearRef}
                              value={manualYear}
                              onChange={(e) => {
                                const val = e.target.value;
                                setManualYear(val);
                                if (val && manualFieldErrors.year) {
                                  setManualFieldErrors((prev) => {
                                    const next = { ...prev };
                                    delete next.year;
                                    return next;
                                  });
                                }
                              }}
                              aria-label="Manual vehicle year"
                              aria-invalid={Boolean(manualFieldErrors.year)}
                              aria-describedby={
                                manualFieldErrors.year ? 'manual-year-error' : undefined
                              }
                              data-testid="manual-year-select"
                              style={{
                                ...inputStyle,
                                borderColor: manualFieldErrors.year
                                  ? theme.badgeWarnBorder
                                  : theme.borderStrong,
                              }}
                              className="w-full h-10 rounded-xs border px-2.5 text-xs"
                            >
                              <option value="">Year *</option>
                              {storefront.fitmentOptions.years.map((y) => (
                                <option key={y} value={y}>
                                  {y}
                                </option>
                              ))}
                            </select>
                            {manualFieldErrors.year && (
                              <p
                                id="manual-year-error"
                                data-testid="manual-year-error"
                                role="alert"
                                style={{ color: theme.badgeWarnText }}
                                className="text-[11px] font-medium mt-1"
                              >
                                {manualFieldErrors.year}
                              </p>
                            )}
                          </div>

                          <div>
                            <select
                              ref={manualMakeRef}
                              value={manualMake}
                              onChange={(e) => {
                                const val = e.target.value;
                                setManualMake(val);
                                setManualModel('');
                                if (val && manualFieldErrors.make) {
                                  setManualFieldErrors((prev) => {
                                    const next = { ...prev };
                                    delete next.make;
                                    return next;
                                  });
                                }
                              }}
                              aria-label="Manual vehicle make"
                              aria-invalid={Boolean(manualFieldErrors.make)}
                              aria-describedby={
                                manualFieldErrors.make ? 'manual-make-error' : undefined
                              }
                              data-testid="manual-make-select"
                              style={{
                                ...inputStyle,
                                borderColor: manualFieldErrors.make
                                  ? theme.badgeWarnBorder
                                  : theme.borderStrong,
                              }}
                              className="w-full h-10 rounded-xs border px-2.5 text-xs"
                            >
                              <option value="">Make *</option>
                              {storefront.fitmentOptions.makes.map((m) => (
                                <option key={m} value={m}>
                                  {m}
                                </option>
                              ))}
                            </select>
                            {manualFieldErrors.make && (
                              <p
                                id="manual-make-error"
                                data-testid="manual-make-error"
                                role="alert"
                                style={{ color: theme.badgeWarnText }}
                                className="text-[11px] font-medium mt-1"
                              >
                                {manualFieldErrors.make}
                              </p>
                            )}
                          </div>

                          <div>
                            <select
                              ref={manualModelRef}
                              value={manualModel}
                              onChange={(e) => {
                                const val = e.target.value;
                                setManualModel(val);
                                if (val && manualFieldErrors.model) {
                                  setManualFieldErrors((prev) => {
                                    const next = { ...prev };
                                    delete next.model;
                                    return next;
                                  });
                                }
                              }}
                              aria-label="Manual vehicle model"
                              aria-invalid={Boolean(manualFieldErrors.model)}
                              aria-describedby={
                                manualFieldErrors.model ? 'manual-model-error' : undefined
                              }
                              data-testid="manual-model-select"
                              style={{
                                ...inputStyle,
                                borderColor: manualFieldErrors.model
                                  ? theme.badgeWarnBorder
                                  : theme.borderStrong,
                              }}
                              className="w-full h-10 rounded-xs border px-2.5 text-xs"
                            >
                              <option value="">Model / chassis *</option>
                              {manualModels.map((mod) => (
                                <option key={mod} value={mod}>
                                  {mod}
                                </option>
                              ))}
                            </select>
                            {manualFieldErrors.model && (
                              <p
                                id="manual-model-error"
                                data-testid="manual-model-error"
                                role="alert"
                                style={{ color: theme.badgeWarnText }}
                                className="text-[11px] font-medium mt-1"
                              >
                                {manualFieldErrors.model}
                              </p>
                            )}
                          </div>

                          <div>
                            <select
                              ref={manualClassRef}
                              value={manualClass}
                              onChange={(e) => {
                                const val = e.target.value;
                                setManualClass(val);
                                if (val && manualFieldErrors.vehicleClass) {
                                  setManualFieldErrors((prev) => {
                                    const next = { ...prev };
                                    delete next.vehicleClass;
                                    return next;
                                  });
                                }
                              }}
                              aria-label="Manual vehicle class"
                              aria-invalid={Boolean(manualFieldErrors.vehicleClass)}
                              aria-describedby={
                                manualFieldErrors.vehicleClass ? 'manual-class-error' : undefined
                              }
                              data-testid="manual-class-select"
                              style={{
                                ...inputStyle,
                                borderColor: manualFieldErrors.vehicleClass
                                  ? theme.badgeWarnBorder
                                  : theme.borderStrong,
                              }}
                              className="w-full h-10 rounded-xs border px-2.5 text-xs"
                            >
                              <option value="">Vehicle class *</option>
                              {storefront.fitmentOptions.vehicleClasses.map((vc) => (
                                <option key={vc} value={vc}>
                                  {vc}
                                </option>
                              ))}
                            </select>
                            {manualFieldErrors.vehicleClass && (
                              <p
                                id="manual-class-error"
                                data-testid="manual-class-error"
                                role="alert"
                                style={{ color: theme.badgeWarnText }}
                                className="text-[11px] font-medium mt-1"
                              >
                                {manualFieldErrors.vehicleClass}
                              </p>
                            )}
                          </div>

                          <div className="sm:col-span-2 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-3">
                              <label
                                htmlFor="manual-vehicle-qty"
                                style={{ color: theme.textSecondary }}
                                className="text-[11px] font-mono-tech uppercase"
                              >
                                Vehicle qty *
                              </label>
                              <input
                                ref={manualQtyRef}
                                id="manual-vehicle-qty"
                                type="text"
                                inputMode="numeric"
                                aria-invalid={Boolean(manualFieldErrors.qty)}
                                aria-describedby={
                                  manualFieldErrors.qty ? 'manual-qty-error' : undefined
                                }
                                data-testid="manual-qty-input"
                                value={manualQtyDraft}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setManualQtyDraft(raw);
                                  const check = parsePositiveWholeNumber(raw, 'vehicle');
                                  setManualFieldErrors((prev) => {
                                    const next = { ...prev };
                                    if (check.valid) {
                                      delete next.qty;
                                    } else {
                                      next.qty = check.error;
                                    }
                                    return next;
                                  });
                                }}
                                style={{
                                  ...inputStyle,
                                  borderColor: manualFieldErrors.qty
                                    ? theme.badgeWarnBorder
                                    : theme.borderStrong,
                                }}
                                className="w-24 h-10 rounded-xs border px-2.5 text-xs font-mono-tech"
                              />
                              <button
                                type="submit"
                                data-testid="manual-add-submit-btn"
                                style={{ backgroundColor: theme.ctaBg, color: theme.ctaText }}
                                className="rounded-xs px-4 py-2 min-h-[36px] text-xs font-semibold cursor-pointer ml-auto"
                              >
                                Add vehicle group
                              </button>
                            </div>
                            {manualFieldErrors.qty && (
                              <p
                                id="manual-qty-error"
                                data-testid="manual-qty-error"
                                role="alert"
                                style={{ color: theme.badgeWarnText }}
                                className="text-[11px] font-medium"
                              >
                                {manualFieldErrors.qty}
                              </p>
                            )}
                          </div>
                        </div>
                      </form>
                    )}

                    {vehicleGroups.length === 0 ? (
                      <div
                        style={{
                          backgroundColor: theme.bgSurface,
                          borderColor: theme.borderStrong,
                          color: theme.textSecondary,
                        }}
                        className="border border-dashed p-4 text-xs"
                      >
                        No vehicle groups attached yet. Use the Vehicle Fitment finder or click
                        &ldquo;Add vehicle group manually&rdquo; above.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {vehicleGroups.map((group, idx) => {
                          const evalResult = evaluateStorefrontVehicleFitment(storefront.id, group, group.powerSource);
                          const badge = getFitmentBadgeStyles(evalResult.status, theme);
                          const countDraft =
                            groupCountDrafts[group.id] !== undefined
                              ? groupCountDrafts[group.id]
                              : String(group.vehicleCount);
                          const countErr = groupCountErrors[group.id];
                          const powerErr = groupPowerErrors[group.id];
                          const completenessErr = groupCompletenessErrors[group.id];

                          return (
                            <div
                              key={group.id}
                              data-testid={`vehicle-group-card-${idx}`}
                              style={{
                                backgroundColor: theme.bgSurface,
                                borderColor:
                                  countErr || powerErr || completenessErr
                                    ? theme.badgeWarnBorder
                                    : theme.border,
                              }}
                              className="border p-4 space-y-3"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="flex items-center gap-2 min-w-0">
                                  <Car style={{ color: infoColor }} className="w-4 h-4 shrink-0" aria-hidden="true" />
                                  <div className="min-w-0">
                                    <div className="text-sm font-semibold">
                                      {group.year} {group.make} {group.model}
                                    </div>
                                    <div
                                      style={{ color: theme.textMuted }}
                                      className="text-xs font-mono-tech"
                                    >
                                      {group.vehicleClass} · Group {idx + 1}
                                      {group.groupLabel?.trim() ? ` · ${group.groupLabel.trim()}` : ''}
                                    </div>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setGroupCountDrafts((prev) => {
                                      if (!(group.id in prev)) return prev;
                                      const next = { ...prev };
                                      delete next[group.id];
                                      return next;
                                    });
                                    setGroupCountErrors((prev) => {
                                      if (!(group.id in prev)) return prev;
                                      const next = { ...prev };
                                      delete next[group.id];
                                      return next;
                                    });
                                    setGroupPowerErrors((prev) => {
                                      if (!(group.id in prev)) return prev;
                                      const next = { ...prev };
                                      delete next[group.id];
                                      return next;
                                    });
                                    setGroupCompletenessErrors((prev) => {
                                      if (!(group.id in prev)) return prev;
                                      const next = { ...prev };
                                      delete next[group.id];
                                      return next;
                                    });
                                    onRemoveVehicleGroup(group.id);
                                  }}
                                  aria-label={`Remove vehicle group ${group.year} ${group.make} ${group.model}`}
                                  style={{ color: theme.textMuted }}
                                  className="inline-flex items-center justify-center w-9 h-9 -mr-1 -mt-1 cursor-pointer shrink-0"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>

                              {completenessErr && (
                                <p
                                  data-testid={`group-completeness-error-${idx}`}
                                  role="alert"
                                  style={{ color: theme.badgeWarnText }}
                                  className="text-xs font-medium"
                                >
                                  {completenessErr}
                                </p>
                              )}

                              <div
                                data-testid={`vehicle-group-status-${idx}`}
                                style={{
                                  backgroundColor: badge.bg,
                                  borderColor: badge.border,
                                  color: badge.text,
                                }}
                                className="inline-flex items-start gap-1.5 text-xs font-mono-tech px-2.5 py-1 border"
                              >
                                {evalResult.status === 'verified' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                ) : evalResult.status === 'requires-verification' ? (
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                ) : (
                                  <HelpCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                )}
                                <span>{evalResult.drawerBadgeText}</span>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                                <div className="sm:col-span-2">
                                  <label
                                    htmlFor={`group-label-${group.id}`}
                                    style={{ color: theme.textSecondary }}
                                    className="block text-[11px] font-mono-tech uppercase mb-1"
                                  >
                                    Deployment group label (optional)
                                  </label>
                                  <input
                                    id={`group-label-${group.id}`}
                                    type="text"
                                    value={group.groupLabel ?? ''}
                                    onChange={(e) =>
                                      onUpdateVehicleGroup(group.id, { groupLabel: e.target.value })
                                    }
                                    placeholder="e.g., Regional Fleet Group A"
                                    style={inputStyle}
                                    className="w-full h-10 rounded-xs border px-3 text-xs"
                                  />
                                </div>

                                <div>
                                  <label
                                    htmlFor={`group-count-${group.id}`}
                                    style={{ color: theme.textSecondary }}
                                    className="block text-[11px] font-mono-tech uppercase mb-1"
                                  >
                                    Number of vehicles *
                                  </label>
                                  <input
                                    ref={(el) => {
                                      groupCountRefs.current[group.id] = el;
                                    }}
                                    id={`group-count-${group.id}`}
                                    data-testid={`group-count-input-${idx}`}
                                    type="text"
                                    inputMode="numeric"
                                    aria-invalid={Boolean(countErr)}
                                    aria-describedby={
                                      countErr ? `group-count-error-${group.id}` : undefined
                                    }
                                    value={countDraft}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      setGroupCountDrafts((prev) => ({
                                        ...prev,
                                        [group.id]: raw,
                                      }));
                                      const check = parsePositiveWholeNumber(raw, 'vehicle');
                                      if (check.valid) {
                                        setGroupCountErrors((prev) => {
                                          if (!(group.id in prev)) return prev;
                                          const next = { ...prev };
                                          delete next[group.id];
                                          return next;
                                        });
                                        setStep1Error(null);
                                        if (check.value !== group.vehicleCount) {
                                          onUpdateVehicleGroup(group.id, {
                                            vehicleCount: check.value,
                                          });
                                        }
                                      } else {
                                        setGroupCountErrors((prev) => ({
                                          ...prev,
                                          [group.id]: check.error,
                                        }));
                                      }
                                    }}
                                    onBlur={() => {
                                      const raw =
                                        groupCountDrafts[group.id] !== undefined
                                          ? groupCountDrafts[group.id]
                                          : String(group.vehicleCount);
                                      const check = parsePositiveWholeNumber(raw, 'vehicle');
                                      if (check.valid) {
                                        if (check.value !== group.vehicleCount) {
                                          onUpdateVehicleGroup(group.id, {
                                            vehicleCount: check.value,
                                          });
                                        }
                                        setGroupCountDrafts((prev) => {
                                          if (!(group.id in prev)) return prev;
                                          const next = { ...prev };
                                          delete next[group.id];
                                          return next;
                                        });
                                        setGroupCountErrors((prev) => {
                                          if (!(group.id in prev)) return prev;
                                          const next = { ...prev };
                                          delete next[group.id];
                                          return next;
                                        });
                                      } else {
                                        setGroupCountErrors((prev) => ({
                                          ...prev,
                                          [group.id]: check.error,
                                        }));
                                      }
                                    }}
                                    style={{
                                      ...inputStyle,
                                      borderColor: countErr
                                        ? theme.badgeWarnBorder
                                        : theme.borderStrong,
                                    }}
                                    className="w-full h-10 rounded-xs border px-3 text-sm font-mono-tech"
                                  />
                                  {countErr && (
                                    <p
                                      id={`group-count-error-${group.id}`}
                                      data-testid={`group-count-error-${idx}`}
                                      role="alert"
                                      style={{ color: theme.badgeWarnText }}
                                      className="text-[11px] font-medium mt-1"
                                    >
                                      {countErr}
                                    </p>
                                  )}
                                </div>

                                <div>
                                  <label
                                    htmlFor={`group-power-${group.id}`}
                                    style={{ color: theme.textSecondary }}
                                    className="block text-[11px] font-mono-tech uppercase mb-1"
                                  >
                                    Vehicle power source *
                                  </label>
                                  <select
                                    ref={(el) => {
                                      groupPowerRefs.current[group.id] = el;
                                    }}
                                    id={`group-power-${group.id}`}
                                    data-testid={`power-source-select-${idx}`}
                                    aria-invalid={Boolean(powerErr)}
                                    aria-describedby={
                                      powerErr ? `group-power-error-${group.id}` : undefined
                                    }
                                    value={group.powerSource}
                                    onChange={(e) => {
                                      const nextPower = e.target.value as PowerSourceOption;
                                      onUpdateVehicleGroup(group.id, {
                                        powerSource: nextPower,
                                      });
                                      if (isValidPowerSourceValue(nextPower)) {
                                        setGroupPowerErrors((prev) => {
                                          if (!(group.id in prev)) return prev;
                                          const next = { ...prev };
                                          delete next[group.id];
                                          return next;
                                        });
                                        setStep1Error(null);
                                      }
                                    }}
                                    style={{
                                      ...inputStyle,
                                      borderColor: powerErr
                                        ? theme.badgeWarnBorder
                                        : theme.borderStrong,
                                    }}
                                    className="w-full h-10 rounded-xs border px-3 text-sm"
                                  >
                                    <option value="">Select power source...</option>
                                    {storefront.deploymentOptions.powerSources.map((opt) => (
                                      <option key={opt} value={opt}>
                                        {opt}
                                      </option>
                                    ))}
                                  </select>
                                  {powerErr && (
                                    <p
                                      id={`group-power-error-${group.id}`}
                                      data-testid={`group-power-error-${idx}`}
                                      role="alert"
                                      style={{ color: theme.badgeWarnText }}
                                      className="text-[11px] font-medium mt-1"
                                    >
                                      {powerErr}
                                    </p>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Storefront-Differentiated Deployment Questions */}
                  <div style={{ borderColor: theme.border }} className="border-t pt-5 space-y-4">
                    <h3
                      style={{ color: infoColor }}
                      className="text-xs font-mono-tech uppercase tracking-wider"
                    >
                      {storefront.id === 'northlink'
                        ? 'Telematics & Connectivity Parameters'
                        : storefront.id === 'voltdepot'
                          ? 'Depot Charging & Electrical Parameters'
                          : storefront.id === 'truenorth'
                            ? 'Upfitting Scope & Hub Parameters'
                            : 'Deployment Parameters'}
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label
                          htmlFor="deploy-install"
                          style={{ color: theme.textSecondary }}
                          className="block text-[11px] font-mono-tech uppercase mb-1"
                        >
                          {storefront.id === 'truenorth'
                            ? 'Installation requirement'
                            : 'Installation preference'}
                        </label>
                        <select
                          id="deploy-install"
                          value={deployment.installationPreference}
                          onChange={(e) =>
                            onUpdateDeployment({ installationPreference: e.target.value })
                          }
                          style={inputStyle}
                          className="w-full h-10 rounded-xs border px-2.5 text-xs"
                        >
                          {installOptions.map((pref) => (
                            <option key={pref} value={pref}>
                              {pref}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="deploy-fleet-size"
                          style={{ color: theme.textSecondary }}
                          className="block text-[11px] font-mono-tech uppercase mb-1"
                        >
                          Fleet size
                        </label>
                        <select
                          id="deploy-fleet-size"
                          value={deployment.fleetSize}
                          onChange={(e) => onUpdateDeployment({ fleetSize: e.target.value })}
                          style={inputStyle}
                          className="w-full h-10 rounded-xs border px-2.5 text-xs"
                        >
                          {fleetSizeOptions.map((band) => (
                            <option key={band} value={band}>
                              {band}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="deploy-timeline"
                          style={{ color: theme.textSecondary }}
                          className="block text-[11px] font-mono-tech uppercase mb-1"
                        >
                          Rollout timeline
                        </label>
                        <select
                          id="deploy-timeline"
                          value={deployment.rolloutTimeline}
                          onChange={(e) => onUpdateDeployment({ rolloutTimeline: e.target.value })}
                          style={inputStyle}
                          className="w-full h-10 rounded-xs border px-2.5 text-xs"
                        >
                          {storefront.deploymentOptions.rolloutTimelines.map((tl) => (
                            <option key={tl} value={tl}>
                              {tl}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {storefront.id === 'northlink' && storefront.northlinkOptions && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                        <div>
                          <label
                            htmlFor="deploy-nl-vehicles"
                            style={{ color: theme.textSecondary }}
                            className="block text-[11px] font-mono-tech uppercase mb-1"
                          >
                            Vehicle types
                          </label>
                          <select
                            id="deploy-nl-vehicles"
                            value={
                              deployment.vehicleTypes || storefront.northlinkOptions.vehicleTypes[0]
                            }
                            onChange={(e) => onUpdateDeployment({ vehicleTypes: e.target.value })}
                            style={inputStyle}
                            className="w-full h-10 rounded-xs border px-2.5 text-xs"
                          >
                            {storefront.northlinkOptions.vehicleTypes.map((vt) => (
                              <option key={vt} value={vt}>
                                {vt}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="deploy-nl-tracking"
                            style={{ color: theme.textSecondary }}
                            className="block text-[11px] font-mono-tech uppercase mb-1"
                          >
                            Tracking requirements
                          </label>
                          <select
                            id="deploy-nl-tracking"
                            value={
                              deployment.trackingRequirements ||
                              storefront.northlinkOptions.trackingRequirements[0]
                            }
                            onChange={(e) =>
                              onUpdateDeployment({ trackingRequirements: e.target.value })
                            }
                            style={inputStyle}
                            className="w-full h-10 rounded-xs border px-2.5 text-xs"
                          >
                            {storefront.northlinkOptions.trackingRequirements.map((tr) => (
                              <option key={tr} value={tr}>
                                {tr}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="deploy-nl-conn"
                            style={{ color: theme.textSecondary }}
                            className="block text-[11px] font-mono-tech uppercase mb-1"
                          >
                            Connectivity
                          </label>
                          <select
                            id="deploy-nl-conn"
                            value={
                              deployment.connectivityPreference ||
                              storefront.northlinkOptions.connectivityPreferences[0]
                            }
                            onChange={(e) =>
                              onUpdateDeployment({ connectivityPreference: e.target.value })
                            }
                            style={inputStyle}
                            className="w-full h-10 rounded-xs border px-2.5 text-xs"
                          >
                            {storefront.northlinkOptions.connectivityPreferences.map((cp) => (
                              <option key={cp} value={cp}>
                                {cp}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}

                    {storefront.id === 'voltdepot' && storefront.chargingOptions && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div>
                          <label
                            htmlFor="deploy-charging-type"
                            style={{ color: theme.textSecondary }}
                            className="block text-[11px] font-mono-tech uppercase mb-1"
                          >
                            Charging requirements
                          </label>
                          <select
                            id="deploy-charging-type"
                            value={
                              deployment.chargingType || storefront.chargingOptions.chargingTypes[0]
                            }
                            onChange={(e) => onUpdateDeployment({ chargingType: e.target.value })}
                            style={inputStyle}
                            className="w-full h-10 rounded-xs border px-2.5 text-xs"
                          >
                            {storefront.chargingOptions.chargingTypes.map((ct) => (
                              <option key={ct} value={ct}>
                                {ct}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="deploy-charging-bays"
                            style={{ color: theme.textSecondary }}
                            className="block text-[11px] font-mono-tech uppercase mb-1"
                          >
                            Number of charging bays
                          </label>
                          <select
                            id="deploy-charging-bays"
                            value={
                              deployment.chargingBays || storefront.chargingOptions.chargingBays[0]
                            }
                            onChange={(e) => onUpdateDeployment({ chargingBays: e.target.value })}
                            style={inputStyle}
                            className="w-full h-10 rounded-xs border px-2.5 text-xs"
                          >
                            {storefront.chargingOptions.chargingBays.map((cb) => (
                              <option key={cb} value={cb}>
                                {cb}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="deploy-site-conditions"
                            style={{ color: theme.textSecondary }}
                            className="block text-[11px] font-mono-tech uppercase mb-1"
                          >
                            Site conditions
                          </label>
                          <select
                            id="deploy-site-conditions"
                            value={
                              deployment.siteConditions ||
                              storefront.chargingOptions.siteConditions[0]
                            }
                            onChange={(e) => onUpdateDeployment({ siteConditions: e.target.value })}
                            style={inputStyle}
                            className="w-full h-10 rounded-xs border px-2.5 text-xs"
                          >
                            {storefront.chargingOptions.siteConditions.map((sc) => (
                              <option key={sc} value={sc}>
                                {sc}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="deploy-electrical-service"
                            style={{ color: theme.textSecondary }}
                            className="block text-[11px] font-mono-tech uppercase mb-1"
                          >
                            Electrical requirements
                          </label>
                          <select
                            id="deploy-electrical-service"
                            value={
                              deployment.electricalService ||
                              storefront.chargingOptions.electricalServices[0]
                            }
                            onChange={(e) =>
                              onUpdateDeployment({ electricalService: e.target.value })
                            }
                            style={inputStyle}
                            className="w-full h-10 rounded-xs border px-2.5 text-xs"
                          >
                            {storefront.chargingOptions.electricalServices.map((es) => (
                              <option key={es} value={es}>
                                {es}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-2">
                          <label
                            htmlFor="deploy-site-region"
                            style={{ color: theme.textSecondary }}
                            className="block text-[11px] font-mono-tech uppercase mb-1"
                          >
                            Depot region
                          </label>
                          <select
                            id="deploy-site-region"
                            value={deployment.siteLocation || storefront.chargingOptions.regions[0]}
                            onChange={(e) => onUpdateDeployment({ siteLocation: e.target.value })}
                            style={inputStyle}
                            className="w-full h-10 rounded-xs border px-2.5 text-xs"
                          >
                            {storefront.chargingOptions.regions.map((reg) => (
                              <option key={reg} value={reg}>
                                {reg}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}

                    {storefront.id === 'truenorth' && storefront.upfitLocations && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                        <div>
                          <label
                            htmlFor="deploy-upfit-location"
                            style={{ color: theme.textSecondary }}
                            className="block text-[11px] font-mono-tech uppercase mb-1"
                          >
                            {upfitHubConfigPending
                              ? 'Upfitting hub (sample scenario)'
                              : 'Upfitting hub location'}
                          </label>
                          <select
                            id="deploy-upfit-location"
                            aria-describedby={
                              upfitHubConfigPending ? 'deploy-upfit-location-note' : undefined
                            }
                            value={deployment.upfitLocation || storefront.upfitLocations[0]}
                            onChange={(e) => onUpdateDeployment({ upfitLocation: e.target.value })}
                            style={inputStyle}
                            className="w-full h-10 rounded-xs border px-2.5 text-xs"
                          >
                            {storefront.upfitLocations.map((loc) => (
                              <option key={loc} value={loc}>
                                {loc}
                              </option>
                            ))}
                          </select>
                          {upfitHubConfigPending && (
                            <p
                              id="deploy-upfit-location-note"
                              data-testid="drawer-upfit-hub-sample-label"
                              style={{ color: theme.badgeWarnText }}
                              className="text-[11px] font-mono-tech mt-1 leading-snug"
                            >
                              Sample scenario options only — supplier hub configuration pending.
                            </p>
                          )}
                        </div>

                        {storefront.upfitWorkflowOptions && (
                          <>
                            <div>
                              <label
                                htmlFor="deploy-tn-use"
                                style={{ color: theme.textSecondary }}
                                className="block text-[11px] font-mono-tech uppercase mb-1"
                              >
                                Vehicle use / trade
                              </label>
                              <select
                                id="deploy-tn-use"
                                value={
                                  deployment.vehicleUse ||
                                  storefront.upfitWorkflowOptions.vehicleUses[0]
                                }
                                onChange={(e) => onUpdateDeployment({ vehicleUse: e.target.value })}
                                style={inputStyle}
                                className="w-full h-10 rounded-xs border px-2.5 text-xs"
                              >
                                {storefront.upfitWorkflowOptions.vehicleUses.map((vu) => (
                                  <option key={vu} value={vu}>
                                    {vu}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div>
                              <label
                                htmlFor="deploy-tn-equip"
                                style={{ color: theme.textSecondary }}
                                className="block text-[11px] font-mono-tech uppercase mb-1"
                              >
                                Required equipment
                              </label>
                              <select
                                id="deploy-tn-equip"
                                value={
                                  deployment.requiredEquipment ||
                                  storefront.upfitWorkflowOptions.requiredEquipment[0]
                                }
                                onChange={(e) =>
                                  onUpdateDeployment({ requiredEquipment: e.target.value })
                                }
                                style={inputStyle}
                                className="w-full h-10 rounded-xs border px-2.5 text-xs"
                              >
                                {storefront.upfitWorkflowOptions.requiredEquipment.map((eq) => (
                                  <option key={eq} value={eq}>
                                    {eq}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="deploy-equipment-notes"
                        style={{ color: theme.textSecondary }}
                        className="block text-[11px] font-mono-tech uppercase mb-1"
                      >
                        Additional equipment or accessory notes (optional)
                      </label>
                      <textarea
                        id="deploy-equipment-notes"
                        rows={2}
                        value={deployment.additionalEquipmentNotes ?? ''}
                        onChange={(e) =>
                          onUpdateDeployment({ additionalEquipmentNotes: e.target.value })
                        }
                        placeholder="Specify custom mounting brackets, harness pinouts, telematics sensors, or multi-depot split requirements..."
                        style={inputStyle}
                        className="w-full rounded-xs border px-3 py-2 text-xs leading-relaxed scroll-my-6"
                      />
                    </div>
                  </div>

                  {step1Error && (
                    <div
                      role="alert"
                      style={{
                        backgroundColor: theme.badgeWarnBg,
                        borderColor: theme.badgeWarnBorder,
                        color: theme.badgeWarnText,
                      }}
                      className="border p-3 text-xs"
                    >
                      {step1Error}
                    </div>
                  )}
                </div>
              )}

              {/* STEP 02 OF 03: CONTACT */}
              {currentStep === 2 && (
                <form
                  id="step-2-contact-form"
                  noValidate
                  onSubmit={handleStep2Continue}
                  className="space-y-5"
                  data-testid="drawer-step-2"
                >
                  <p style={{ color: theme.textSecondary }} className="text-sm">
                    Provide your fleet procurement contact details to submit the {storefront.brandName} RFQ.
                  </p>

                  <div className="hidden" aria-hidden="true">
                    <label htmlFor="rfq-company-website">Leave this field empty</label>
                    <input
                      id="rfq-company-website"
                      name="companyWebsite"
                      type="text"
                      tabIndex={-1}
                      autoComplete="off"
                      value={honeypotValue}
                      onChange={(e) => setHoneypotValue(e.target.value)}
                    />
                  </div>

                  <div className="space-y-4">
                    <div>
                      <label
                        htmlFor="contact-full-name"
                        style={{ color: theme.textSecondary }}
                        className="block text-xs font-mono-tech uppercase mb-1.5"
                      >
                        Full name *
                      </label>
                      <input
                        ref={contactNameRef}
                        id="contact-full-name"
                        type="text"
                        aria-required="true"
                        aria-invalid={Boolean(step2FieldErrors.fullName)}
                        aria-describedby={
                          step2FieldErrors.fullName ? 'contact-full-name-error' : undefined
                        }
                        value={contact.fullName}
                        onChange={(e) => handleContactFieldChange('fullName', e.target.value)}
                        onBlur={(e) => handleContactFieldBlur('fullName', e.target.value)}
                        placeholder="e.g., First & Last Name"
                        style={{
                          ...inputStyle,
                          borderColor: step2FieldErrors.fullName
                            ? theme.badgeWarnBorder
                            : theme.borderStrong,
                        }}
                        className="w-full h-11 rounded-xs border px-3.5 text-sm scroll-my-6"
                      />
                      {step2FieldErrors.fullName && (
                        <p
                          id="contact-full-name-error"
                          data-testid="error-contact-fullName"
                          role="alert"
                          style={{ color: theme.badgeWarnText }}
                          className="text-xs font-medium mt-1.5"
                        >
                          {step2FieldErrors.fullName}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="contact-company"
                        style={{ color: theme.textSecondary }}
                        className="block text-xs font-mono-tech uppercase mb-1.5"
                      >
                        Company name *
                      </label>
                      <input
                        ref={contactCompanyRef}
                        id="contact-company"
                        type="text"
                        aria-required="true"
                        aria-invalid={Boolean(step2FieldErrors.companyName)}
                        aria-describedby={
                          step2FieldErrors.companyName ? 'contact-company-error' : undefined
                        }
                        value={contact.companyName}
                        onChange={(e) => handleContactFieldChange('companyName', e.target.value)}
                        onBlur={(e) => handleContactFieldBlur('companyName', e.target.value)}
                        placeholder="e.g., Example Fleet Company"
                        style={{
                          ...inputStyle,
                          borderColor: step2FieldErrors.companyName
                            ? theme.badgeWarnBorder
                            : theme.borderStrong,
                        }}
                        className="w-full h-11 rounded-xs border px-3.5 text-sm scroll-my-6"
                      />
                      {step2FieldErrors.companyName && (
                        <p
                          id="contact-company-error"
                          data-testid="error-contact-companyName"
                          role="alert"
                          style={{ color: theme.badgeWarnText }}
                          className="text-xs font-medium mt-1.5"
                        >
                          {step2FieldErrors.companyName}
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label
                          htmlFor="contact-email"
                          style={{ color: theme.textSecondary }}
                          className="block text-xs font-mono-tech uppercase mb-1.5"
                        >
                          Work email *
                        </label>
                        <input
                          ref={contactEmailRef}
                          id="contact-email"
                          type="email"
                          aria-required="true"
                          aria-invalid={Boolean(step2FieldErrors.workEmail)}
                          aria-describedby={
                            step2FieldErrors.workEmail ? 'contact-email-error' : undefined
                          }
                          value={contact.workEmail}
                          onChange={(e) => handleContactFieldChange('workEmail', e.target.value)}
                          onBlur={(e) => handleContactFieldBlur('workEmail', e.target.value)}
                          placeholder="e.g., name@example.com"
                          style={{
                            ...inputStyle,
                            borderColor: step2FieldErrors.workEmail
                              ? theme.badgeWarnBorder
                              : theme.borderStrong,
                          }}
                          className="w-full h-11 rounded-xs border px-3.5 text-sm scroll-my-6"
                        />
                        {step2FieldErrors.workEmail && (
                          <p
                            id="contact-email-error"
                            data-testid="error-contact-workEmail"
                            role="alert"
                            style={{ color: theme.badgeWarnText }}
                            className="text-xs font-medium mt-1.5"
                          >
                            {step2FieldErrors.workEmail}
                          </p>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="contact-phone"
                          style={{ color: theme.textSecondary }}
                          className="block text-xs font-mono-tech uppercase mb-1.5"
                        >
                          Phone *
                        </label>
                        <input
                          ref={contactPhoneRef}
                          id="contact-phone"
                          type="tel"
                          aria-required="true"
                          aria-invalid={Boolean(step2FieldErrors.phone)}
                          aria-describedby={
                            step2FieldErrors.phone ? 'contact-phone-error' : undefined
                          }
                          value={contact.phone}
                          onChange={(e) => handleContactFieldChange('phone', e.target.value)}
                          onBlur={(e) => handleContactFieldBlur('phone', e.target.value)}
                          placeholder="e.g., +1 (555) 010-0100"
                          style={{
                            ...inputStyle,
                            borderColor: step2FieldErrors.phone
                              ? theme.badgeWarnBorder
                              : theme.borderStrong,
                          }}
                          className="w-full h-11 rounded-xs border px-3.5 text-sm scroll-my-6"
                        />
                        {step2FieldErrors.phone && (
                          <p
                            id="contact-phone-error"
                            data-testid="error-contact-phone"
                            role="alert"
                            style={{ color: theme.badgeWarnText }}
                            className="text-xs font-medium mt-1.5"
                          >
                            {step2FieldErrors.phone}
                          </p>
                        )}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="contact-region"
                        style={{ color: theme.textSecondary }}
                        className="block text-xs font-mono-tech uppercase mb-1.5"
                      >
                        Province or region (optional)
                      </label>
                      <select
                        id="contact-region"
                        value={contact.provinceOrRegion ?? ''}
                        onChange={(e) => onUpdateContact({ provinceOrRegion: e.target.value })}
                        style={inputStyle}
                        className="w-full h-11 rounded-xs border px-3.5 text-sm scroll-my-6"
                      >
                        <option value="">Select province or region...</option>
                        {storefront.deploymentOptions.provincesAndRegions.map((reg) => (
                          <option key={reg} value={reg}>
                            {reg}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="contact-project-notes"
                        style={{ color: theme.textSecondary }}
                        className="block text-xs font-mono-tech uppercase mb-1.5"
                      >
                        Additional project information (optional)
                      </label>
                      <textarea
                        id="contact-project-notes"
                        rows={3}
                        value={contact.projectNotes ?? ''}
                        onChange={(e) => onUpdateContact({ projectNotes: e.target.value })}
                        placeholder="Delivery sites, fleet rollout windows, PO requirements, or installer coordination notes..."
                        style={inputStyle}
                        className="w-full rounded-xs border px-3.5 py-2.5 text-sm leading-relaxed scroll-my-6"
                      />
                    </div>
                  </div>

                  {step2Error && (
                    <div
                      id="step2-contact-error"
                      data-testid="step2-contact-error"
                      role="alert"
                      style={{
                        backgroundColor: theme.badgeWarnBg,
                        borderColor: theme.badgeWarnBorder,
                        color: theme.badgeWarnText,
                      }}
                      className="border p-3 text-xs"
                    >
                      {step2Error}
                    </div>
                  )}
                </form>
              )}

              {/* STEP 03 OF 03: REVIEW & SUBMIT */}
              {currentStep === 3 && (
                <div className="space-y-6" data-testid="drawer-step-3">
                  {/* (01) Hardware */}
                  <div
                    style={{
                      backgroundColor: theme.bgSurface,
                      borderColor: theme.border,
                    }}
                    className="border p-4 space-y-3"
                  >
                    <div
                      style={{ color: infoColor }}
                      className="text-xs font-mono-tech uppercase tracking-wider"
                    >
                      (01) Hardware
                    </div>

                    {lineItems.length === 0 ? (
                      <p style={{ color: theme.textSecondary }} className="text-xs">
                        No hardware line items selected.
                      </p>
                    ) : (
                      <div className="divide-y" style={{ borderColor: theme.border }}>
                        {lineItems.map((item) => {
                          const product = getProductBySkuForStorefront(storefront.id, item.sku);
                          if (!product) return null;
                          const tier = getTierForQuantity(product, item.quantity);
                          const total =
                            tier.unitPrice !== null ? tier.unitPrice * item.quantity : null;
                          return (
                            <div
                              key={item.sku}
                              style={{ borderColor: theme.border }}
                              className="py-2.5 flex flex-wrap items-start justify-between gap-x-4 gap-y-1 text-xs"
                            >
                              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                                <div className="font-semibold">
                                  {product.sku} · {product.name}
                                </div>
                                <div
                                  style={{ color: theme.textSecondary }}
                                  className="font-mono-tech mt-0.5"
                                >
                                  Qty: {item.quantity} · Tier: {tier.label} ·{' '}
                                  {tier.unitPrice !== null
                                    ? `${formatCad(tier.unitPrice, storefront.currency)} / ${product.unitLabel}`
                                    : tier.formalQuoteText}
                                </div>
                              </div>
                              <div className="font-mono-tech font-semibold whitespace-nowrap shrink-0">
                                {total !== null ? formatCad(total, storefront.currency) : 'Formal quote'}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {installationRequested && (
                      <div
                        style={{ borderColor: theme.border, color: infoColor }}
                        className="border-t pt-2.5 text-xs"
                      >
                        + {storefront.installationAddonLabel}
                      </div>
                    )}

                    <div
                      style={{ borderColor: theme.border }}
                      className="border-t pt-3 flex flex-wrap items-center justify-between gap-2 text-sm font-mono-tech"
                    >
                      <span style={{ color: theme.textSecondary }}>
                        Estimated Tiered Hardware Subtotal
                      </span>
                      <span className="font-bold">
                        {formatCad(pricedSubtotal, storefront.currency)}
                        {hasFormalQuoteLine ? ' + formal quote items' : ''}
                      </span>
                    </div>
                  </div>

                  {/* (02) Vehicle Groups & Deployment */}
                  <div
                    style={{
                      backgroundColor: theme.bgSurface,
                      borderColor: theme.border,
                    }}
                    className="border p-4 space-y-3"
                  >
                    <div
                      style={{ color: infoColor }}
                      className="text-xs font-mono-tech uppercase tracking-wider"
                    >
                      (02) Vehicle Groups &amp; Deployment
                    </div>

                    {vehicleGroups.length === 0 ? (
                      <p style={{ color: theme.badgeWarnText }} className="text-xs">
                        No vehicle groups attached — fitment will be reviewed during intake.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {vehicleGroups.map((group) => {
                          const evalResult = evaluateStorefrontVehicleFitment(storefront.id, group, group.powerSource);
                          const badge = getFitmentBadgeStyles(evalResult.status, theme);
                          return (
                            <div
                              key={group.id}
                              style={{
                                backgroundColor: theme.bgCanvas,
                                borderColor: theme.border,
                              }}
                              className="border p-3 text-xs space-y-1.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold">
                                  {group.year} {group.make} {group.model} ({group.vehicleClass})
                                  {group.groupLabel?.trim() ? ` — ${group.groupLabel.trim()}` : ''}
                                </span>
                                <span
                                  style={{ color: theme.textSecondary }}
                                  className="font-mono-tech"
                                >
                                  {group.vehicleCount} vehicle{group.vehicleCount === 1 ? '' : 's'}
                                </span>
                              </div>
                              <div
                                style={{ color: theme.textSecondary }}
                                className="font-mono-tech"
                              >
                                Power source:{' '}
                                <span style={{ color: theme.textPrimary }}>{group.powerSource}</span>
                              </div>
                              <div
                                style={{ color: badge.text }}
                                className="inline-flex items-start gap-1.5 font-mono-tech text-[11px]"
                              >
                                {evalResult.status === 'verified' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                ) : evalResult.status === 'not-compatible' ? (
                                  <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                ) : (
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                )}
                                <span>{evalResult.drawerBadgeText}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div
                      style={{ borderColor: theme.border }}
                      className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t pt-3 text-xs"
                    >
                      <div>
                        <div style={{ color: theme.textMuted }}>
                          {storefront.id === 'truenorth'
                            ? 'Installation requirement'
                            : 'Installation preference'}
                        </div>
                        <div className="mt-0.5">{deployment.installationPreference}</div>
                      </div>
                      <div>
                        <div style={{ color: theme.textMuted }}>Fleet size</div>
                        <div className="mt-0.5">{deployment.fleetSize}</div>
                      </div>
                      <div>
                        <div style={{ color: theme.textMuted }}>Rollout timeline</div>
                        <div className="mt-0.5">{deployment.rolloutTimeline}</div>
                      </div>

                      {storefront.id === 'northlink' && storefront.northlinkOptions && (
                        <>
                          <div>
                            <div style={{ color: theme.textMuted }}>Vehicle types</div>
                            <div className="mt-0.5">
                              {deployment.vehicleTypes ||
                                storefront.northlinkOptions.vehicleTypes[0]}
                            </div>
                          </div>
                          <div>
                            <div style={{ color: theme.textMuted }}>Tracking requirements</div>
                            <div className="mt-0.5">
                              {deployment.trackingRequirements ||
                                storefront.northlinkOptions.trackingRequirements[0]}
                            </div>
                          </div>
                          <div>
                            <div style={{ color: theme.textMuted }}>Connectivity</div>
                            <div className="mt-0.5">
                              {deployment.connectivityPreference ||
                                storefront.northlinkOptions.connectivityPreferences[0]}
                            </div>
                          </div>
                        </>
                      )}

                      {storefront.id === 'voltdepot' && storefront.chargingOptions && (
                        <>
                          <div>
                            <div style={{ color: theme.textMuted }}>Charging requirements</div>
                            <div className="mt-0.5">
                              {deployment.chargingType ||
                                storefront.chargingOptions.chargingTypes[0]}
                            </div>
                          </div>
                          <div>
                            <div style={{ color: theme.textMuted }}>Charging bays</div>
                            <div className="mt-0.5">
                              {deployment.chargingBays || storefront.chargingOptions.chargingBays[0]}
                            </div>
                          </div>
                          <div>
                            <div style={{ color: theme.textMuted }}>Site conditions</div>
                            <div className="mt-0.5">
                              {deployment.siteConditions ||
                                storefront.chargingOptions.siteConditions[0]}
                            </div>
                          </div>
                          <div>
                            <div style={{ color: theme.textMuted }}>Electrical service</div>
                            <div className="mt-0.5">
                              {deployment.electricalService ||
                                storefront.chargingOptions.electricalServices[0]}
                            </div>
                          </div>
                          <div>
                            <div style={{ color: theme.textMuted }}>Depot region</div>
                            <div className="mt-0.5">
                              {deployment.siteLocation || storefront.chargingOptions.regions[0]}
                            </div>
                          </div>
                        </>
                      )}

                      {storefront.id === 'truenorth' && (
                        <>
                          <div>
                            <div style={{ color: theme.textMuted }}>
                              {upfitHubConfigPending
                                ? 'Upfitting hub (sample scenario)'
                                : 'Upfitting hub'}
                            </div>
                            <div className="mt-0.5">
                              {deployment.upfitLocation || storefront.upfitLocations?.[0]}
                              {upfitHubConfigPending ? ' (supplier hub pending)' : ''}
                            </div>
                          </div>
                          <div>
                            <div style={{ color: theme.textMuted }}>Vehicle use</div>
                            <div className="mt-0.5">
                              {deployment.vehicleUse ||
                                storefront.upfitWorkflowOptions?.vehicleUses[0]}
                            </div>
                          </div>
                          <div>
                            <div style={{ color: theme.textMuted }}>Required equipment</div>
                            <div className="mt-0.5">
                              {deployment.requiredEquipment ||
                                storefront.upfitWorkflowOptions?.requiredEquipment[0]}
                            </div>
                          </div>
                        </>
                      )}
                    </div>

                    {deployment.additionalEquipmentNotes?.trim() && (
                      <div
                        style={{ borderColor: theme.border }}
                        className="border-t pt-2.5 text-xs"
                      >
                        <div style={{ color: theme.textMuted }}>
                          Additional equipment / accessory notes
                        </div>
                        <div className="mt-0.5">{deployment.additionalEquipmentNotes.trim()}</div>
                      </div>
                    )}
                  </div>

                  {/* (03) Contact Details */}
                  <div
                    style={{
                      backgroundColor: theme.bgSurface,
                      borderColor: theme.border,
                    }}
                    className="border p-4 space-y-2"
                  >
                    <div
                      style={{ color: infoColor }}
                      className="text-xs font-mono-tech uppercase tracking-wider"
                    >
                      (03) Contact Details
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <span style={{ color: theme.textMuted }}>Full name: </span>
                        <span>{contact.fullName}</span>
                      </div>
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <span style={{ color: theme.textMuted }}>Company: </span>
                        <span>{contact.companyName}</span>
                      </div>
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <span style={{ color: theme.textMuted }}>Work email: </span>
                        <span>{contact.workEmail}</span>
                      </div>
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <span style={{ color: theme.textMuted }}>Phone: </span>
                        <span>{contact.phone}</span>
                      </div>
                      {contact.provinceOrRegion?.trim() && (
                        <div className="sm:col-span-2 min-w-0 [overflow-wrap:anywhere]">
                          <span style={{ color: theme.textMuted }}>Province / Region: </span>
                          <span>{contact.provinceOrRegion.trim()}</span>
                        </div>
                      )}
                      {contact.projectNotes?.trim() && (
                        <div className="sm:col-span-2 min-w-0 [overflow-wrap:anywhere]">
                          <span style={{ color: theme.textMuted }}>Project information: </span>
                          <span>{contact.projectNotes.trim()}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Policy Links */}
                  <div
                    style={{
                      backgroundColor: theme.bgElevated,
                      borderColor: theme.border,
                    }}
                    className="border p-4 space-y-2"
                  >
                    <div
                      style={{ color: theme.textSecondary }}
                      className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech uppercase tracking-wider"
                    >
                      <ShieldCheck style={{ color: infoColor }} className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {drawerSupplierReadiness.isPilotReady
                          ? 'Buyer Policies'
                          : drawerSupplierReadiness.isControlledTest
                            ? 'Buyer Policies (TEST RFQs Only — Prototype)'
                            : 'Buyer Policies (Demo Placeholders)'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      {storefront.policies.map((pol) => (
                        <button
                          key={pol.id}
                          type="button"
                          onClick={() => onOpenPolicy(pol)}
                          style={{ color: infoColor }}
                          className="inline-flex items-center py-1.5 min-h-[36px] hover:underline underline-offset-4 cursor-pointer"
                        >
                          {pol.title}
                        </button>
                      ))}
                    </div>
                  </div>

                  {submitError && (
                    <div
                      role="alert"
                      data-testid="rfq-submit-error"
                      style={{
                        backgroundColor: theme.badgeWarnBg,
                        borderColor: theme.badgeWarnBorder,
                        color: theme.badgeWarnText,
                      }}
                      className="border p-3.5 text-xs leading-relaxed space-y-2.5"
                    >
                      <p className="break-words">{submitError}</p>
                      {submitErrorProof && (
                        <ul
                          data-testid="rfq-error-delivery-evidence"
                          style={{
                            backgroundColor: theme.bgSurface,
                            borderColor: theme.border,
                            color: theme.textPrimary,
                          }}
                          className="border p-2.5 space-y-1.5 text-[11px]"
                        >
                          <li className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold">Frontend confirmation</span>
                            <span className="font-mono-tech uppercase">
                              {submitErrorProof.frontendConfirmation?.allowedAfterServerConfirmation
                                ? 'Displayed'
                                : 'Not issued'}
                            </span>
                          </li>
                          <li className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold">Durable RFQ recording</span>
                            <span className="font-mono-tech uppercase">
                              {submitErrorProof.durableRecording?.confirmed
                                ? 'Recorded'
                                : 'Not recorded'}
                            </span>
                          </li>
                          <li className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold">Mail provider acceptance</span>
                            <span className="font-mono-tech uppercase">
                              {submitErrorProof.providerAcceptance?.confirmed
                                ? 'Accepted'
                                : submitErrorProof.providerAcceptance?.attempted
                                  ? 'Not accepted'
                                  : 'Not attempted'}
                            </span>
                          </li>
                          <li className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold">
                              {drawerSupplierReadiness.isControlledTest ||
                              submitErrorProof.mailboxReceipt?.status ===
                                'pending-screenshot-verification'
                                ? 'Test inbox receipt'
                                : 'Mailbox receipt'}
                            </span>
                            <span className="font-mono-tech uppercase">
                              {drawerSupplierReadiness.isControlledTest ||
                              submitErrorProof.mailboxReceipt?.status ===
                                'pending-screenshot-verification'
                                ? submitErrorProof.providerAcceptance?.confirmed
                                  ? 'Pending screenshot verification'
                                  : 'Not verified'
                                : 'Not verified'}
                            </span>
                          </li>
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Drawer Footer Controls */}
        {!submittedRecord && (
          <div
            style={{
              backgroundColor: theme.bgSurface,
              borderColor: theme.border,
            }}
            className="border-t px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3"
          >
            {currentStep === 1 && (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  style={{ color: theme.textSecondary }}
                  className="py-2 min-h-[36px] text-xs font-medium cursor-pointer"
                >
                  Continue browsing
                </button>
                <button
                  type="button"
                  onClick={handleStep1Continue}
                  data-testid="step1-continue-btn"
                  style={{ backgroundColor: theme.ctaBg, color: theme.ctaText }}
                  className="inline-flex items-center justify-center gap-2 rounded-xs px-5 py-2.5 min-h-[40px] text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <span>Continue to Contact</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </>
            )}

            {currentStep === 2 && (
              <>
                <button
                  type="button"
                  onClick={() => onSetStep(1)}
                  style={{ color: theme.textSecondary }}
                  className="inline-flex items-center gap-1.5 py-2 min-h-[36px] text-xs font-medium cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Back to Deployment</span>
                </button>
                <button
                  type="submit"
                  form="step-2-contact-form"
                  data-testid="step2-continue-btn"
                  style={{ backgroundColor: theme.ctaBg, color: theme.ctaText }}
                  className="inline-flex items-center justify-center gap-2 rounded-xs px-5 py-2.5 min-h-[40px] text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <span>Review RFQ</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </>
            )}

            {currentStep === 3 && (
              <>
                <button
                  type="button"
                  onClick={() => onSetStep(2)}
                  disabled={isSubmitting}
                  style={{ color: theme.textSecondary }}
                  className="inline-flex items-center gap-1.5 py-2 min-h-[36px] text-xs font-medium cursor-pointer disabled:opacity-40"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Edit Contact</span>
                </button>
                <button
                  type="button"
                  onClick={handleSubmitRfq}
                  disabled={isSubmitting}
                  aria-busy={isSubmitting}
                  data-testid="submit-rfq-btn"
                  style={{ backgroundColor: theme.ctaBg, color: theme.ctaText }}
                  className="inline-flex items-center justify-center gap-2 rounded-xs px-6 py-2.5 min-h-[40px] text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
                >
                  <span>{isSubmitting ? 'Submitting...' : 'Submit Quotation Request'}</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

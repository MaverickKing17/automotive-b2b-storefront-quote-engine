import { lazy, Suspense, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  getTierForQuantity,
  type CatalogProduct,
  type PolicyItem,
} from './data/clientConfig';
import {
  getProductBySkuForStorefront,
  getStorefrontForMode,
  STOREFRONTS,
  STOREFRONT_ORDER,
  type StorefrontId,
} from './data/storefronts';
import type {
  CheckedVehicleSelection,
  ContactDetails,
  DeploymentAnswers,
  PersistedQuoteState,
  SubmittedRfqRecord,
  VehicleGroup,
  VehicleSelection,
} from './types/quote';
import { StorefrontSwitcher } from './components/StorefrontSwitcher';
import { Header } from './components/Header';
import { HeroSection } from './components/HeroSection';
import { CategoryShowcase } from './components/CategoryShowcase';
import { HardwareCatalog } from './components/HardwareCatalog';
import { ProcessSection } from './components/ProcessSection';
import { SpecAssistSection } from './components/SpecAssistSection';
import { PoliciesSection } from './components/PoliciesSection';
import { Footer } from './components/Footer';

const ProductSpecsModal = lazy(() =>
  import('./components/ProductSpecsModal').then((m) => ({ default: m.ProductSpecsModal }))
);
const PolicyModal = lazy(() =>
  import('./components/PolicyModal').then((m) => ({ default: m.PolicyModal }))
);
const QuoteDrawer = lazy(() =>
  import('./components/QuoteDrawer').then((m) => ({ default: m.QuoteDrawer }))
);

type StorefrontModePreference = 'auto' | 'demo' | 'controlled-test';

const getStorageKey = (storefrontId: StorefrontId, controlledTestActive = false) =>
  storefrontId === 'astrateq'
    ? controlledTestActive
      ? 'astrateq_fleet_quote_v1_controlled_test'
      : 'astrateq_fleet_quote_v1'
    : `astrateq_fleet_quote_v1_${storefrontId}`;

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;

function generateDraftIdempotencyKey(
  storefrontId: StorefrontId,
  controlledTestActive = false
): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const prefix =
    storefrontId === 'astrateq' && controlledTestActive ? 'astrateq-test' : storefrontId;
  return `rfq-draft-${prefix}-${rand}`;
}

const createInitialQuoteState = (
  storefrontId: StorefrontId,
  controlledTestActive = false
): PersistedQuoteState => {
  const cfg = STOREFRONTS[storefrontId];
  return {
    idempotencyKey: generateDraftIdempotencyKey(storefrontId, controlledTestActive),
    lineItems: [],
    vehicleGroups: [],
    checkedVehicle: null,
    installationRequested: false,
    deployment: {
      installationPreference:
        storefrontId === 'truenorth' && cfg.upfitWorkflowOptions
          ? cfg.upfitWorkflowOptions.installationRequirements[0]
          : cfg.deploymentOptions.installationPreferences[0],
      fleetSize:
        storefrontId === 'northlink' && cfg.northlinkOptions
          ? cfg.northlinkOptions.fleetSizes[1]
          : storefrontId === 'voltdepot' && cfg.chargingOptions
            ? cfg.chargingOptions.fleetSizes[1]
            : cfg.deploymentOptions.fleetSizes[0],
      rolloutTimeline: cfg.deploymentOptions.rolloutTimelines[0],
      additionalEquipmentNotes: '',
      vehicleTypes: cfg.northlinkOptions?.vehicleTypes[0],
      trackingRequirements: cfg.northlinkOptions?.trackingRequirements[0],
      connectivityPreference: cfg.northlinkOptions?.connectivityPreferences[0],
      chargingType: cfg.chargingOptions?.chargingTypes[0],
      chargingBays: cfg.chargingOptions?.chargingBays[0],
      siteConditions: cfg.chargingOptions?.siteConditions[0],
      electricalService: cfg.chargingOptions?.electricalServices[0],
      siteLocation: cfg.chargingOptions?.regions[0],
      vehicleUse: cfg.upfitWorkflowOptions?.vehicleUses[0],
      requiredEquipment: cfg.upfitWorkflowOptions?.requiredEquipment[0],
      upfitLocation: cfg.upfitLocations?.[0],
    },
    contact: {
      fullName: '',
      companyName: '',
      workEmail: '',
      phone: '',
      provinceOrRegion: '',
      projectNotes: '',
    },
    currentStep: 1,
    submittedRecord: null,
  };
};

function isValidSubmittedRecord(record: unknown): record is SubmittedRfqRecord {
  if (!record || typeof record !== 'object') return false;
  const r = record as Partial<SubmittedRfqRecord>;
  return (
    (r.mode === 'demo-intake' ||
      r.mode === 'backend-api' ||
      r.mode === 'email-routed' ||
      r.mode === 'webhook') &&
    typeof r.idempotencyKey === 'string' &&
    typeof r.submittedAt === 'string' &&
    typeof r.deliveryStatus === 'string' &&
    typeof r.externalDeliveryConfigured === 'boolean' &&
    typeof r.payload === 'object' &&
    r.payload !== null
  );
}

function loadQuoteState(
  storefrontId: StorefrontId,
  controlledTestActive = false
): PersistedQuoteState {
  try {
    const raw = window.localStorage.getItem(getStorageKey(storefrontId, controlledTestActive));
    const defaults = createInitialQuoteState(storefrontId, controlledTestActive);
    if (!raw) return defaults;
    const cfg = STOREFRONTS[storefrontId];
    const parsed = JSON.parse(raw) as Partial<PersistedQuoteState>;
    const mergedDeployment = { ...defaults.deployment, ...(parsed.deployment ?? {}) };
    const allowedFleetSizes =
      storefrontId === 'northlink' && cfg.northlinkOptions
        ? cfg.northlinkOptions.fleetSizes
        : storefrontId === 'voltdepot' && cfg.chargingOptions
          ? cfg.chargingOptions.fleetSizes
          : cfg.deploymentOptions.fleetSizes;
    if (!allowedFleetSizes.includes(mergedDeployment.fleetSize)) {
      mergedDeployment.fleetSize = defaults.deployment.fleetSize;
    }
    const allowedInstallPrefs =
      storefrontId === 'truenorth' && cfg.upfitWorkflowOptions
        ? cfg.upfitWorkflowOptions.installationRequirements
        : cfg.deploymentOptions.installationPreferences;
    if (!allowedInstallPrefs.includes(mergedDeployment.installationPreference)) {
      mergedDeployment.installationPreference = defaults.deployment.installationPreference;
    }
    if (!cfg.deploymentOptions.rolloutTimelines.includes(mergedDeployment.rolloutTimeline)) {
      mergedDeployment.rolloutTimeline = defaults.deployment.rolloutTimeline;
    }
    const validSkus = new Set(cfg.products.map((p) => p.sku));
    const filteredLineItems = Array.isArray(parsed.lineItems)
      ? parsed.lineItems.filter(
          (item) =>
            item &&
            typeof item.sku === 'string' &&
            validSkus.has(item.sku) &&
            typeof item.quantity === 'number' &&
            item.quantity >= 1
        )
      : defaults.lineItems;
    const filteredVehicleGroups: VehicleGroup[] = Array.isArray(parsed.vehicleGroups)
      ? parsed.vehicleGroups
          .filter(
            (g): g is VehicleGroup =>
              Boolean(
                g &&
                  typeof g.id === 'string' &&
                  typeof g.year === 'string' &&
                  typeof g.make === 'string' &&
                  typeof g.model === 'string' &&
                  typeof g.vehicleClass === 'string' &&
                  typeof g.vehicleCount === 'number' &&
                  g.vehicleCount >= 1
              )
          )
          .map((g) => ({
            ...g,
            powerSource: typeof g.powerSource === 'string' ? g.powerSource : '',
            addedFrom: g.addedFrom === 'manual' ? 'manual' : 'finder',
          }))
      : defaults.vehicleGroups;
    const persistedKey =
      typeof parsed.idempotencyKey === 'string' && IDEMPOTENCY_KEY_RE.test(parsed.idempotencyKey.trim())
        ? parsed.idempotencyKey.trim()
        : defaults.idempotencyKey;
    const submittedMatchesStorefront =
      isValidSubmittedRecord(parsed.submittedRecord) &&
      parsed.submittedRecord.payload?.storefrontId === storefrontId;
    const rawChecked = parsed.checkedVehicle;
    let validatedCheckedVehicle: CheckedVehicleSelection | null = null;
    if (
      rawChecked &&
      typeof rawChecked === 'object' &&
      typeof rawChecked.year === 'string' &&
      typeof rawChecked.make === 'string' &&
      typeof rawChecked.model === 'string' &&
      typeof rawChecked.vehicleClass === 'string' &&
      cfg.fitmentOptions.years.includes(rawChecked.year) &&
      cfg.fitmentOptions.makes.includes(rawChecked.make) &&
      (cfg.fitmentOptions.modelsByMake[rawChecked.make] ?? cfg.fitmentOptions.allModelsFallback).includes(
        rawChecked.model
      ) &&
      cfg.fitmentOptions.vehicleClasses.includes(rawChecked.vehicleClass)
    ) {
      validatedCheckedVehicle = {
        year: rawChecked.year,
        make: rawChecked.make,
        model: rawChecked.model,
        vehicleClass: rawChecked.vehicleClass,
        powerSource:
          typeof rawChecked.powerSource === 'string' &&
          (rawChecked.powerSource === '' ||
            cfg.deploymentOptions.powerSources.includes(rawChecked.powerSource))
            ? rawChecked.powerSource
            : undefined,
      };
    }
    return {
      idempotencyKey: persistedKey,
      lineItems: filteredLineItems,
      vehicleGroups: filteredVehicleGroups,
      checkedVehicle: validatedCheckedVehicle,
      installationRequested: Boolean(parsed.installationRequested),
      deployment: mergedDeployment,
      contact: { ...defaults.contact, ...(parsed.contact ?? {}) },
      currentStep:
        parsed.currentStep === 1 || parsed.currentStep === 2 || parsed.currentStep === 3
          ? parsed.currentStep
          : 1,
      submittedRecord: submittedMatchesStorefront ? parsed.submittedRecord ?? null : null,
    };
  } catch {
    return createInitialQuoteState(storefrontId, controlledTestActive);
  }
}

function getStorefrontFromLocation(): StorefrontId {
  try {
    const params = new URLSearchParams(window.location.search);
    const storeParam = params.get('store') as StorefrontId | null;
    if (storeParam && STOREFRONT_ORDER.includes(storeParam)) {
      return storeParam;
    }
    const hashValue = window.location.hash.replace(/^#\/?/, '').toLowerCase() as StorefrontId;
    if (hashValue && STOREFRONT_ORDER.includes(hashValue)) {
      return hashValue;
    }
  } catch {
    // Ignore URL parsing errors
  }
  return 'astrateq';
}

function getModePreferenceFromLocation(): StorefrontModePreference {
  try {
    const params = new URLSearchParams(window.location.search);
    const modeParam = params.get('mode')?.trim().toLowerCase();
    if (!modeParam) return 'auto';
    if (modeParam === 'controlled-test') return 'controlled-test';
    if (modeParam === 'demo') return 'demo';
    // Any unsupported mode query param (e.g. pilot-ready) falls back cleanly to Public Demo Mode
    return 'demo';
  } catch {
    return 'auto';
  }
}

export default function App() {
  const initialStorefrontId = getStorefrontFromLocation();
  const initialModePreference = getModePreferenceFromLocation();
  const initialControlledTestActive =
    initialStorefrontId === 'astrateq' && initialModePreference === 'controlled-test';

  const [storefrontId, setStorefrontId] = useState<StorefrontId>(initialStorefrontId);
  const [modePreference, setModePreference] =
    useState<StorefrontModePreference>(initialModePreference);
  const [serverControlledTestDefault, setServerControlledTestDefault] = useState<boolean>(false);
  const [serverReplayCheckAvailable, setServerReplayCheckAvailable] = useState<boolean>(false);
  const [serverPublicSupportPhone, setServerPublicSupportPhone] = useState<string | null>(null);

  const isControlledTestActive =
    storefrontId === 'astrateq' &&
    (modePreference === 'controlled-test' ||
      (modePreference === 'auto' && serverControlledTestDefault));

  const activeStorageKey = getStorageKey(storefrontId, isControlledTestActive);
  const loadedStorageKeyRef = useRef<string>(activeStorageKey);

  const [quoteState, setQuoteState] = useState<PersistedQuoteState>(() =>
    loadQuoteState(initialStorefrontId, initialControlledTestActive)
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>(
    () => STOREFRONTS[initialStorefrontId].defaultCategory
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeSpecsProduct, setActiveSpecsProduct] = useState<CatalogProduct | null>(null);
  const [activePolicy, setActivePolicy] = useState<PolicyItem | null>(null);
  const [fitmentResetNonce, setFitmentResetNonce] = useState(0);
  const [lineQtyDraftsByScope, setLineQtyDraftsByScope] = useState<
    Record<string, Record<string, string>>
  >({});
  const [lineQtyErrorsByScope, setLineQtyErrorsByScope] = useState<
    Record<string, Record<string, string>>
  >({});

  const activeStorefront = getStorefrontForMode(
    storefrontId,
    isControlledTestActive,
    serverPublicSupportPhone
  );

  const handleSetLineQtyDrafts: Dispatch<SetStateAction<Record<string, string>>> = (updater) => {
    setLineQtyDraftsByScope((prev) => {
      const current = prev[activeStorageKey] ?? {};
      const next = typeof updater === 'function' ? updater(current) : updater;
      return { ...prev, [activeStorageKey]: next };
    });
  };

  const handleSetLineQtyErrors: Dispatch<SetStateAction<Record<string, string>>> = (updater) => {
    setLineQtyErrorsByScope((prev) => {
      const current = prev[activeStorageKey] ?? {};
      const next = typeof updater === 'function' ? updater(current) : updater;
      return { ...prev, [activeStorageKey]: next };
    });
  };

  useEffect(() => {
    document.title = `${activeStorefront.brandName} — ${activeStorefront.roleTitle}`;
  }, [activeStorefront]);

  useEffect(() => {
    const controller = new AbortController();
    const modeQuery =
      storefrontId === 'astrateq' && modePreference === 'controlled-test'
        ? '&mode=controlled-test'
        : modePreference === 'demo'
          ? '&mode=demo'
          : '';
    fetch(`/api/health?storefront=${encodeURIComponent(storefrontId)}${modeQuery}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data || typeof data !== 'object') return;
        const rec = data as {
          controlledTestDefault?: unknown;
          replayCheckAvailable?: unknown;
          publicTestSupportPhone?: unknown;
        };
        setServerControlledTestDefault(rec.controlledTestDefault === true);
        setServerReplayCheckAvailable(rec.replayCheckAvailable === true);
        setServerPublicSupportPhone(
          typeof rec.publicTestSupportPhone === 'string' && rec.publicTestSupportPhone.trim()
            ? rec.publicTestSupportPhone.trim()
            : null
        );
      })
      .catch(() => {
        // Gracefully keep client defaults when offline or aborted
      });
    return () => controller.abort();
  }, [storefrontId, modePreference]);

  useEffect(() => {
    const handleLocationSync = () => {
      const nextId = getStorefrontFromLocation();
      const nextPref = getModePreferenceFromLocation();
      const nextControlledTest =
        nextId === 'astrateq' &&
        (nextPref === 'controlled-test' || (nextPref === 'auto' && serverControlledTestDefault));
      loadedStorageKeyRef.current = getStorageKey(nextId, nextControlledTest);
      setStorefrontId(nextId);
      setModePreference(nextPref);
      setQuoteState(loadQuoteState(nextId, nextControlledTest));
      setSelectedCategory(STOREFRONTS[nextId].defaultCategory);
      setSearchQuery('');
    };
    window.addEventListener('popstate', handleLocationSync);
    window.addEventListener('hashchange', handleLocationSync);
    return () => {
      window.removeEventListener('popstate', handleLocationSync);
      window.removeEventListener('hashchange', handleLocationSync);
    };
  }, [serverControlledTestDefault]);

  useEffect(() => {
    if (loadedStorageKeyRef.current !== activeStorageKey) {
      loadedStorageKeyRef.current = activeStorageKey;
      setQuoteState(loadQuoteState(storefrontId, isControlledTestActive));
      return;
    }
    try {
      window.localStorage.setItem(activeStorageKey, JSON.stringify(quoteState));
    } catch {
      // Ignore storage quota errors
    }
  }, [quoteState, activeStorageKey, storefrontId, isControlledTestActive]);

  const handleSelectStorefront = (nextId: StorefrontId) => {
    const nextPref: StorefrontModePreference =
      nextId === 'astrateq' && modePreference === 'controlled-test'
        ? 'controlled-test'
        : nextId !== 'astrateq' && modePreference === 'controlled-test'
          ? 'auto'
          : modePreference;
    const nextControlledTest =
      nextId === 'astrateq' &&
      (nextPref === 'controlled-test' || (nextPref === 'auto' && serverControlledTestDefault));
    loadedStorageKeyRef.current = getStorageKey(nextId, nextControlledTest);
    setStorefrontId(nextId);
    setModePreference(nextPref);
    setQuoteState(loadQuoteState(nextId, nextControlledTest));
    setSelectedCategory(STOREFRONTS[nextId].defaultCategory);
    setSearchQuery('');
    setDrawerOpen(false);
    setActiveSpecsProduct(null);
    setActivePolicy(null);
    try {
      const url = new URL(window.location.href);
      url.hash = '';
      if (nextId === 'astrateq') {
        url.searchParams.delete('store');
      } else {
        url.searchParams.set('store', nextId);
        if (url.searchParams.get('mode') === 'controlled-test') {
          url.searchParams.delete('mode');
        }
      }
      window.history.pushState({}, '', url.toString());
    } catch {
      // Ignore history API issues
    }
  };

  const handleExitControlledTest = () => {
    loadedStorageKeyRef.current = getStorageKey('astrateq', false);
    setModePreference('demo');
    setQuoteState(loadQuoteState('astrateq', false));
    setDrawerOpen(false);
    setActiveSpecsProduct(null);
    setActivePolicy(null);
    setFitmentResetNonce((n) => n + 1);
    try {
      const url = new URL(window.location.href);
      url.hash = '';
      if (serverControlledTestDefault) {
        url.searchParams.set('mode', 'demo');
      } else {
        url.searchParams.delete('mode');
      }
      window.history.pushState({}, '', url.toString());
    } catch {
      // Ignore history API issues
    }
  };

  const handleEnterControlledTest = () => {
    loadedStorageKeyRef.current = getStorageKey('astrateq', true);
    setStorefrontId('astrateq');
    setModePreference('controlled-test');
    setQuoteState(loadQuoteState('astrateq', true));
    setSelectedCategory(STOREFRONTS.astrateq.defaultCategory);
    setSearchQuery('');
    setDrawerOpen(false);
    setActiveSpecsProduct(null);
    setActivePolicy(null);
    setFitmentResetNonce((n) => n + 1);
    try {
      const url = new URL(window.location.href);
      url.hash = '';
      url.searchParams.delete('store');
      url.searchParams.set('mode', 'controlled-test');
      window.history.pushState({}, '', url.toString());
    } catch {
      // Ignore history API issues
    }
  };

  const handleAddProduct = (sku: string) => {
    const product = getProductBySkuForStorefront(storefrontId, sku);
    if (!product) return;

    setQuoteState((prev) => {
      const existing = prev.lineItems.find((item) => item.sku === sku);
      if (existing) {
        return prev;
      }

      return {
        ...prev,
        idempotencyKey: generateDraftIdempotencyKey(storefrontId, isControlledTestActive),
        submittedRecord: null,
        lineItems: [...prev.lineItems, { sku, quantity: 1 }],
      };
    });
    if (!quoteState.lineItems.some((item) => item.sku === sku)) {
      handleSetLineQtyDrafts((prev) => {
        if (!(sku in prev)) return prev;
        const next = { ...prev };
        delete next[sku];
        return next;
      });
      handleSetLineQtyErrors((prev) => {
        if (!(sku in prev)) return prev;
        const next = { ...prev };
        delete next[sku];
        return next;
      });
    }

    setDrawerOpen(true);
  };

  const handleUpdateQuantity = (sku: string, nextQty: number) => {
    const product = getProductBySkuForStorefront(storefrontId, sku);
    if (!product) return;
    if (!Number.isFinite(nextQty)) return;
    const safeQty = Math.min(100000, Math.max(1, Math.floor(nextQty)));

    setQuoteState((prev) => {
      const existing = prev.lineItems.find((item) => item.sku === sku);
      if (!existing || existing.quantity === safeQty) {
        return prev;
      }

      return {
        ...prev,
        idempotencyKey: generateDraftIdempotencyKey(storefrontId, isControlledTestActive),
        submittedRecord: null,
        lineItems: prev.lineItems.map((item) => {
          if (item.sku !== sku) return item;
          const oldTier = getTierForQuantity(product, item.quantity);
          const newTier = getTierForQuantity(product, safeQty);
          const tierChanged = oldTier.id !== newTier.id;
          return {
            ...item,
            quantity: safeQty,
            lastTierChangedFrom: tierChanged ? oldTier.label : item.lastTierChangedFrom,
            lastTierChangedTo: tierChanged ? newTier.label : item.lastTierChangedTo,
          };
        }),
      };
    });
  };

  const handleRemoveLineItem = (sku: string) => {
    setQuoteState((prev) => {
      if (!prev.lineItems.some((item) => item.sku === sku)) return prev;
      return {
        ...prev,
        idempotencyKey: generateDraftIdempotencyKey(storefrontId, isControlledTestActive),
        submittedRecord: null,
        lineItems: prev.lineItems.filter((item) => item.sku !== sku),
      };
    });
    handleSetLineQtyDrafts((prev) => {
      if (!(sku in prev)) return prev;
      const next = { ...prev };
      delete next[sku];
      return next;
    });
    handleSetLineQtyErrors((prev) => {
      if (!(sku in prev)) return prev;
      const next = { ...prev };
      delete next[sku];
      return next;
    });
  };

  const handleToggleInstallation = () => {
    setQuoteState((prev) => ({
      ...prev,
      idempotencyKey: generateDraftIdempotencyKey(storefrontId, isControlledTestActive),
      submittedRecord: null,
      installationRequested: !prev.installationRequested,
    }));
  };

  const handleAttachVehicleGroup = (
    vehicle: VehicleSelection,
    addedFrom: 'finder' | 'manual',
    quantity = 1
  ) => {
    const safeCount = Math.max(1, Math.floor(quantity) || 1);
    const newGroup: VehicleGroup = {
      id: `vg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      groupLabel: '',
      year: vehicle.year,
      make: vehicle.make,
      model: vehicle.model,
      vehicleClass: vehicle.vehicleClass,
      vehicleCount: safeCount,
      powerSource: '',
      addedFrom,
    };

    setQuoteState((prev) => ({
      ...prev,
      idempotencyKey: generateDraftIdempotencyKey(storefrontId, isControlledTestActive),
      submittedRecord: null,
      vehicleGroups: [...prev.vehicleGroups, newGroup],
    }));
  };

  const handleUpdateVehicleGroup = (id: string, patch: Partial<VehicleGroup>) => {
    setQuoteState((prev) => ({
      ...prev,
      idempotencyKey: generateDraftIdempotencyKey(storefrontId, isControlledTestActive),
      submittedRecord: null,
      vehicleGroups: prev.vehicleGroups.map((g) => (g.id === id ? { ...g, ...patch } : g)),
    }));
  };

  const handleRemoveVehicleGroup = (id: string) => {
    setQuoteState((prev) => {
      if (!prev.vehicleGroups.some((g) => g.id === id)) return prev;
      return {
        ...prev,
        idempotencyKey: generateDraftIdempotencyKey(storefrontId, isControlledTestActive),
        submittedRecord: null,
        vehicleGroups: prev.vehicleGroups.filter((g) => g.id !== id),
      };
    });
  };

  const handleUpdateDeployment = (patch: Partial<DeploymentAnswers>) => {
    setQuoteState((prev) => {
      const nextDeployment = { ...prev.deployment, ...patch };
      const changed = (Object.keys(patch) as Array<keyof DeploymentAnswers>).some(
        (k) => prev.deployment[k] !== nextDeployment[k]
      );
      if (!changed) return prev;
      return {
        ...prev,
        idempotencyKey: generateDraftIdempotencyKey(storefrontId, isControlledTestActive),
        submittedRecord: null,
        deployment: nextDeployment,
      };
    });
  };

  const handleUpdateContact = (patch: Partial<ContactDetails>) => {
    setQuoteState((prev) => {
      const nextContact = { ...prev.contact, ...patch };
      const changed = (Object.keys(patch) as Array<keyof ContactDetails>).some(
        (k) => prev.contact[k] !== nextContact[k]
      );
      if (!changed) return prev;
      return {
        ...prev,
        idempotencyKey: generateDraftIdempotencyKey(storefrontId, isControlledTestActive),
        submittedRecord: null,
        contact: nextContact,
      };
    });
  };

  const handleSetStep = (step: 1 | 2 | 3) => {
    setQuoteState((prev) => ({ ...prev, currentStep: step }));
  };

  const handleSetSubmittedRecord = (record: SubmittedRfqRecord | null) => {
    if (!record) {
      setQuoteState((prev) => ({ ...prev, submittedRecord: null }));
      return;
    }
    const fresh = createInitialQuoteState(storefrontId, isControlledTestActive);
    setQuoteState({
      ...fresh,
      submittedRecord: record,
    });
    setLineQtyDraftsByScope((prev) => ({ ...prev, [activeStorageKey]: {} }));
    setLineQtyErrorsByScope((prev) => ({ ...prev, [activeStorageKey]: {} }));
    setFitmentResetNonce((n) => n + 1);
  };

  const handleCheckedVehicleChange = (nextChecked: CheckedVehicleSelection | null) => {
    setQuoteState((prev) => ({
      ...prev,
      checkedVehicle: nextChecked,
    }));
  };

  const handleResetQuote = () => {
    setQuoteState(createInitialQuoteState(storefrontId, isControlledTestActive));
    setLineQtyDraftsByScope((prev) => ({ ...prev, [activeStorageKey]: {} }));
    setLineQtyErrorsByScope((prev) => ({ ...prev, [activeStorageKey]: {} }));
    setFitmentResetNonce((n) => n + 1);
  };

  const componentModeSuffix = isControlledTestActive ? 'test' : 'demo';

  return (
    <div
      data-theme={activeStorefront.theme.isLight ? 'light' : 'dark'}
      style={{
        backgroundColor: activeStorefront.theme.bgCanvas,
        color: activeStorefront.theme.textPrimary,
      }}
      className="min-h-screen flex flex-col transition-colors duration-200"
    >
      <a
        href="#main-content"
        style={{
          backgroundColor: activeStorefront.theme.ctaBg,
          color: activeStorefront.theme.ctaText,
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:inline-flex focus:items-center focus:min-h-[40px] focus:px-4 focus:py-2 focus:rounded-md focus:text-xs focus:font-semibold"
      >
        Skip to main content
      </a>

      <StorefrontSwitcher
        activeId={storefrontId}
        controlledTestMode={isControlledTestActive}
        onSelect={handleSelectStorefront}
      />

      {isControlledTestActive && (
        <div
          data-testid="controlled-test-banner"
          role="region"
          aria-label="Controlled test mode notice"
          style={{
            backgroundColor: activeStorefront.theme.badgeWarnBg,
            borderColor: activeStorefront.theme.badgeWarnBorder,
            color: activeStorefront.theme.badgeWarnText,
          }}
          className="border-b px-3 sm:px-6 py-2 text-xs font-mono-tech"
        >
          <div className="mx-auto max-w-[1360px] flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold break-words">
              Controlled Test Mode · Astrateq Test Supplier (prototype only) — TEST RFQs only (no
              commercial order, payment, fulfilment, or pilot-ready claim).
            </span>
            <button
              type="button"
              data-testid="exit-controlled-test-btn"
              onClick={handleExitControlledTest}
              style={{
                borderColor: activeStorefront.theme.badgeWarnBorder,
                color: activeStorefront.theme.textPrimary,
                backgroundColor: activeStorefront.theme.bgSurface,
              }}
              className="rounded-xs border px-3 py-1.5 min-h-[36px] text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              Return to Public Demo
            </button>
          </div>
        </div>
      )}

      <Header
        key={`header-${activeStorefront.id}-${componentModeSuffix}`}
        storefront={activeStorefront}
        lineItemCount={quoteState.lineItems.length}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onSelectCategory={setSelectedCategory}
        onOpenDrawer={() => setDrawerOpen(true)}
      />

      <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
        <HeroSection
          key={`hero-${activeStorefront.id}-${componentModeSuffix}`}
          storefront={activeStorefront}
          deployment={quoteState.deployment}
          onUpdateDeployment={handleUpdateDeployment}
          onOpenDrawer={() => setDrawerOpen(true)}
          onSetStep={handleSetStep}
          onAttachVehicle={(vehicle, qty) => handleAttachVehicleGroup(vehicle, 'finder', qty)}
          onAddProduct={handleAddProduct}
          onSelectCategory={setSelectedCategory}
          attachedGroupCount={quoteState.vehicleGroups.length}
          checkedVehicle={quoteState.checkedVehicle ?? null}
          onCheckedVehicleChange={handleCheckedVehicleChange}
          fitmentResetNonce={fitmentResetNonce}
        />

        <CategoryShowcase
          key={`cats-${activeStorefront.id}-${componentModeSuffix}`}
          storefront={activeStorefront}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          onClearSearch={() => setSearchQuery('')}
        />

        <HardwareCatalog
          key={`catalog-${activeStorefront.id}-${componentModeSuffix}`}
          storefrontId={activeStorefront.id}
          theme={activeStorefront.theme}
          products={activeStorefront.products}
          categories={activeStorefront.categories}
          currency={activeStorefront.currency}
          demoNote={activeStorefront.demoNote}
          catalogKicker={activeStorefront.catalogKicker}
          catalogTitle={activeStorefront.catalogTitle}
          catalogSubtitle={activeStorefront.catalogSubtitle}
          supplierConfig={activeStorefront.supplierConfig}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          searchQuery={searchQuery}
          onClearSearch={() => setSearchQuery('')}
          lineItems={quoteState.lineItems}
          lineQtyDrafts={lineQtyDraftsByScope[activeStorageKey] ?? {}}
          lineQtyErrors={lineQtyErrorsByScope[activeStorageKey] ?? {}}
          vehicleGroups={quoteState.vehicleGroups}
          checkedVehicle={quoteState.checkedVehicle ?? null}
          onAddToQuote={handleAddProduct}
          onViewSpecs={setActiveSpecsProduct}
        />

        <ProcessSection
          key={`process-${activeStorefront.id}-${componentModeSuffix}`}
          theme={activeStorefront.theme}
          steps={activeStorefront.processSteps}
          storefrontId={activeStorefront.id}
          supplierConfig={activeStorefront.supplierConfig}
        />

        <SpecAssistSection
          key={`spec-${activeStorefront.id}-${componentModeSuffix}`}
          storefront={activeStorefront}
        />

        <PoliciesSection
          key={`policies-${activeStorefront.id}-${componentModeSuffix}`}
          storefrontId={activeStorefront.id}
          theme={activeStorefront.theme}
          policies={activeStorefront.policies}
          contactInfo={activeStorefront.contactInfo}
          supplierConfig={activeStorefront.supplierConfig}
          replayCheckAvailable={isControlledTestActive && serverReplayCheckAvailable}
          onEnterControlledTest={
            activeStorefront.id === 'astrateq' && !isControlledTestActive
              ? handleEnterControlledTest
              : undefined
          }
          onOpenPolicy={setActivePolicy}
          onOpenDrawer={() => setDrawerOpen(true)}
        />
      </main>

      <Footer
        key={`footer-${activeStorefront.id}-${componentModeSuffix}`}
        storefront={activeStorefront}
        onOpenDrawer={() => setDrawerOpen(true)}
        onSelectStorefront={handleSelectStorefront}
        onEnterControlledTest={
          activeStorefront.id === 'astrateq' && !isControlledTestActive
            ? handleEnterControlledTest
            : undefined
        }
      />

      <Suspense fallback={null}>
        {activeSpecsProduct && (
          <ProductSpecsModal
            key={`specs-${activeStorefront.id}-${componentModeSuffix}-${activeSpecsProduct.sku}`}
            storefrontId={activeStorefront.id}
            currency={activeStorefront.currency}
            theme={activeStorefront.theme}
            product={activeSpecsProduct}
            supplierConfig={activeStorefront.supplierConfig}
            vehicleGroups={quoteState.vehicleGroups}
            checkedVehicle={quoteState.checkedVehicle ?? null}
            onClose={() => setActiveSpecsProduct(null)}
            onAddToQuote={handleAddProduct}
          />
        )}

        {activePolicy && (
          <PolicyModal
            key={`policy-${activeStorefront.id}-${componentModeSuffix}-${activePolicy.id}`}
            theme={activeStorefront.theme}
            policy={activePolicy}
            onClose={() => setActivePolicy(null)}
          />
        )}

        {drawerOpen && (
          <QuoteDrawer
            key={`drawer-${activeStorefront.id}-${componentModeSuffix}`}
            storefront={activeStorefront}
            isOpen={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            quoteState={quoteState}
            onUpdateQuantity={handleUpdateQuantity}
            onRemoveLineItem={handleRemoveLineItem}
            onAddProduct={handleAddProduct}
            onToggleInstallation={handleToggleInstallation}
            onAddVehicleGroup={handleAttachVehicleGroup}
            onUpdateVehicleGroup={handleUpdateVehicleGroup}
            onRemoveVehicleGroup={handleRemoveVehicleGroup}
            onUpdateDeployment={handleUpdateDeployment}
            onUpdateContact={handleUpdateContact}
            onSetStep={handleSetStep}
            onSetSubmittedRecord={handleSetSubmittedRecord}
            onResetQuote={handleResetQuote}
            onOpenPolicy={setActivePolicy}
            lineQtyDrafts={lineQtyDraftsByScope[activeStorageKey] ?? {}}
            onLineQtyDraftsChange={handleSetLineQtyDrafts}
            lineQtyErrors={lineQtyErrorsByScope[activeStorageKey] ?? {}}
            onLineQtyErrorsChange={handleSetLineQtyErrors}
          />
        )}
      </Suspense>
    </div>
  );
}

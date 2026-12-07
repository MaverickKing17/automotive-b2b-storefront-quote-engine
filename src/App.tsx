import { lazy, Suspense, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import {
  getTierForQuantity,
  type CatalogProduct,
  type PolicyItem,
} from './data/clientConfig';
import {
  getProductBySkuForStorefront,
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

const getStorageKey = (storefrontId: StorefrontId) =>
  storefrontId === 'astrateq'
    ? 'astrateq_fleet_quote_v1'
    : `astrateq_fleet_quote_v1_${storefrontId}`;

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;

function generateDraftIdempotencyKey(storefrontId: StorefrontId): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `rfq-draft-${storefrontId}-${rand}`;
}

const createInitialQuoteState = (storefrontId: StorefrontId): PersistedQuoteState => {
  const cfg = STOREFRONTS[storefrontId];
  return {
    idempotencyKey: generateDraftIdempotencyKey(storefrontId),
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

function loadQuoteState(storefrontId: StorefrontId): PersistedQuoteState {
  try {
    const raw = window.localStorage.getItem(getStorageKey(storefrontId));
    const defaults = createInitialQuoteState(storefrontId);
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
    return createInitialQuoteState(storefrontId);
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

export default function App() {
  const [storefrontId, setStorefrontId] = useState<StorefrontId>(getStorefrontFromLocation);
  const [quoteState, setQuoteState] = useState<PersistedQuoteState>(() =>
    loadQuoteState(getStorefrontFromLocation())
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>(
    () => STOREFRONTS[getStorefrontFromLocation()].defaultCategory
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeSpecsProduct, setActiveSpecsProduct] = useState<CatalogProduct | null>(null);
  const [activePolicy, setActivePolicy] = useState<PolicyItem | null>(null);
  const [fitmentResetNonce, setFitmentResetNonce] = useState(0);
  const [lineQtyDraftsByStore, setLineQtyDraftsByStore] = useState<
    Record<StorefrontId, Record<string, string>>
  >({
    astrateq: {},
    northlink: {},
    voltdepot: {},
    truenorth: {},
  });
  const [lineQtyErrorsByStore, setLineQtyErrorsByStore] = useState<
    Record<StorefrontId, Record<string, string>>
  >({
    astrateq: {},
    northlink: {},
    voltdepot: {},
    truenorth: {},
  });

  const activeStorefront = STOREFRONTS[storefrontId];

  const handleSetLineQtyDrafts: Dispatch<SetStateAction<Record<string, string>>> = (updater) => {
    setLineQtyDraftsByStore((prev) => {
      const current = prev[storefrontId];
      const next = typeof updater === 'function' ? updater(current) : updater;
      return { ...prev, [storefrontId]: next };
    });
  };

  const handleSetLineQtyErrors: Dispatch<SetStateAction<Record<string, string>>> = (updater) => {
    setLineQtyErrorsByStore((prev) => {
      const current = prev[storefrontId];
      const next = typeof updater === 'function' ? updater(current) : updater;
      return { ...prev, [storefrontId]: next };
    });
  };

  useEffect(() => {
    document.title = `${activeStorefront.brandName} — ${activeStorefront.roleTitle}`;
  }, [activeStorefront]);

  useEffect(() => {
    const handleLocationSync = () => {
      const nextId = getStorefrontFromLocation();
      setStorefrontId(nextId);
      setQuoteState(loadQuoteState(nextId));
      setSelectedCategory(STOREFRONTS[nextId].defaultCategory);
      setSearchQuery('');
    };
    window.addEventListener('popstate', handleLocationSync);
    window.addEventListener('hashchange', handleLocationSync);
    return () => {
      window.removeEventListener('popstate', handleLocationSync);
      window.removeEventListener('hashchange', handleLocationSync);
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(getStorageKey(storefrontId), JSON.stringify(quoteState));
    } catch {
      // Ignore storage quota errors
    }
  }, [quoteState, storefrontId]);

  const handleSelectStorefront = (nextId: StorefrontId) => {
    setStorefrontId(nextId);
    setQuoteState(loadQuoteState(nextId));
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
      }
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
        idempotencyKey: generateDraftIdempotencyKey(storefrontId),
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
        idempotencyKey: generateDraftIdempotencyKey(storefrontId),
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
        idempotencyKey: generateDraftIdempotencyKey(storefrontId),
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
      idempotencyKey: generateDraftIdempotencyKey(storefrontId),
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
      idempotencyKey: generateDraftIdempotencyKey(storefrontId),
      submittedRecord: null,
      vehicleGroups: [...prev.vehicleGroups, newGroup],
    }));
  };

  const handleUpdateVehicleGroup = (id: string, patch: Partial<VehicleGroup>) => {
    setQuoteState((prev) => ({
      ...prev,
      idempotencyKey: generateDraftIdempotencyKey(storefrontId),
      submittedRecord: null,
      vehicleGroups: prev.vehicleGroups.map((g) => (g.id === id ? { ...g, ...patch } : g)),
    }));
  };

  const handleRemoveVehicleGroup = (id: string) => {
    setQuoteState((prev) => {
      if (!prev.vehicleGroups.some((g) => g.id === id)) return prev;
      return {
        ...prev,
        idempotencyKey: generateDraftIdempotencyKey(storefrontId),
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
        idempotencyKey: generateDraftIdempotencyKey(storefrontId),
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
        idempotencyKey: generateDraftIdempotencyKey(storefrontId),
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
    const fresh = createInitialQuoteState(storefrontId);
    setQuoteState({
      ...fresh,
      submittedRecord: record,
    });
    setLineQtyDraftsByStore((prev) => ({ ...prev, [storefrontId]: {} }));
    setLineQtyErrorsByStore((prev) => ({ ...prev, [storefrontId]: {} }));
    setFitmentResetNonce((n) => n + 1);
  };

  const handleCheckedVehicleChange = (nextChecked: CheckedVehicleSelection | null) => {
    setQuoteState((prev) => ({
      ...prev,
      checkedVehicle: nextChecked,
    }));
  };

  const handleResetQuote = () => {
    setQuoteState(createInitialQuoteState(storefrontId));
    setLineQtyDraftsByStore((prev) => ({ ...prev, [storefrontId]: {} }));
    setLineQtyErrorsByStore((prev) => ({ ...prev, [storefrontId]: {} }));
    setFitmentResetNonce((n) => n + 1);
  };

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

      <StorefrontSwitcher activeId={storefrontId} onSelect={handleSelectStorefront} />

      <Header
        key={`header-${activeStorefront.id}`}
        storefront={activeStorefront}
        lineItemCount={quoteState.lineItems.length}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onSelectCategory={setSelectedCategory}
        onOpenDrawer={() => setDrawerOpen(true)}
      />

      <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
        <HeroSection
          key={`hero-${activeStorefront.id}`}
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
          key={`cats-${activeStorefront.id}`}
          storefront={activeStorefront}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          onClearSearch={() => setSearchQuery('')}
        />

        <HardwareCatalog
          key={`catalog-${activeStorefront.id}`}
          storefrontId={activeStorefront.id}
          theme={activeStorefront.theme}
          products={activeStorefront.products}
          categories={activeStorefront.categories}
          currency={activeStorefront.currency}
          demoNote={activeStorefront.demoNote}
          catalogKicker={activeStorefront.catalogKicker}
          catalogTitle={activeStorefront.catalogTitle}
          catalogSubtitle={activeStorefront.catalogSubtitle}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          searchQuery={searchQuery}
          onClearSearch={() => setSearchQuery('')}
          lineItems={quoteState.lineItems}
          lineQtyDrafts={lineQtyDraftsByStore[storefrontId]}
          lineQtyErrors={lineQtyErrorsByStore[storefrontId]}
          vehicleGroups={quoteState.vehicleGroups}
          checkedVehicle={quoteState.checkedVehicle ?? null}
          onAddToQuote={handleAddProduct}
          onViewSpecs={setActiveSpecsProduct}
        />

        <ProcessSection
          key={`process-${activeStorefront.id}`}
          theme={activeStorefront.theme}
          steps={activeStorefront.processSteps}
          storefrontId={activeStorefront.id}
          supplierConfig={activeStorefront.supplierConfig}
        />

        <SpecAssistSection key={`spec-${activeStorefront.id}`} storefront={activeStorefront} />

        <PoliciesSection
          key={`policies-${activeStorefront.id}`}
          storefrontId={activeStorefront.id}
          theme={activeStorefront.theme}
          policies={activeStorefront.policies}
          contactInfo={activeStorefront.contactInfo}
          supplierConfig={activeStorefront.supplierConfig}
          onOpenPolicy={setActivePolicy}
          onOpenDrawer={() => setDrawerOpen(true)}
        />
      </main>

      <Footer
        key={`footer-${activeStorefront.id}`}
        storefront={activeStorefront}
        onOpenDrawer={() => setDrawerOpen(true)}
        onSelectStorefront={handleSelectStorefront}
      />

      <Suspense fallback={null}>
        {activeSpecsProduct && (
          <ProductSpecsModal
            key={`specs-${activeStorefront.id}-${activeSpecsProduct.sku}`}
            storefrontId={activeStorefront.id}
            currency={activeStorefront.currency}
            theme={activeStorefront.theme}
            product={activeSpecsProduct}
            vehicleGroups={quoteState.vehicleGroups}
            checkedVehicle={quoteState.checkedVehicle ?? null}
            onClose={() => setActiveSpecsProduct(null)}
            onAddToQuote={handleAddProduct}
          />
        )}

        {activePolicy && (
          <PolicyModal
            key={`policy-${activeStorefront.id}-${activePolicy.id}`}
            theme={activeStorefront.theme}
            policy={activePolicy}
            onClose={() => setActivePolicy(null)}
          />
        )}

        {drawerOpen && (
          <QuoteDrawer
            key={`drawer-${activeStorefront.id}`}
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
            lineQtyDrafts={lineQtyDraftsByStore[storefrontId]}
            onLineQtyDraftsChange={handleSetLineQtyDrafts}
            lineQtyErrors={lineQtyErrorsByStore[storefrontId]}
            onLineQtyErrorsChange={handleSetLineQtyErrors}
          />
        )}
      </Suspense>
    </div>
  );
}

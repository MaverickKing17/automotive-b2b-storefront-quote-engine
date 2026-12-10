import React, { useRef, useState } from 'react';
import { Plus, FileText, CheckCircle2, AlertTriangle, XCircle, Info } from 'lucide-react';
import {
  formatCad,
  getNormalizedProductMetadata,
  getTier1Price,
  type CatalogProduct,
} from '../data/clientConfig';
import {
  evaluateStorefrontVehicleFitment,
  STOREFRONTS,
  type StorefrontId,
  type StorefrontTheme,
} from '../data/storefronts';
import {
  type SupplierConfiguration,
} from '../data/supplierConfig';
import type {
  CheckedVehicleSelection,
  QuoteLineItem,
  VehicleGroup,
  VehicleSelection,
} from '../types/quote';
import { parsePositiveWholeNumber } from '../utils/rfqValidation';
import { ProductSchematic } from './BlueprintArtwork';

interface HardwareCatalogProps {
  storefrontId?: StorefrontId;
  theme: StorefrontTheme;
  products: CatalogProduct[];
  categories: string[];
  currency?: string;
  demoNote?: string;
  catalogKicker?: string;
  catalogTitle?: string;
  catalogSubtitle?: string;
  supplierConfig?: SupplierConfiguration;
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  searchQuery: string;
  onClearSearch: () => void;
  lineItems: QuoteLineItem[];
  lineQtyDrafts?: Record<string, string>;
  lineQtyErrors?: Record<string, string>;
  vehicleGroups?: VehicleGroup[];
  checkedVehicle?: CheckedVehicleSelection | null;
  onAddToQuote: (sku: string) => void;
  onViewSpecs: (product: CatalogProduct) => void;
}

type CardFitmentTone = 'neutral' | 'verified' | 'mixed' | 'warning' | 'not-compatible';

interface CardCompatibilityState {
  tone: CardFitmentTone;
  label: string;
  hasVerified: boolean;
}

function isSameVehicleSelection(a: VehicleSelection, b: VehicleSelection): boolean {
  const norm = (v: string) => v.trim().toLowerCase();
  return (
    norm(a.year) === norm(b.year) &&
    norm(a.make) === norm(b.make) &&
    norm(a.model) === norm(b.model) &&
    norm(a.vehicleClass) === norm(b.vehicleClass)
  );
}

function getCardCompatibilityState(
  product: CatalogProduct,
  vehicleGroups: VehicleGroup[],
  storefrontId: StorefrontId,
  checkedVehicle: CheckedVehicleSelection | null
): CardCompatibilityState {
  const meta = getNormalizedProductMetadata(product);
  const groupCount = vehicleGroups.length;
  const unattachedChecked =
    checkedVehicle && !vehicleGroups.some((g) => isSameVehicleSelection(g, checkedVehicle))
      ? checkedVehicle
      : null;
  const checkedLabel = unattachedChecked
    ? `${unattachedChecked.year} ${unattachedChecked.make} ${unattachedChecked.model}`
    : '';

  if (meta.compatibilityProfile.deploymentEnvironment === 'stationary-depot') {
    if (groupCount === 0 && unattachedChecked) {
      return {
        tone: 'not-compatible',
        label: `Not compatible on-vehicle — ${checkedLabel} (checked — depot unit)`,
        hasVerified: false,
      };
    }
    if (groupCount === 1 && !unattachedChecked) {
      return {
        tone: 'not-compatible',
        label: 'Not compatible on-vehicle (1 attached group — depot unit)',
        hasVerified: false,
      };
    }
    if (groupCount === 1 && unattachedChecked) {
      return {
        tone: 'not-compatible',
        label: 'Not compatible on-vehicle (1 attached group + checked vehicle — depot unit)',
        hasVerified: false,
      };
    }
    if (groupCount > 1 && !unattachedChecked) {
      return {
        tone: 'not-compatible',
        label: `Not compatible on-vehicle (all ${groupCount} attached groups — depot unit)`,
        hasVerified: false,
      };
    }
    if (groupCount > 1 && unattachedChecked) {
      return {
        tone: 'not-compatible',
        label: `Not compatible on-vehicle (${groupCount} attached groups + checked vehicle — depot unit)`,
        hasVerified: false,
      };
    }
    return {
      tone: 'neutral',
      label: 'Stationary depot unit — OCPP site check',
      hasVerified: false,
    };
  }

  if (groupCount === 0 && !unattachedChecked) {
    return {
      tone: 'neutral',
      label: 'Select vehicle to check fitment',
      hasVerified: false,
    };
  }

  if (groupCount === 0 && unattachedChecked) {
    const checkedEval = evaluateStorefrontVehicleFitment(
      storefrontId,
      unattachedChecked,
      unattachedChecked.powerSource,
      product.sku
    );
    if (checkedEval.status === 'verified') {
      return {
        tone: 'verified',
        label: `Verified — ${checkedLabel} (checked)`,
        hasVerified: true,
      };
    }
    if (checkedEval.status === 'not-compatible') {
      return {
        tone: 'not-compatible',
        label: `Not compatible — ${checkedLabel} (checked)`,
        hasVerified: false,
      };
    }
    return {
      tone: 'warning',
      label: `Requires confirmation — ${checkedLabel} (checked)`,
      hasVerified: false,
    };
  }

  const evals = vehicleGroups.map((g) =>
    evaluateStorefrontVehicleFitment(storefrontId, g, g.powerSource, product.sku)
  );
  const checkedEval = unattachedChecked
    ? evaluateStorefrontVehicleFitment(
        storefrontId,
        unattachedChecked,
        unattachedChecked.powerSource,
        product.sku
      )
    : null;

  if (!checkedEval) {
    if (groupCount === 1) {
      const single = evals[0];
      if (single.status === 'verified') {
        return {
          tone: 'verified',
          label: 'Verified (1 attached group)',
          hasVerified: true,
        };
      }
      if (single.status === 'not-compatible') {
        return {
          tone: 'not-compatible',
          label: 'Not compatible (1 attached group)',
          hasVerified: false,
        };
      }
      return {
        tone: 'warning',
        label: 'Requires confirmation (1 attached group)',
        hasVerified: false,
      };
    }

    const verifiedCount = evals.filter((e) => e.status === 'verified').length;
    const confirmCount = evals.filter((e) => e.status === 'requires-verification').length;
    const notCompatCount = evals.filter((e) => e.status === 'not-compatible').length;

    if (verifiedCount === groupCount) {
      return {
        tone: 'verified',
        label: `Verified (all ${groupCount} attached groups)`,
        hasVerified: true,
      };
    }
    if (notCompatCount === groupCount) {
      return {
        tone: 'not-compatible',
        label: `Not compatible (all ${groupCount} attached groups)`,
        hasVerified: false,
      };
    }
    if (confirmCount === groupCount) {
      return {
        tone: 'warning',
        label: `Requires confirmation (all ${groupCount} attached groups)`,
        hasVerified: false,
      };
    }

    const parts: string[] = [];
    if (verifiedCount > 0) parts.push(`${verifiedCount} verified`);
    if (confirmCount > 0) parts.push(`${confirmCount} requires confirmation`);
    if (notCompatCount > 0) parts.push(`${notCompatCount} not compatible`);

    return {
      tone: 'mixed',
      label: `Mixed attached-vehicle status (${parts.join(', ')})`,
      hasVerified: verifiedCount > 0,
    };
  }

  // Both attached groups (>=1) and a distinct unattached checked vehicle exist
  const totalCount = groupCount + 1;
  const allEvals = [...evals, checkedEval];
  const verifiedCount = allEvals.filter((e) => e.status === 'verified').length;
  const confirmCount = allEvals.filter((e) => e.status === 'requires-verification').length;
  const notCompatCount = allEvals.filter((e) => e.status === 'not-compatible').length;
  const groupNoun = groupCount === 1 ? '1 attached group' : `${groupCount} attached groups`;

  if (verifiedCount === totalCount) {
    return {
      tone: 'verified',
      label: `Verified (${groupNoun} + checked vehicle)`,
      hasVerified: true,
    };
  }
  if (notCompatCount === totalCount) {
    return {
      tone: 'not-compatible',
      label: `Not compatible (${groupNoun} + checked vehicle)`,
      hasVerified: false,
    };
  }
  if (confirmCount === totalCount) {
    return {
      tone: 'warning',
      label: `Requires confirmation (${groupNoun} + checked vehicle)`,
      hasVerified: false,
    };
  }

  const parts: string[] = [];
  if (verifiedCount > 0) parts.push(`${verifiedCount} verified`);
  if (confirmCount > 0) parts.push(`${confirmCount} requires confirmation`);
  if (notCompatCount > 0) parts.push(`${notCompatCount} not compatible`);

  return {
    tone: 'mixed',
    label: `Mixed vehicle status (${parts.join(', ')} incl. checked)`,
    hasVerified: verifiedCount > 0,
  };
}

function getProductTypeClarification(product: CatalogProduct): string | null {
  if (product.sku === 'AST-640') {
    return 'Wiring harness bundle (accessory interconnect — not an ADAS sensor)';
  }
  if (product.sku === 'AST-537') {
    return 'In-cab driver-fatigue sensor (sensor module — not a dashcam)';
  }
  if (product.sku === 'AST-422') {
    return 'Stationary depot charger controller (not on-vehicle)';
  }
  return null;
}

const ProductCardMedia: React.FC<{
  product: CatalogProduct;
  theme: StorefrontTheme;
  isAstrateq: boolean;
}> = ({ product, theme, isAstrateq }) => {
  const [imgFailed, setImgFailed] = useState(false);

  if (imgFailed || !product.imageUrl) {
    return <ProductSchematic sku={product.sku} />;
  }

  return (
    <div
      style={{
        backgroundColor: isAstrateq ? '#EEF3F8' : theme.isLight ? '#F1F5F9' : '#121519',
        borderColor: isAstrateq ? '#E2E8F0' : theme.border,
      }}
      className="relative aspect-[4/3] w-full overflow-hidden border-b"
    >
      <img
        src={product.imageUrl}
        alt={product.imageAlt ?? product.name}
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        onError={() => setImgFailed(true)}
        className="w-full h-full object-cover object-center group-hover:scale-[1.02] transition-transform duration-300 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
      />
      <span
        style={{
          backgroundColor: isAstrateq
            ? 'rgba(255, 255, 255, 0.94)'
            : theme.isLight
              ? 'rgba(255, 255, 255, 0.92)'
              : 'rgba(20, 23, 26, 0.88)',
          borderColor: isAstrateq ? '#CBD5E1' : theme.border,
          color: isAstrateq ? '#0F172A' : theme.textPrimary,
        }}
        className="absolute top-3 left-3 rounded-sm text-[11px] font-mono-tech font-semibold tracking-wider border px-2 py-0.5 shadow-xs backdrop-blur-[2px]"
      >
        {product.sku}
      </span>
    </div>
  );
};

export const HardwareCatalog: React.FC<HardwareCatalogProps> = ({
  storefrontId = 'astrateq',
  theme,
  products,
  categories,
  currency,
  demoNote,
  catalogKicker = '02 · Hardware Catalog',
  catalogTitle = 'Commercial Fleet Hardware',
  catalogSubtitle,
  supplierConfig,
  selectedCategory,
  onSelectCategory,
  searchQuery,
  onClearSearch,
  lineItems,
  lineQtyDrafts = {},
  lineQtyErrors = {},
  vehicleGroups = [],
  checkedVehicle = null,
  onAddToQuote,
  onViewSpecs,
}) => {
  const activeStorefront = STOREFRONTS[storefrontId] ?? STOREFRONTS.astrateq;
  const activeCurrency = currency ?? activeStorefront.currency;
  const resolvedDemoNote = demoNote ?? activeStorefront.demoNote;
  const resolvedCatalogSubtitle = catalogSubtitle ?? activeStorefront.catalogSubtitle;
  const isAstrateq = storefrontId === 'astrateq';
  const isControlledTest =
    isAstrateq && supplierConfig?.configurationStatus === 'controlled-test';
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeTabIndex = Math.max(0, categories.indexOf(selectedCategory));
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredProducts = products.filter((p) => {
    const matchesCategory =
      selectedCategory === 'All Hardware' || p.category === selectedCategory;
    if (!matchesCategory) return false;

    if (!normalizedQuery) return true;
    const haystack = [
      p.sku,
      p.name,
      p.category,
      p.description,
      p.specs.power,
      p.specs.interface,
      p.specs.ipRating,
      ...p.keywords,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });

  const getLineQuoteState = (sku: string) => {
    const lineItem = lineItems.find((item) => item.sku === sku);
    const qtyInQuote = lineItem?.quantity ?? 0;
    const draftQtyRaw = lineQtyDrafts[sku];
    const draftQtyCheck =
      draftQtyRaw !== undefined
        ? parsePositiveWholeNumber(draftQtyRaw, 'hardware')
        : null;
    const isInvalidQty =
      Boolean(lineItem) &&
      (Boolean(lineQtyErrors[sku]) || (draftQtyCheck !== null && !draftQtyCheck.valid));
    return { lineItem, qtyInQuote, isInvalidQty };
  };

  const catalogSurface = isAstrateq
    ? {
        sectionBg: '#F8FAFC',
        sectionBorder: '#E2E8F0',
        kicker: '#0369A1',
        heading: '#0F172A',
        subtitle: '#475569',
        demoBg: '#FFFBEB',
        demoBorder: '#F59E0B',
        demoText: '#92400E',
        tabActiveBg: '#FFFFFF',
        tabActiveBorder: '#0284C7',
        tabActiveText: '#0369A1',
        tabInactiveBg: '#FFFFFF',
        tabInactiveBorder: '#CBD5E1',
        tabInactiveText: '#334155',
        cardBg: '#FFFFFF',
        cardBorder: '#E2E8F0',
        skuText: '#0369A1',
        categoryText: '#475569',
        cardTitle: '#0F172A',
        clarificationBg: '#F0F9FF',
        clarificationBorder: '#0284C7',
        clarificationText: '#0C4A6E',
        bodyText: '#334155',
        specLabel: '#475569',
        specValue: '#0F172A',
        fitmentVerified: '#0E7490',
        fitmentMixedVerified: '#0369A1',
        fitmentWarn: '#92400E',
        fitmentBad: '#B91C1C',
        fitmentNeutral: '#334155',
        fitmentNeutralIcon: '#475569',
        accessoryValue: '#1E293B',
        supplierValue: '#475569',
        priceText: '#0F172A',
        noteText: '#475569',
        ctaBg: '#0369A1',
        ctaText: '#FFFFFF',
        secondaryBtnText: '#334155',
      }
    : null;

  return (
    <section
      id="hardware"
      style={{
        backgroundColor: catalogSurface ? catalogSurface.sectionBg : theme.bgCanvas,
        borderColor: catalogSurface ? catalogSurface.sectionBorder : theme.border,
      }}
      className="border-b scroll-mt-16"
    >
      <div className="mx-auto max-w-[1360px] px-4 sm:px-6 py-14">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <p
              style={{
                color: catalogSurface
                  ? catalogSurface.kicker
                  : theme.isLight
                    ? theme.accentPrimary
                    : theme.accentInfo,
              }}
              className="text-xs font-mono-tech uppercase tracking-[0.16em] font-semibold"
            >
              {catalogKicker}
            </p>
            <h2
              style={{ color: catalogSurface ? catalogSurface.heading : theme.textPrimary }}
              className="font-display text-2xl sm:text-3xl font-bold mt-1"
            >
              {catalogTitle}
            </h2>
            <p
              style={{ color: catalogSurface ? catalogSurface.subtitle : theme.textSecondary }}
              className="mt-2 text-sm"
            >
              {resolvedCatalogSubtitle}
            </p>
          </div>
          <span
            style={{
              backgroundColor: catalogSurface ? catalogSurface.demoBg : theme.badgeWarnBg,
              borderColor: catalogSurface ? catalogSurface.demoBorder : theme.badgeWarnBorder,
              color: catalogSurface ? catalogSurface.demoText : theme.badgeWarnText,
            }}
            className="rounded-sm border px-3 py-1.5 text-xs font-mono-tech font-medium break-words"
          >
            {resolvedDemoNote}
          </span>
        </div>

        {/* Category Filter Tabs */}
        <div
          style={{ borderColor: catalogSurface ? catalogSurface.sectionBorder : theme.border }}
          className="flex flex-wrap items-center justify-between gap-3 border-b pb-4 mb-8"
        >
          <div
            role="tablist"
            aria-label="Filter hardware by category"
            className="flex flex-wrap items-center gap-2"
          >
            {categories.map((cat, idx) => {
              const active = selectedCategory === cat;
              const activeAccent = catalogSurface
                ? catalogSurface.tabActiveText
                : theme.isLight
                  ? theme.accentPrimary
                  : theme.accentInfo;
              return (
                <button
                  key={cat}
                  id={`hardware-tab-${idx}`}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls="hardware-catalog-panel"
                  tabIndex={active ? 0 : -1}
                  onClick={() => onSelectCategory(cat)}
                  onKeyDown={(e) => {
                    let targetIdx: number | null = null;
                    if (e.key === 'ArrowRight') {
                      targetIdx = (idx + 1) % categories.length;
                    } else if (e.key === 'ArrowLeft') {
                      targetIdx = (idx - 1 + categories.length) % categories.length;
                    } else if (e.key === 'Home') {
                      targetIdx = 0;
                    } else if (e.key === 'End') {
                      targetIdx = categories.length - 1;
                    }
                    if (targetIdx !== null) {
                      e.preventDefault();
                      onSelectCategory(categories[targetIdx]);
                      tabRefs.current[targetIdx]?.focus();
                    }
                  }}
                  style={
                    catalogSurface
                      ? active
                        ? {
                            backgroundColor: catalogSurface.tabActiveBg,
                            color: catalogSurface.tabActiveText,
                            borderColor: catalogSurface.tabActiveBorder,
                          }
                        : {
                            backgroundColor: catalogSurface.tabInactiveBg,
                            color: catalogSurface.tabInactiveText,
                            borderColor: catalogSurface.tabInactiveBorder,
                          }
                      : active
                        ? {
                            backgroundColor: theme.bgElevated,
                            color: activeAccent,
                            borderColor: `${activeAccent}88`,
                          }
                        : {
                            backgroundColor: 'transparent',
                            color: theme.textSecondary,
                            borderColor: theme.border,
                          }
                  }
                  className={`rounded-sm border px-3.5 py-2.5 min-h-[36px] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    catalogSurface && active ? 'shadow-xs font-semibold' : ''
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          {normalizedQuery && (
            <div className="flex items-center gap-2 text-xs font-mono-tech">
              <span style={{ color: catalogSurface ? catalogSurface.subtitle : theme.textSecondary }}>
                Filter:{' '}
                <span style={{ color: catalogSurface ? catalogSurface.kicker : theme.accentInfo }}>
                  &ldquo;{searchQuery}&rdquo;
                </span>
              </span>
              <button
                type="button"
                onClick={onClearSearch}
                style={{ color: catalogSurface ? catalogSurface.heading : theme.textPrimary }}
                className="inline-flex items-center px-2 py-1.5 min-h-[36px] underline underline-offset-4 cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        <div
          id="hardware-catalog-panel"
          role="tabpanel"
          aria-labelledby={`hardware-tab-${activeTabIndex}`}
        >
        {filteredProducts.length === 0 ? (
          <div
            style={{
              backgroundColor: catalogSurface ? catalogSurface.cardBg : theme.bgSurface,
              borderColor: catalogSurface ? catalogSurface.cardBorder : theme.border,
            }}
            className="rounded-xl border p-8 text-center space-y-3 shadow-xs"
          >
            <p
              style={{ color: catalogSurface ? catalogSurface.bodyText : theme.textSecondary }}
              className="text-sm"
            >
              No hardware SKUs matched &ldquo;{searchQuery}&rdquo; in {selectedCategory}.
            </p>
            <button
              type="button"
              onClick={() => {
                onClearSearch();
                onSelectCategory('All Hardware');
              }}
              style={{
                borderColor: catalogSurface ? '#CBD5E1' : theme.borderStrong,
                color: catalogSurface ? catalogSurface.heading : theme.textPrimary,
                backgroundColor: catalogSurface ? '#F8FAFC' : undefined,
              }}
              className="rounded-sm border px-4 py-2 min-h-[36px] text-xs font-semibold cursor-pointer"
            >
              Reset catalog filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredProducts.map((product) => {
              const tier1Price = getTier1Price(product);
              const { lineItem, qtyInQuote, isInvalidQty } = getLineQuoteState(product.sku);
              const meta = getNormalizedProductMetadata(product);
              const typeClarification = isAstrateq ? getProductTypeClarification(product) : null;
              const compat = isAstrateq
                ? getCardCompatibilityState(product, vehicleGroups, storefrontId, checkedVehicle)
                : null;

              return (
                <article
                  key={product.sku}
                  data-testid={`product-card-${product.sku}`}
                  style={{
                    backgroundColor: catalogSurface ? catalogSurface.cardBg : theme.bgSurface,
                    borderColor: catalogSurface ? catalogSurface.cardBorder : theme.border,
                  }}
                  className={`group min-w-0 flex flex-col rounded-xl overflow-hidden border transition-all ${
                    isAstrateq
                      ? 'shadow-[0_2px_10px_-2px_rgba(15,23,42,0.06),0_1px_3px_0_rgba(15,23,42,0.04)] hover:border-[#0284C7]/45 hover:shadow-[0_14px_28px_-8px_rgba(15,23,42,0.12),0_4px_10px_-3px_rgba(2,132,199,0.08)]'
                      : 'hover:border-[#22D3EE]/40 hover:shadow-lg'
                  }`}
                >
                  <ProductCardMedia product={product} theme={theme} isAstrateq={isAstrateq} />

                  <div className="flex flex-col flex-1 p-5 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs font-mono-tech">
                      <span
                        style={{
                          color: catalogSurface
                            ? catalogSurface.skuText
                            : theme.isLight
                              ? theme.accentPrimary
                              : theme.accentInfo,
                        }}
                        className="font-semibold"
                      >
                        {product.sku}
                      </span>
                      <span
                        style={{
                          color: catalogSurface ? catalogSurface.categoryText : theme.textMuted,
                        }}
                        className="break-words"
                      >
                        {product.category}
                      </span>
                    </div>

                    <h3
                      style={{ color: catalogSurface ? catalogSurface.cardTitle : theme.textPrimary }}
                      className="mt-2 font-display text-lg font-semibold leading-snug break-words"
                    >
                      {product.name}
                    </h3>

                    {typeClarification && (
                      <p
                        style={{
                          color: catalogSurface
                            ? catalogSurface.clarificationText
                            : theme.accentInfo,
                          borderColor: catalogSurface
                            ? catalogSurface.clarificationBorder
                            : theme.border,
                          backgroundColor: catalogSurface
                            ? catalogSurface.clarificationBg
                            : theme.bgElevated,
                        }}
                        className="mt-2 rounded-r-sm border-l-2 px-2.5 py-1.5 text-[11px] font-mono-tech leading-snug break-words"
                      >
                        Type: {typeClarification}
                      </p>
                    )}

                    <p
                      style={{
                        color: catalogSurface ? catalogSurface.bodyText : theme.textSecondary,
                      }}
                      className="mt-2 text-sm leading-relaxed break-words"
                    >
                      {product.description}
                    </p>

                    {/* Spec Rows (Power / Interface / IP rating — unwrapped for full legibility) */}
                    <dl
                      style={{
                        borderColor: catalogSurface ? catalogSurface.cardBorder : theme.border,
                      }}
                      className="mt-4 grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-y py-3 text-[11px] font-mono-tech"
                    >
                      <dt
                        style={{
                          color: catalogSurface ? catalogSurface.specLabel : theme.textMuted,
                        }}
                        className="uppercase"
                      >
                        Power
                      </dt>
                      <dd
                        style={{
                          color: catalogSurface ? catalogSurface.specValue : theme.textPrimary,
                        }}
                        className="min-w-0 break-words leading-snug font-medium"
                      >
                        {product.specs.power}
                      </dd>

                      <dt
                        style={{
                          color: catalogSurface ? catalogSurface.specLabel : theme.textMuted,
                        }}
                        className="uppercase"
                      >
                        Interface
                      </dt>
                      <dd
                        style={{
                          color: catalogSurface ? catalogSurface.specValue : theme.textPrimary,
                        }}
                        className="min-w-0 break-words leading-snug font-medium"
                      >
                        {product.specs.interface}
                      </dd>

                      <dt
                        style={{
                          color: catalogSurface ? catalogSurface.specLabel : theme.textMuted,
                        }}
                        className="uppercase"
                      >
                        Rating
                      </dt>
                      <dd
                        style={{
                          color: catalogSurface ? catalogSurface.specValue : theme.textPrimary,
                        }}
                        className="min-w-0 break-words leading-snug font-medium"
                      >
                        {product.specs.ipRating}
                      </dd>
                    </dl>

                    {/* Astrateq Procurement Info (Fitment, Accessory, Supplier) */}
                    {catalogSurface && compat && (
                      <dl className="mt-3 grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[11px] font-mono-tech">
                        <dt style={{ color: catalogSurface.specLabel }} className="uppercase">
                          Fitment
                        </dt>
                        <dd
                          data-testid={`card-fitment-${product.sku}`}
                          data-fitment-tone={compat.tone}
                          style={{
                            color:
                              compat.tone === 'verified'
                                ? catalogSurface.fitmentVerified
                                : compat.tone === 'mixed'
                                  ? compat.hasVerified
                                    ? catalogSurface.fitmentMixedVerified
                                    : catalogSurface.fitmentWarn
                                  : compat.tone === 'not-compatible'
                                    ? catalogSurface.fitmentBad
                                    : compat.tone === 'warning'
                                      ? catalogSurface.fitmentWarn
                                      : catalogSurface.fitmentNeutral,
                          }}
                          className="min-w-0 inline-flex items-start gap-1.5 font-semibold break-words leading-snug"
                        >
                          {compat.tone === 'verified' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          ) : compat.tone === 'not-compatible' ? (
                            <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          ) : compat.tone === 'warning' ? (
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          ) : compat.tone === 'mixed' ? (
                            compat.hasVerified ? (
                              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                            )
                          ) : (
                            <Info
                              style={{ color: catalogSurface.fitmentNeutralIcon }}
                              className="w-3.5 h-3.5 shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                          )}
                          <span>{compat.label}</span>
                        </dd>

                        <dt style={{ color: catalogSurface.specLabel }} className="uppercase">
                          Accessory
                        </dt>
                        <dd
                          style={{ color: catalogSurface.accessoryValue }}
                          className="min-w-0 break-words leading-snug"
                        >
                          {product.recommendedHarnessSku
                            ? `${product.recommendedHarnessSku} harness (optional)`
                            : meta.compatibilityProfile.deploymentEnvironment === 'accessory-harness'
                              ? 'Accessory harness bundle (no sub-harness)'
                              : meta.accessoryRequirements.required
                                ? 'Required (supplier check)'
                                : 'None listed in demo'}
                        </dd>

                        <dt style={{ color: catalogSurface.specLabel }} className="uppercase">
                          Supplier
                        </dt>
                        <dd
                          style={{ color: catalogSurface.supplierValue }}
                          className="min-w-0 break-words leading-snug"
                        >
                          {isControlledTest
                            ? 'Astrateq Test Supplier (prototype only) — not pilot-ready'
                            : 'Demo sample — supplier config pending.'}
                        </dd>
                      </dl>
                    )}

                    {/* Pricing from Tier 1 */}
                    <div className="mt-4 space-y-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div
                          style={{
                            color: catalogSurface ? catalogSurface.priceText : theme.textPrimary,
                          }}
                          className="font-mono-tech text-base font-semibold"
                        >
                          From {formatCad(tier1Price, activeCurrency)} / {product.unitLabel}
                        </div>
                        {lineItem && (
                          <span
                            data-testid={`card-quote-qty-${product.sku}`}
                            style={{
                              color: catalogSurface
                                ? isInvalidQty
                                  ? catalogSurface.fitmentWarn
                                  : catalogSurface.skuText
                                : isInvalidQty
                                  ? theme.badgeWarnText
                                  : theme.isLight
                                    ? theme.accentPrimary
                                    : theme.accentInfo,
                            }}
                            className="text-xs font-mono-tech font-semibold break-words"
                          >
                            {isInvalidQty
                              ? 'In quote: Invalid quantity (pending)'
                              : `In quote: ${qtyInQuote}`}
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          color: catalogSurface ? catalogSurface.noteText : theme.textMuted,
                        }}
                        className="text-[11px] leading-snug break-words"
                      >
                        {isControlledTest
                          ? 'Sample CAD tiers approved for prototype testing only — TEST RFQs only, no commercial order, no payment, no fulfilment, no live inventory.'
                          : 'Sample tier pricing only — final pricing, availability & compatibility require supplier confirmation.'}
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="mt-auto pt-5 flex flex-wrap items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => onAddToQuote(product.sku)}
                        data-testid={`add-to-quote-${product.sku}`}
                        style={{
                          backgroundColor: catalogSurface ? catalogSurface.ctaBg : theme.ctaBg,
                          color: catalogSurface ? catalogSurface.ctaText : theme.ctaText,
                        }}
                        className={`inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[38px] text-xs font-semibold transition-opacity cursor-pointer whitespace-nowrap shrink-0 ${
                          isAstrateq
                            ? 'rounded-lg hover:bg-[#075985] shadow-xs'
                            : 'rounded-full hover:opacity-90'
                        }`}
                      >
                        <Plus className="w-4 h-4" aria-hidden="true" />
                        <span>{isAstrateq ? 'Request a Quote' : 'Add to quote'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onViewSpecs(product)}
                        style={{
                          color: catalogSurface
                            ? catalogSurface.secondaryBtnText
                            : theme.textSecondary,
                        }}
                        className={`inline-flex items-center gap-1.5 py-2 min-h-[36px] text-xs font-medium hover:underline underline-offset-4 cursor-pointer whitespace-nowrap ${
                          isAstrateq ? 'hover:text-[#0369A1]' : ''
                        }`}
                      >
                        <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>View specs &amp; tiers</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
        </div>
      </div>
    </section>
  );
};

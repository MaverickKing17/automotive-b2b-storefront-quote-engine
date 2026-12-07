import React from 'react';
import {
  ArrowRight,
  ChevronRight,
  Headphones,
  Layers,
  MapPin,
  ShieldCheck,
  Wrench,
  Zap,
} from 'lucide-react';
import type { StorefrontConfig, TrustPillar } from '../data/storefronts';
import { checkSupplierConfigurationCompleteness } from '../data/supplierConfig';
import { scrollElementIntoView } from '../utils/scrollUtils';

interface CategoryShowcaseProps {
  storefront: StorefrontConfig;
  selectedCategory?: string;
  onSelectCategory: (category: string) => void;
  onClearSearch?: () => void;
}

const PillarIcon: React.FC<{ icon: TrustPillar['icon']; color: string }> = ({
  icon,
  color,
}) => {
  const cls = 'w-5 h-5';
  if (icon === 'shield') return <ShieldCheck style={{ color }} className={cls} aria-hidden="true" />;
  if (icon === 'layers') return <Layers style={{ color }} className={cls} aria-hidden="true" />;
  if (icon === 'zap') return <Zap style={{ color }} className={cls} aria-hidden="true" />;
  if (icon === 'mappin') return <MapPin style={{ color }} className={cls} aria-hidden="true" />;
  return <Wrench style={{ color }} className={cls} aria-hidden="true" />;
};

export const TrustPillarsStrip: React.FC<{
  storefront: StorefrontConfig;
  overlapping?: boolean;
}> = ({ storefront, overlapping = false }) => {
  const { theme, trustPillars } = storefront;
  const supplierReadiness = checkSupplierConfigurationCompleteness(storefront.supplierConfig);
  const upfitHubConfigPending =
    storefront.id === 'truenorth' &&
    supplierReadiness.missingFields.some((f) => f.key === 'supplierAddressOrHub');
  const iconColor =
    storefront.id === 'astrateq'
      ? theme.accentInfo
      : theme.accentPrimary;

  const stripBg =
    storefront.id === 'astrateq'
      ? '#0D1420'
      : theme.bgSurface;
  const stripBorder =
    storefront.id === 'astrateq'
      ? '#1C2A3E'
      : theme.border;

  return (
    <div
      className={
        overlapping
          ? 'relative z-10 -mt-8 mx-auto max-w-[1360px] px-4 sm:px-6'
          : 'mx-auto max-w-[1360px] px-4 sm:px-6 pt-5 pb-3'
      }
    >
      <div
        style={{
          backgroundColor: stripBg,
          borderColor: stripBorder,
        }}
        className="grid grid-cols-1 md:grid-cols-3 rounded-xl border divide-y md:divide-y-0 md:divide-x shadow-lg"
      >
        {trustPillars.map((pillar) => {
          const isTrueNorthHubPillar =
            storefront.id === 'truenorth' && pillar.icon === 'mappin';
          const displayTitle =
            isTrueNorthHubPillar && upfitHubConfigPending
              ? 'Sample Hub Scenarios'
              : pillar.title;
          const displaySubtitle =
            isTrueNorthHubPillar && upfitHubConfigPending
              ? 'Supplier hub pending (demo only)'
              : pillar.subtitle;

          return (
            <div
              key={pillar.title}
              data-testid={isTrueNorthHubPillar ? 'truenorth-hero-hub-pillar' : undefined}
              style={{ borderColor: stripBorder }}
              className="min-w-0 flex items-center md:justify-center gap-3.5 px-4 sm:px-6 py-4"
            >
              <div
                style={{
                  borderColor: `${iconColor}44`,
                  backgroundColor: `${iconColor}14`,
                }}
                className="w-10 h-10 rounded-lg border flex items-center justify-center shrink-0"
              >
                <PillarIcon icon={pillar.icon} color={iconColor} />
              </div>
              <div className="min-w-0">
                <div
                  style={{ color: theme.textPrimary }}
                  className="text-sm font-semibold leading-snug break-words"
                >
                  {displayTitle}
                </div>
                <div
                  style={{ color: theme.textSecondary }}
                  className="text-xs mt-0.5 leading-relaxed break-words"
                >
                  {displaySubtitle}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const NeedAdviceCard: React.FC<{
  storefront: StorefrontConfig;
  onOpenDrawer: () => void;
}> = ({ storefront, onOpenDrawer }) => {
  const { theme } = storefront;
  const accent = theme.accentPrimary;

  return (
    <div
      style={{
        backgroundColor: theme.bgSurface,
        borderColor: theme.borderStrong,
      }}
      className="rounded-xl border p-5 flex flex-col justify-between h-full"
    >
      <div className="flex items-start gap-3.5">
        <div
          style={{
            borderColor: `${accent}55`,
            backgroundColor: `${accent}18`,
          }}
          className="w-10 h-10 rounded-lg border flex items-center justify-center shrink-0"
        >
          <Headphones style={{ color: accent }} className="w-5 h-5" aria-hidden="true" />
        </div>
        <div>
          <h3 style={{ color: theme.textPrimary }} className="font-display text-base font-bold">
            Need Expert Advice?
          </h3>
          <p style={{ color: theme.textSecondary }} className="text-xs mt-1 leading-relaxed">
            Our EV charging team is here to help with depot load sizing, OCPP telemetry, and RFQ
            planning.
          </p>
        </div>
      </div>

      <div
        className="mt-4 pt-3 border-t flex flex-wrap items-center justify-between gap-2"
        style={{ borderColor: theme.border }}
      >
        <a
          href="#spec-assist"
          style={{ color: accent }}
          className="inline-flex items-center gap-1.5 py-1.5 min-h-[36px] text-xs font-semibold hover:underline underline-offset-4"
        >
          <span>Ask Spec Assist</span>
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </a>
        <button
          type="button"
          onClick={onOpenDrawer}
          style={{ color: theme.textPrimary }}
          className="inline-flex items-center py-1.5 min-h-[36px] text-xs font-medium hover:underline underline-offset-4 cursor-pointer"
        >
          Contact Us →
        </button>
      </div>
    </div>
  );
};

export const CategoryShowcase: React.FC<CategoryShowcaseProps> = ({
  storefront,
  selectedCategory = 'All Hardware',
  onSelectCategory,
  onClearSearch,
}) => {
  const { theme, categoryCards, products } = storefront;
  const isFiveCards = categoryCards.length >= 5;
  const isFiltered = selectedCategory !== 'All Hardware';
  const linkAccent =
    theme.isLight || storefront.id === 'voltdepot' || storefront.id === 'truenorth'
      ? theme.accentPrimary
      : theme.accentInfo;

  const handlePick = (category: string) => {
    if (category === 'All Hardware') {
      onClearSearch?.();
    }
    onSelectCategory(category);
    const el = document.getElementById('hardware');
    scrollElementIntoView(el);
  };

  return (
    <section
      id="categories"
      style={{
        backgroundColor: theme.bgCanvas,
        borderColor: theme.border,
      }}
      className="border-b"
    >
      <div className="mx-auto max-w-[1360px] px-4 sm:px-6 pt-8 pb-12">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-5">
          <div className="min-w-0">
            <h2
              style={{ color: theme.textPrimary }}
              className="font-display text-xl sm:text-2xl font-bold"
            >
              {storefront.categorySectionTitle}
            </h2>
            <p style={{ color: theme.textSecondary }} className="text-xs sm:text-sm mt-1">
              {storefront.categorySectionSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={() => handlePick('All Hardware')}
            aria-pressed={!isFiltered}
            data-testid="category-view-all-btn"
            style={{
              color: isFiltered ? linkAccent : theme.textPrimary,
              borderColor: isFiltered ? linkAccent : theme.borderStrong,
              backgroundColor: theme.bgSurface,
            }}
            className="inline-flex items-center gap-1.5 rounded-xs border px-3.5 py-2 min-h-[36px] text-xs font-semibold hover:opacity-85 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>
              {isFiltered
                ? `Reset to All Hardware (${products.length} sample SKUs)`
                : `${storefront.categoryViewAllLabel} (${products.length} sample SKUs)`}
            </span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </button>
        </div>

        <div
          className={`grid grid-cols-1 sm:grid-cols-2 ${
            isFiveCards ? 'lg:grid-cols-5' : 'lg:grid-cols-4'
          } gap-4`}
        >
          {categoryCards.map((item) => {
            const skuCount = products.filter((p) => p.category === item.category).length;
            const skuCountLabel = `${skuCount} sample ${skuCount === 1 ? 'SKU' : 'SKUs'}`;
            const isSelected = selectedCategory === item.category;

            if (storefront.categoryCardStyle === 'light-framed') {
              return (
                <button
                  key={item.title}
                  type="button"
                  aria-pressed={isSelected}
                  data-testid={`category-card-${item.category}`}
                  onClick={() => handlePick(item.category)}
                  style={{
                    backgroundColor: theme.bgSurface,
                    borderColor: isSelected ? linkAccent : theme.border,
                    boxShadow: isSelected ? `0 0 0 1px ${linkAccent}` : undefined,
                  }}
                  className="group min-w-0 overflow-hidden rounded-xl border text-left hover:shadow-md transition-all cursor-pointer flex flex-col"
                >
                  <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-100">
                    <img
                      src={item.imageUrl}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                    />
                    <span
                      style={{
                        backgroundColor: 'rgba(255, 255, 255, 0.92)',
                        color: '#0F172A',
                        borderColor: theme.border,
                      }}
                      className="absolute top-2.5 left-2.5 border px-2 py-0.5 text-[10px] font-mono-tech uppercase tracking-wider font-semibold"
                    >
                      {skuCountLabel}
                    </span>
                    {isSelected && (
                      <span
                        style={{
                          backgroundColor: linkAccent,
                          color: '#FFFFFF',
                        }}
                        className="absolute top-2.5 right-2.5 px-2 py-0.5 text-[10px] font-mono-tech uppercase tracking-wider font-semibold"
                      >
                        Selected
                      </span>
                    )}
                  </div>
                  <div className="p-4 flex items-center justify-between gap-2 w-full min-w-0">
                    <div className="min-w-0">
                      <div
                        style={{ color: isSelected ? linkAccent : theme.textPrimary }}
                        className="font-display text-sm font-bold leading-tight break-words"
                      >
                        {item.title}
                      </div>
                      <div
                        style={{ color: theme.textSecondary }}
                        className="text-xs mt-1 leading-snug break-words"
                      >
                        {item.subtitle}
                      </div>
                    </div>
                    <ChevronRight
                      style={{ color: theme.accentPrimary }}
                      className="w-4 h-4 shrink-0"
                      aria-hidden="true"
                    />
                  </div>
                </button>
              );
            }

            return (
              <button
                key={item.title}
                type="button"
                aria-pressed={isSelected}
                data-testid={`category-card-${item.category}`}
                onClick={() => handlePick(item.category)}
                style={{
                  borderColor: isSelected
                    ? linkAccent
                    : storefront.id === 'astrateq'
                      ? '#1E2B3D'
                      : theme.border,
                  boxShadow: isSelected ? `0 0 0 1px ${linkAccent}` : undefined,
                }}
                className="group relative aspect-[16/10] sm:aspect-[16/11] min-h-[164px] w-full overflow-hidden rounded-xl border bg-[#0E1522] text-left transition-all cursor-pointer"
              >
                <img
                  src={item.imageUrl}
                  alt={item.title}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover contrast-[1.03] saturate-[1.04] group-hover:scale-[1.04] transition-transform duration-300"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#070B12]/95 via-[#070B12]/55 via-55% to-[#070B12]/15" />

                <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                  <span className="border border-white/20 bg-[#070B12]/80 px-2 py-0.5 text-[10px] font-mono-tech uppercase tracking-wider text-[#E2E8F0]">
                    {skuCountLabel}
                  </span>
                  {isSelected && (
                    <span
                      style={{
                        backgroundColor: linkAccent,
                        color: '#070B12',
                      }}
                      className="px-2 py-0.5 text-[10px] font-mono-tech uppercase tracking-wider font-bold"
                    >
                      Selected
                    </span>
                  )}
                </div>

                <div className="absolute inset-x-0 bottom-0 p-3.5 sm:p-4 flex items-end justify-between gap-2">
                  <div className="min-w-0">
                    <div
                      style={{ color: isSelected ? linkAccent : '#F3F6FA' }}
                      className="font-display text-sm font-bold leading-snug drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] break-words"
                    >
                      {item.title}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#CBD5E1] leading-snug drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] break-words">
                      {item.subtitle}
                    </div>
                  </div>
                  <ChevronRight
                    style={{ color: isSelected ? linkAccent : '#CBD5E1' }}
                    className="w-4 h-4 transition-colors shrink-0 mb-0.5"
                    aria-hidden="true"
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
};

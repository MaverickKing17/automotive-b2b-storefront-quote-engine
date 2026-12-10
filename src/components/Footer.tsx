import React from 'react';
import { STOREFRONTS, STOREFRONT_ORDER, type StorefrontConfig, type StorefrontId } from '../data/storefronts';
import { checkSupplierConfigurationCompleteness } from '../data/supplierConfig';
import { scrollWindowToTop } from '../utils/scrollUtils';
import { StorefrontLogo } from './BlueprintArtwork';

interface FooterProps {
  storefront: StorefrontConfig;
  onOpenDrawer: () => void;
  onSelectStorefront: (id: StorefrontId) => void;
  onEnterControlledTest?: () => void;
}

export const Footer: React.FC<FooterProps> = ({
  storefront,
  onOpenDrawer,
  onSelectStorefront,
  onEnterControlledTest,
}) => {
  const { theme } = storefront;
  const readiness = checkSupplierConfigurationCompleteness(storefront.supplierConfig);
  const isAstrateq = storefront.id === 'astrateq';
  const footerBodyColor = isAstrateq ? '#B4BEC9' : theme.textSecondary;
  const footerMutedColor = isAstrateq ? '#B4BEC9' : theme.textMuted;
  const displayRegionLabel = readiness.resolvedDisplay.addressOrHubDisplay;
  const displayEmail = readiness.resolvedDisplay.contactEmailDisplay;
  const displayPhone = readiness.resolvedDisplay.phoneDisplay;

  return (
    <footer
      style={{
        backgroundColor: theme.bgCanvas,
        borderColor: theme.border,
      }}
      className="border-t"
    >
      <div className="mx-auto max-w-[1360px] px-4 sm:px-6 py-10 space-y-6">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <StorefrontLogo storefront={storefront} />
            <div>
              <div
                style={{ color: theme.textPrimary }}
                className="font-display text-sm font-bold uppercase tracking-wider"
              >
                {readiness.resolvedDisplay.supplierName}
              </div>
              <div style={{ color: footerBodyColor }} className="text-xs mt-0.5 break-words">
                {displayRegionLabel} · {displayEmail} · {displayPhone}
              </div>
              <div style={{ color: footerMutedColor }} className="text-xs mt-0.5">
                {readiness.isPilotReady
                  ? `© 2026 ${readiness.resolvedDisplay.legalNameDisplay} — Pilot-ready supplier configuration.`
                  : readiness.isControlledTest
                    ? `© 2026 ${readiness.resolvedDisplay.legalNameDisplay}. Controlled test mode — TEST RFQs only, no commercial order, no payment, no fulfilment (not pilot-ready).`
                    : `© 2026 ${storefront.brandName}. Demo mode — supplier configuration incomplete (${readiness.missingFields.length} of ${readiness.requiredFieldCount} required fields pending).`}
              </div>
            </div>
          </div>

          <nav
            aria-label="Footer navigation"
            style={{ color: footerBodyColor }}
            className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-medium"
          >
            <a
              href="#hardware"
              className={
                isAstrateq
                  ? 'inline-flex items-center py-2 min-h-[36px] hover:text-[#F3F6FA] transition-colors'
                  : 'inline-flex items-center py-2 min-h-[36px] hover:opacity-100 opacity-85 transition-opacity'
              }
            >
              Hardware
            </a>
            <a
              href="#fitment"
              className={
                isAstrateq
                  ? 'inline-flex items-center py-2 min-h-[36px] hover:text-[#F3F6FA] transition-colors'
                  : 'inline-flex items-center py-2 min-h-[36px] hover:opacity-100 opacity-85 transition-opacity'
              }
            >
              Fitment
            </a>
            <a
              href="#spec-assist"
              className={
                isAstrateq
                  ? 'inline-flex items-center py-2 min-h-[36px] hover:text-[#F3F6FA] transition-colors'
                  : 'inline-flex items-center py-2 min-h-[36px] hover:opacity-100 opacity-85 transition-opacity'
              }
            >
              Spec Assist
            </a>
            <a
              href="#policies"
              className={
                isAstrateq
                  ? 'inline-flex items-center py-2 min-h-[36px] hover:text-[#F3F6FA] transition-colors'
                  : 'inline-flex items-center py-2 min-h-[36px] hover:opacity-100 opacity-85 transition-opacity'
              }
            >
              Policies &amp; Support
            </a>
            <button
              type="button"
              onClick={onOpenDrawer}
              style={{ color: theme.accentPrimary }}
              className="inline-flex items-center py-2 min-h-[36px] font-semibold hover:underline underline-offset-4 cursor-pointer"
            >
              Request Fleet Quote
            </button>
          </nav>
        </div>

        <div
          style={{ borderColor: theme.border }}
          className="border-t pt-5 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <span style={{ color: footerMutedColor }} className="font-mono-tech uppercase tracking-wider">
            Platform Demonstrations:
          </span>
          <div className="flex flex-wrap items-center gap-3">
            {STOREFRONT_ORDER.map((id) => {
              const cfg = STOREFRONTS[id];
              const active = id === storefront.id;
              return (
                <a
                  key={id}
                  href={`?store=${id}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    onSelectStorefront(id);
                    scrollWindowToTop();
                  }}
                  style={{
                    color: active ? theme.accentPrimary : footerBodyColor,
                    fontWeight: active ? 700 : 500,
                  }}
                  className="inline-flex items-center py-2 min-h-[36px] hover:underline underline-offset-4"
                >
                  {cfg.badgeNumber}. {cfg.shortLabel}
                </a>
              );
            })}
            {isAstrateq && !readiness.isControlledTest && !readiness.isPilotReady && onEnterControlledTest && (
              <a
                href="?mode=controlled-test"
                data-testid="footer-controlled-test-link"
                onClick={(e) => {
                  e.preventDefault();
                  onEnterControlledTest();
                  scrollWindowToTop();
                }}
                style={{ color: theme.accentInfo }}
                className="inline-flex items-center py-2 min-h-[40px] font-mono-tech font-medium hover:underline underline-offset-4"
              >
                Controlled Test Mode (Prototype Only)
              </a>
            )}
          </div>
        </div>
      </div>
    </footer>
  );
};

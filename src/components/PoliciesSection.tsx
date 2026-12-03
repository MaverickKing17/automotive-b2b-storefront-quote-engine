import React from 'react';
import {
  ArrowUpRight,
  Mail,
  Phone,
  Headphones,
  Building2,
  MapPin,
  Route,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import type { PolicyItem } from '../data/clientConfig';
import type { StorefrontId, StorefrontTheme } from '../data/storefronts';
import {
  checkSupplierConfigurationCompleteness,
  type SupplierConfiguration,
} from '../data/supplierConfig';

interface PoliciesSectionProps {
  storefrontId?: StorefrontId;
  theme: StorefrontTheme;
  policies: PolicyItem[];
  contactInfo?: {
    email: string;
    phone: string;
    regionLabel: string;
  };
  supplierConfig?: SupplierConfiguration;
  onOpenPolicy: (policy: PolicyItem) => void;
  onOpenDrawer?: () => void;
}

export const PoliciesSection: React.FC<PoliciesSectionProps> = ({
  storefrontId,
  theme,
  policies,
  contactInfo,
  supplierConfig,
  onOpenPolicy,
  onOpenDrawer,
}) => {
  const isAstrateq = storefrontId === 'astrateq';
  const infoColor = theme.isLight ? theme.accentPrimary : theme.accentInfo;
  const isSixPolicies = policies.length >= 6;
  const readiness = supplierConfig
    ? checkSupplierConfigurationCompleteness(supplierConfig)
    : null;
  const bodyTextColor = isAstrateq ? '#B4BEC9' : theme.textSecondary;
  const strongBodyColor = isAstrateq ? '#D6DDE5' : theme.textPrimary;

  return (
    <section
      id="policies"
      style={{
        backgroundColor: theme.isLight ? theme.bgElevated : theme.bgInput,
        borderColor: theme.border,
      }}
      className="border-b scroll-mt-16"
    >
      <div className="mx-auto max-w-[1360px] px-4 sm:px-6 py-14 space-y-8">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <div>
            <p
              style={{ color: infoColor }}
              className="text-xs font-mono-tech uppercase tracking-[0.16em]"
            >
              05 · Policies, Support &amp; Buyer Information
            </p>
            <h2
              style={{ color: theme.textPrimary }}
              className="font-display text-2xl sm:text-3xl font-bold mt-1"
            >
              Commercial Fleet Policies &amp; Support
            </h2>
          </div>
          <span style={{ color: theme.textMuted }} className="text-xs font-mono-tech">
            {readiness
              ? readiness.resolvedDisplay.policyStatusLabel
              : 'Demo policy placeholders — supplier configuration required'}
          </span>
        </div>

        <div
          className={`grid grid-cols-1 sm:grid-cols-2 ${
            isSixPolicies ? 'lg:grid-cols-3' : 'lg:grid-cols-5'
          } gap-4`}
        >
          {policies.map((policy) => (
            <article
              key={policy.id}
              style={{
                backgroundColor: theme.bgSurface,
                borderColor: theme.border,
              }}
              className="border p-5 flex flex-col justify-between"
            >
              <div>
                <div
                  style={{ color: theme.textMuted }}
                  className="text-[10px] font-mono-tech uppercase tracking-wider"
                >
                  {policy.demoTag}
                </div>
                <h3
                  style={{ color: theme.textPrimary }}
                  className="font-display text-base font-bold mt-1.5"
                >
                  {policy.title}
                </h3>
                <p
                  style={{ color: bodyTextColor }}
                  className="mt-2.5 text-xs leading-relaxed"
                >
                  {policy.summary}
                </p>
              </div>

              <div style={{ borderColor: theme.border }} className="mt-5 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => onOpenPolicy(policy)}
                  style={{ color: infoColor }}
                  className="inline-flex items-center gap-1 py-1.5 text-xs font-medium hover:underline underline-offset-4 cursor-pointer"
                >
                  <span>Read policy</span>
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </article>
          ))}
        </div>

        {(readiness || contactInfo) && (
          <div
            style={{
              backgroundColor: theme.bgSurface,
              borderColor: theme.border,
            }}
            className="border p-5 space-y-5"
            data-testid="supplier-readiness-panel"
          >
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
              <div className="space-y-3 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div
                    style={{ color: infoColor }}
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech uppercase tracking-wider"
                  >
                    <Headphones className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Supplier Contact, Support &amp; Configuration Status</span>
                  </div>

                  {readiness && (
                    <span
                      data-testid="supplier-status-badge"
                      style={
                        readiness.isPilotReady
                          ? {
                              backgroundColor: theme.badgeVerifiedBg,
                              borderColor: theme.badgeVerifiedBorder,
                              color: theme.badgeVerifiedText,
                            }
                          : {
                              backgroundColor: theme.badgeWarnBg,
                              borderColor: theme.badgeWarnBorder,
                              color: theme.badgeWarnText,
                            }
                      }
                      className="inline-flex items-center gap-1.5 border px-2.5 py-0.5 text-[11px] font-mono-tech uppercase tracking-wider"
                    >
                      {readiness.isPilotReady ? (
                        <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                      )}
                      <span>
                        {readiness.isPilotReady
                          ? 'Pilot-Ready Supplier Configuration'
                          : 'Demo Mode — Supplier Configuration Incomplete'}
                      </span>
                    </span>
                  )}
                </div>

                {readiness ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 text-xs">
                    <div style={{ color: strongBodyColor }} className="flex items-start gap-2">
                      <Building2 className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="min-w-0">
                        <span style={{ color: theme.textMuted }}>Legal / Display Name: </span>
                        <span className="font-medium break-words">
                          {readiness.resolvedDisplay.legalNameDisplay} ({readiness.resolvedDisplay.supplierName})
                        </span>
                      </div>
                    </div>

                    <div style={{ color: bodyTextColor }} className="flex items-start gap-2">
                      <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="min-w-0">
                        <span style={{ color: theme.textMuted }}>Address / Hub: </span>
                        <span className="break-words">{readiness.resolvedDisplay.addressOrHubDisplay}</span>
                      </div>
                    </div>

                    <div style={{ color: bodyTextColor }} className="flex items-start gap-2">
                      <Mail className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="min-w-0">
                        <span style={{ color: theme.textMuted }}>Contact Email: </span>
                        <span className="break-words">{readiness.resolvedDisplay.contactEmailDisplay}</span>
                      </div>
                    </div>

                    <div style={{ color: bodyTextColor }} className="flex items-start gap-2">
                      <Phone className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="min-w-0">
                        <span style={{ color: theme.textMuted }}>Phone: </span>
                        <span className="break-words">{readiness.resolvedDisplay.phoneDisplay}</span>
                      </div>
                    </div>

                    <div style={{ color: bodyTextColor }} className="flex items-start gap-2 md:col-span-2">
                      <Route className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="min-w-0">
                        <span style={{ color: theme.textMuted }}>RFQ Recipient Routing: </span>
                        <span className="break-words">{readiness.resolvedDisplay.rfqRoutingDisplay}</span>
                      </div>
                    </div>

                    <div style={{ color: bodyTextColor }} className="flex items-start gap-2 md:col-span-2">
                      <Headphones className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="min-w-0">
                        <span style={{ color: theme.textMuted }}>Support / Escalation: </span>
                        <span className="break-words">{readiness.resolvedDisplay.supportEscalationDisplay}</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  contactInfo && (
                    <>
                      <p style={{ color: strongBodyColor }} className="text-sm font-medium">
                        {contactInfo.regionLabel}
                      </p>
                      <div
                        style={{ color: bodyTextColor }}
                        className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs"
                      >
                        <span className="inline-flex items-center gap-1.5 break-words">
                          <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{contactInfo.email}</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{contactInfo.phone}</span>
                        </span>
                      </div>
                    </>
                  )
                )}
              </div>

              {onOpenDrawer && (
                <button
                  type="button"
                  onClick={onOpenDrawer}
                  style={{ backgroundColor: theme.ctaBg, color: theme.ctaText }}
                  className="rounded-full px-5 py-2.5 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap shrink-0 self-start lg:self-center"
                >
                  Open Fleet Quote Portal
                </button>
              )}
            </div>

            {readiness && !readiness.isComplete && (
              <div
                data-testid="supplier-completeness-check"
                style={{
                  backgroundColor: theme.bgElevated,
                  borderColor: theme.border,
                }}
                className="border p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    style={{ color: theme.textPrimary }}
                    className="text-xs font-mono-tech uppercase tracking-wider font-semibold"
                  >
                    Configuration Completeness Check ({readiness.configuredFieldCount}/
                    {readiness.requiredFieldCount} required fields configured)
                  </span>
                  <span style={{ color: theme.badgeWarnText }} className="text-[11px] font-mono-tech">
                    Not pilot-ready — {readiness.missingFields.length} required{' '}
                    {readiness.missingFields.length === 1 ? 'field' : 'fields'} missing
                  </span>
                </div>
                <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
                  {readiness.missingFields.map((field) => (
                    <li
                      key={field.key}
                      style={{ color: bodyTextColor }}
                      className="flex items-start gap-2"
                    >
                      <span
                        style={{ color: theme.badgeWarnText }}
                        className="font-mono-tech shrink-0"
                        aria-hidden="true"
                      >
                        [Missing]
                      </span>
                      <span className="min-w-0">
                        <strong style={{ color: strongBodyColor }} className="font-medium">
                          {field.label}:
                        </strong>{' '}
                        {field.reason}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};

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
  CircleAlert,
  FileText,
  Tag,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import type { PolicyItem } from '../data/clientConfig';
import type { StorefrontId, StorefrontTheme } from '../data/storefronts';
import {
  checkSupplierConfigurationCompleteness,
  type SupplierConfiguration,
} from '../data/supplierConfig';

interface ReplayCheckReport {
  ok: boolean;
  rfqMode?: string;
  secretsRedacted?: boolean;
  productionEmailBypassed?: boolean;
  storage?: {
    backend: string;
    durable: boolean;
    configuredForServerless?: boolean;
  };
  idempotencyKey?: string;
  quoteId?: string | null;
  createdAt?: string | null;
  payloadHash?: string | null;
  providerStatus?: string | null;
  providerMessageId?: string | null;
  providerAccepted?: boolean;
  initialHttpStatus?: number;
  initialCode?: string;
  replayHttpStatus?: number;
  replayCode?: string;
  replayReturnedOriginalReference?: boolean;
  replayReturnedOriginalStatus?: boolean;
  conflictHttpStatus?: number;
  conflictCode?: string;
  storedRecordCount?: number;
  providerSendCount?: number;
}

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
  replayCheckAvailable?: boolean;
  onEnterControlledTest?: () => void;
  onOpenPolicy: (policy: PolicyItem) => void;
  onOpenDrawer?: () => void;
}

export const PoliciesSection: React.FC<PoliciesSectionProps> = ({
  storefrontId,
  theme,
  policies,
  contactInfo,
  supplierConfig,
  replayCheckAvailable = false,
  onEnterControlledTest,
  onOpenPolicy,
  onOpenDrawer,
}) => {
  const [replayToken, setReplayToken] = React.useState('');
  const [replayLoading, setReplayLoading] = React.useState(false);
  const [replayError, setReplayError] = React.useState<string | null>(null);
  const [replayResult, setReplayResult] = React.useState<ReplayCheckReport | null>(null);
  const isAstrateq = storefrontId === 'astrateq';
  const infoColor = theme.isLight ? theme.accentPrimary : theme.accentInfo;
  const isSixPolicies = policies.length >= 6;
  const readiness = supplierConfig
    ? checkSupplierConfigurationCompleteness(supplierConfig)
    : null;
  const isControlledTest = Boolean(readiness?.isControlledTest);
  const policiesApproved = Boolean(readiness?.approvalFlags.policiesSupplierApproved);
  const bodyTextColor = isAstrateq ? '#B4BEC9' : theme.textSecondary;
  const strongBodyColor = isAstrateq ? '#D6DDE5' : theme.textPrimary;

  const legalNameConfigured =
    Boolean(supplierConfig?.supplierLegalName.trim()) &&
    !readiness?.missingFields.some((f) => f.key === 'supplierLegalName');
  const addressConfigured = !readiness?.missingFields.some(
    (f) => f.key === 'supplierAddressOrHub'
  );
  const emailConfigured = !readiness?.missingFields.some(
    (f) => f.key === 'supplierContactEmail'
  );
  const phoneConfigured = !readiness?.missingFields.some((f) => f.key === 'supplierPhone');
  const supportConfigured = !readiness?.missingFields.some(
    (f) => f.key === 'supportEscalationText'
  );

  const legalOrDisplayValue = readiness
    ? isControlledTest
      ? readiness.resolvedDisplay.legalNameDisplay
      : legalNameConfigured
        ? `${readiness.resolvedDisplay.legalNameDisplay} (${readiness.resolvedDisplay.supplierName})`
        : `${readiness.resolvedDisplay.supplierName} — legal entity pending supplier configuration`
    : '';

  const addressValue = readiness
    ? addressConfigured
      ? readiness.resolvedDisplay.addressOrHubDisplay
      : 'Pending supplier address / distribution hub configuration'
    : '';

  const emailValue = readiness
    ? emailConfigured
      ? readiness.resolvedDisplay.contactEmailDisplay
      : 'Supplier contact email pending configuration'
    : '';

  const phoneValue = readiness
    ? phoneConfigured
      ? readiness.resolvedDisplay.phoneDisplay
      : 'Pending supplier phone configuration'
    : '';

  const supportValue = readiness
    ? supportConfigured
      ? readiness.resolvedDisplay.supportEscalationDisplay
      : 'Pending supplier support & escalation configuration'
    : '';

  const rfqRoutingValue = readiness
    ? readiness.resolvedDisplay.rfqRoutingDisplay
    : 'RFQ destination pending supplier confirmation';

  const policyStatusValue = readiness
    ? isControlledTest
      ? readiness.resolvedDisplay.policyStatusLabel
      : readiness.approvalFlags.policiesSupplierApproved
        ? 'Supplier-approved commercial policy text'
        : 'Demo sample structures — supplier policy approval pending'
    : 'Demo policy placeholders — supplier configuration required';

  const pricingPostureValue = readiness
    ? readiness.resolvedDisplay.pricingPostureDisplay
    : 'Sample demonstration CAD tiers — supplier pricing approval pending';

  const compatibilityApproverValue = readiness
    ? readiness.resolvedDisplay.compatibilityApproverDisplay
    : 'Demo sample fitment only — compatibility-data approver pending';

  const configurationModeValue = readiness
    ? readiness.resolvedDisplay.configurationModeDisplay
    : 'Demo mode — not pilot-ready';

  const sectionNoticeText = isControlledTest
    ? 'Controlled test mode — TEST RFQs only, no commercial order, no payment, no fulfilment.'
    : policiesApproved
      ? readiness?.resolvedDisplay.policyStatusLabel ?? 'Supplier-configured commercial policies'
      : 'Demo policy placeholders — supplier configuration required.';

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
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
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
          <span
            data-testid="policies-section-notice"
            style={
              policiesApproved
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
            className="border px-3 py-1.5 text-xs font-mono-tech break-words"
          >
            {sectionNoticeText}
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
              className="min-w-0 border p-5 flex flex-col justify-between"
            >
              <div className="min-w-0">
                <div
                  style={{ color: theme.textMuted }}
                  className="text-[11px] font-mono-tech uppercase tracking-wider"
                >
                  {isControlledTest || policiesApproved ? policy.demoTag : 'Sample structure'}
                </div>
                <h3
                  style={{ color: theme.textPrimary }}
                  className="font-display text-base font-bold mt-1.5 break-words"
                >
                  {policy.title}
                </h3>
                <p
                  style={{ color: bodyTextColor }}
                  className="mt-2.5 text-xs leading-relaxed break-words"
                >
                  {isControlledTest || policiesApproved
                    ? policy.summary
                    : policy.summary.replace(/^Demo placeholder policy text:\s*/i, '')}
                </p>
              </div>

              <div style={{ borderColor: theme.border }} className="mt-5 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => onOpenPolicy(policy)}
                  style={{ color: infoColor }}
                  className="inline-flex items-center gap-1.5 py-2 min-h-[36px] text-xs font-medium hover:underline underline-offset-4 cursor-pointer"
                >
                  <span>
                    {isControlledTest
                      ? 'Read test policy'
                      : policiesApproved
                        ? 'Read policy'
                        : 'View sample structure'}
                  </span>
                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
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
            className="border p-5 sm:p-6 space-y-6"
            data-testid="supplier-readiness-panel"
          >
            <div
              style={{ borderColor: theme.border }}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4"
            >
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <div
                  style={{ color: infoColor }}
                  className="inline-flex items-center gap-2 text-xs font-mono-tech uppercase tracking-wider font-semibold"
                >
                  <Headphones className="w-4 h-4 shrink-0" aria-hidden="true" />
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
                    className="inline-flex items-center gap-1.5 border px-2.5 py-1 text-[11px] font-mono-tech uppercase tracking-wider font-semibold"
                  >
                    {readiness.isPilotReady ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {readiness.isPilotReady
                        ? 'Pilot-ready supplier configuration'
                        : isControlledTest
                          ? 'Controlled test mode — not pilot-ready'
                          : 'Not pilot-ready — demo mode'}
                    </span>
                  </span>
                )}
              </div>

              {onOpenDrawer && (
                <button
                  type="button"
                  onClick={onOpenDrawer}
                  style={{ backgroundColor: theme.ctaBg, color: theme.ctaText }}
                  className="rounded-full px-5 py-2.5 min-h-[40px] text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
                >
                  Open Fleet Quote Portal
                </button>
              )}
            </div>

            {readiness ? (
              <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4 text-xs">
                <div className="min-w-0 space-y-1">
                  <dt
                    style={{ color: theme.textMuted }}
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech uppercase tracking-wider"
                  >
                    <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Legal / Display Name</span>
                  </dt>
                  <dd
                    style={{ color: strongBodyColor }}
                    className="pl-5 font-medium leading-relaxed break-words"
                  >
                    {legalOrDisplayValue}
                  </dd>
                </div>

                <div className="min-w-0 space-y-1">
                  <dt
                    style={{ color: theme.textMuted }}
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech uppercase tracking-wider"
                  >
                    <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Address / Distribution Hub</span>
                  </dt>
                  <dd style={{ color: bodyTextColor }} className="pl-5 leading-relaxed break-words">
                    {addressValue}
                  </dd>
                </div>

                <div className="min-w-0 space-y-1">
                  <dt
                    style={{ color: theme.textMuted }}
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech uppercase tracking-wider"
                  >
                    <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Contact Email</span>
                  </dt>
                  <dd style={{ color: bodyTextColor }} className="pl-5 leading-relaxed break-words">
                    {emailValue}
                  </dd>
                </div>

                <div className="min-w-0 space-y-1">
                  <dt
                    style={{ color: theme.textMuted }}
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech uppercase tracking-wider"
                  >
                    <Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Support Phone</span>
                  </dt>
                  <dd style={{ color: bodyTextColor }} className="pl-5 leading-relaxed break-words">
                    {phoneValue}
                  </dd>
                </div>

                <div className="min-w-0 space-y-1">
                  <dt
                    style={{ color: theme.textMuted }}
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech uppercase tracking-wider"
                  >
                    <Route className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>RFQ Destination Status</span>
                  </dt>
                  <dd style={{ color: bodyTextColor }} className="pl-5 leading-relaxed break-words [overflow-wrap:anywhere]">
                    {rfqRoutingValue}
                  </dd>
                </div>

                <div className="min-w-0 space-y-1">
                  <dt
                    style={{ color: theme.textMuted }}
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech uppercase tracking-wider"
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Policy Text Status</span>
                  </dt>
                  <dd style={{ color: bodyTextColor }} className="pl-5 leading-relaxed break-words [overflow-wrap:anywhere]">
                    {policyStatusValue}
                  </dd>
                </div>

                <div className="min-w-0 space-y-1">
                  <dt
                    style={{ color: theme.textMuted }}
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech uppercase tracking-wider"
                  >
                    <Tag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Pricing Posture Status</span>
                  </dt>
                  <dd style={{ color: bodyTextColor }} className="pl-5 leading-relaxed break-words [overflow-wrap:anywhere]">
                    {pricingPostureValue}
                  </dd>
                </div>

                <div className="min-w-0 space-y-1">
                  <dt
                    style={{ color: theme.textMuted }}
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech uppercase tracking-wider"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Compatibility-Data Approver</span>
                  </dt>
                  <dd style={{ color: bodyTextColor }} className="pl-5 leading-relaxed break-words [overflow-wrap:anywhere]">
                    {compatibilityApproverValue}
                  </dd>
                </div>

                <div className="min-w-0 space-y-1">
                  <dt
                    style={{ color: theme.textMuted }}
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech uppercase tracking-wider"
                  >
                    <Headphones className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Support / Escalation</span>
                  </dt>
                  <dd style={{ color: bodyTextColor }} className="pl-5 leading-relaxed break-words [overflow-wrap:anywhere]">
                    {supportValue}
                  </dd>
                </div>

                <div className="min-w-0 space-y-1">
                  <dt
                    style={{ color: theme.textMuted }}
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech uppercase tracking-wider"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Configuration Mode</span>
                  </dt>
                  <dd style={{ color: bodyTextColor }} className="pl-5 leading-relaxed break-words [overflow-wrap:anywhere]">
                    {configurationModeValue}
                  </dd>
                </div>
              </dl>
            ) : (
              contactInfo && (
                <div className="space-y-2">
                  <p style={{ color: strongBodyColor }} className="text-sm font-medium break-words">
                    {contactInfo.regionLabel}
                  </p>
                  <div
                    style={{ color: bodyTextColor }}
                    className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs"
                  >
                    <span className="inline-flex items-center gap-1.5 break-words [overflow-wrap:anywhere]">
                      <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{contactInfo.email}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 break-words [overflow-wrap:anywhere]">
                      <Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{contactInfo.phone}</span>
                    </span>
                  </div>
                </div>
              )
            )}

            {readiness && !readiness.isPilotReady && (
              <div
                data-testid="supplier-completeness-check"
                style={{
                  backgroundColor: theme.bgElevated,
                  borderColor: theme.border,
                }}
                className="border p-4 sm:p-5 space-y-3"
              >
                {isControlledTest && readiness.isPrototypeTestComplete ? (
                  <div className="space-y-2" data-testid="controlled-test-completeness">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span
                          style={{ color: theme.textPrimary }}
                          className="text-xs font-mono-tech uppercase tracking-wider font-semibold"
                        >
                          Configuration complete for prototype testing
                        </span>
                        <span
                          style={{ color: theme.textMuted }}
                          className="text-[11px] font-mono-tech"
                        >
                          ({readiness.configuredFieldCount}/{readiness.requiredFieldCount} prototype test items configured)
                        </span>
                      </div>
                      <span
                        style={{ color: theme.badgeWarnText }}
                        className="text-[11px] font-mono-tech font-semibold"
                      >
                        Not pilot-ready · Prototype testing only
                      </span>
                    </div>
                    <p style={{ color: bodyTextColor }} className="text-xs leading-relaxed">
                      Controlled test configuration is complete for prototype testing only. It does
                      not claim supplier pilot readiness, real supplier approval, live inventory,
                      certifications, testimonials, or customer endorsements. TEST RFQs only, no
                      commercial order, no payment, no fulfilment.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span
                          style={{ color: theme.textPrimary }}
                          className="text-xs font-mono-tech uppercase tracking-wider font-semibold"
                        >
                          {isControlledTest ? 'Prototype test configuration' : 'Required before pilot'}
                        </span>
                        <span
                          style={{ color: theme.textMuted }}
                          className="text-[11px] font-mono-tech"
                        >
                          ({readiness.configuredFieldCount}/{readiness.requiredFieldCount} required
                          items configured)
                        </span>
                      </div>
                      <span
                        style={{ color: theme.badgeWarnText }}
                        className="text-[11px] font-mono-tech font-semibold"
                      >
                        Not pilot-ready · {readiness.missingFields.length}{' '}
                        {isControlledTest ? 'prototype test' : 'supplier-approved'}{' '}
                        {readiness.missingFields.length === 1 ? 'item' : 'items'} missing
                      </span>
                    </div>

                    <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2.5 text-xs">
                      {readiness.missingFields.map((field) => (
                        <li
                          key={field.key}
                          style={{ color: bodyTextColor }}
                          className="min-w-0 flex items-start gap-2 leading-relaxed"
                        >
                          <CircleAlert
                            style={{ color: theme.badgeWarnText }}
                            className="w-3.5 h-3.5 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span className="min-w-0 break-words">
                            <strong style={{ color: strongBodyColor }} className="font-semibold">
                              {field.label}:
                            </strong>{' '}
                            {field.reason}
                          </span>
                        </li>
                      ))}
                    </ul>

                    {isAstrateq && !isControlledTest && onEnterControlledTest && (
                      <div
                        style={{ borderColor: theme.border }}
                        className="pt-3 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <p style={{ color: bodyTextColor }} className="text-xs leading-relaxed">
                          Prototype testing access:{' '}
                          <strong style={{ color: strongBodyColor }}>
                            Astrateq Test Supplier (prototype only)
                          </strong>{' '}
                          runs isolated TEST RFQs without claiming supplier pilot readiness.
                        </p>
                        <a
                          href="?mode=controlled-test"
                          data-testid="enter-controlled-test-btn"
                          onClick={(e) => {
                            e.preventDefault();
                            onEnterControlledTest();
                          }}
                          style={{
                            borderColor: theme.borderStrong,
                            backgroundColor: theme.bgSurface,
                            color: theme.textPrimary,
                          }}
                          className="inline-flex items-center justify-center rounded-xs border px-3.5 py-2 min-h-[40px] text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 self-start sm:self-auto"
                        >
                          Open Controlled Test Mode
                        </a>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {isControlledTest && replayCheckAvailable && (
              <div
                data-testid="protected-replay-check-panel"
                style={{
                  backgroundColor: theme.bgElevated,
                  borderColor: theme.border,
                }}
                className="border p-4 sm:p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div
                      style={{ color: infoColor }}
                      className="text-xs font-mono-tech uppercase tracking-wider font-semibold"
                    >
                      Protected Test-Mode Idempotency Replay Check
                    </div>
                    <p style={{ color: bodyTextColor }} className="mt-1 text-xs leading-relaxed">
                      Verifies durable deduplication and payload-conflict rejection using isolated
                      test capture without sending any production email. Unavailable in public demo
                      mode.
                    </p>
                  </div>
                  <span
                    style={{
                      backgroundColor: theme.badgeWarnBg,
                      borderColor: theme.badgeWarnBorder,
                      color: theme.badgeWarnText,
                    }}
                    className="border px-2.5 py-1 text-[11px] font-mono-tech uppercase tracking-wider shrink-0"
                  >
                    Test Mode Only · Protected
                  </span>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const trimmed = replayToken.trim();
                    if (!trimmed) {
                      setReplayError('Enter a server verification access token to run this check.');
                      return;
                    }
                    setReplayLoading(true);
                    setReplayError(null);
                    try {
                      const res = await fetch('/api/rfq/test-evidence/replay-check', {
                        method: 'POST',
                        headers: {
                          'Content-Type': 'application/json',
                          Authorization: `Bearer ${trimmed}`,
                        },
                        body: JSON.stringify({
                          storefrontId: 'astrateq',
                          rfqMode: 'controlled-test',
                        }),
                      });
                      const json = (await res.json().catch(() => null)) as
                        | (ReplayCheckReport & { error?: string })
                        | null;
                      if (!res.ok || !json) {
                        setReplayResult(null);
                        setReplayError(
                          json?.error ||
                            `Verification check failed (HTTP ${res.status}).`
                        );
                        return;
                      }
                      setReplayResult(json);
                    } catch {
                      setReplayResult(null);
                      setReplayError('Unable to reach the protected verification service.');
                    } finally {
                      setReplayLoading(false);
                    }
                  }}
                  className="flex flex-col sm:flex-row sm:items-end gap-3"
                >
                  <div className="flex-1 min-w-0">
                    <label
                      htmlFor="replay-check-token"
                      style={{ color: theme.textSecondary }}
                      className="block text-[11px] font-mono-tech uppercase tracking-wider mb-1.5"
                    >
                      Test verification access token
                    </label>
                    <input
                      id="replay-check-token"
                      data-testid="replay-check-token-input"
                      type="password"
                      autoComplete="off"
                      value={replayToken}
                      onChange={(e) => {
                        setReplayToken(e.target.value);
                        if (replayError) setReplayError(null);
                      }}
                      placeholder="Enter server access token..."
                      style={{
                        backgroundColor: theme.bgInput,
                        borderColor: theme.borderStrong,
                        color: theme.textPrimary,
                      }}
                      className="w-full h-11 rounded-xs border px-3 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={replayLoading}
                    data-testid="run-replay-check-btn"
                    style={{ backgroundColor: theme.ctaBg, color: theme.ctaText }}
                    className="inline-flex items-center justify-center rounded-xs px-4 py-2.5 min-h-[44px] text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {replayLoading ? 'Running Check...' : 'Run Replay Check'}
                  </button>
                </form>

                {replayError && (
                  <div
                    role="alert"
                    data-testid="replay-check-error"
                    style={{
                      backgroundColor: theme.badgeWarnBg,
                      borderColor: theme.badgeWarnBorder,
                      color: theme.badgeWarnText,
                    }}
                    className="border p-3 text-xs"
                  >
                    {replayError}
                  </div>
                )}

                {replayResult && (
                  <div
                    data-testid="replay-check-result"
                    style={{
                      backgroundColor: theme.bgSurface,
                      borderColor: replayResult.ok ? theme.badgeVerifiedBorder : theme.badgeWarnBorder,
                    }}
                    className="border p-3.5 space-y-2 text-xs"
                  >
                    <div
                      style={{
                        color: replayResult.ok ? theme.badgeVerifiedText : theme.badgeWarnText,
                      }}
                      className="font-mono-tech uppercase tracking-wider font-semibold text-[11px]"
                    >
                      {replayResult.ok
                        ? 'Idempotency Replay & Conflict Proof Passed (Secrets Redacted)'
                        : 'Idempotency Verification Failed'}
                    </div>
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono-tech">
                      <div className="min-w-0 break-words">
                        <dt style={{ color: theme.textMuted }}>Storage mechanism</dt>
                        <dd style={{ color: strongBodyColor }}>
                          {replayResult.storage?.backend} (durable:{' '}
                          {replayResult.storage?.durable ? 'yes' : 'no'})
                        </dd>
                      </div>
                      <div className="min-w-0 break-words">
                        <dt style={{ color: theme.textMuted }}>Production email dispatch</dt>
                        <dd style={{ color: strongBodyColor }}>
                          {replayResult.productionEmailBypassed ? 'Bypassed (0 sent)' : 'Active'}
                        </dd>
                      </div>
                      <div className="min-w-0 break-words">
                        <dt style={{ color: theme.textMuted }}>Stored RFQ reference</dt>
                        <dd style={{ color: strongBodyColor }}>{replayResult.quoteId ?? 'N/A'}</dd>
                      </div>
                      <div className="min-w-0 break-words">
                        <dt style={{ color: theme.textMuted }}>Provider status &amp; message ID</dt>
                        <dd style={{ color: strongBodyColor }}>
                          {replayResult.providerStatus ?? 'unknown'} ·{' '}
                          {replayResult.providerMessageId ?? 'none'}
                        </dd>
                      </div>
                      <div className="min-w-0 break-words">
                        <dt style={{ color: theme.textMuted }}>Duplicate replay check</dt>
                        <dd style={{ color: strongBodyColor }}>
                          HTTP {replayResult.replayHttpStatus} ({replayResult.replayCode}) ·{' '}
                          {replayResult.storedRecordCount} record, {replayResult.providerSendCount}{' '}
                          send
                        </dd>
                      </div>
                      <div className="min-w-0 break-words">
                        <dt style={{ color: theme.textMuted }}>Conflict rejection check</dt>
                        <dd style={{ color: strongBodyColor }}>
                          HTTP {replayResult.conflictHttpStatus} ({replayResult.conflictCode}) · 0
                          extra sends
                        </dd>
                      </div>
                      <div className="min-w-0 sm:col-span-2 [overflow-wrap:anywhere]">
                        <dt style={{ color: theme.textMuted }}>
                          Idempotency key / payload hash / created timestamp
                        </dt>
                        <dd style={{ color: bodyTextColor }}>
                          {replayResult.idempotencyKey} · {replayResult.payloadHash} ·{' '}
                          {replayResult.createdAt}
                        </dd>
                      </div>
                    </dl>
                  </div>
                )}
              </div>
            )}

            {isControlledTest && !replayCheckAvailable && (
              <div
                data-testid="replay-check-unavailable-notice"
                style={{
                  backgroundColor: theme.bgElevated,
                  borderColor: theme.border,
                }}
                className="border p-4 sm:p-5 space-y-1.5"
              >
                <div
                  style={{ color: infoColor }}
                  className="text-xs font-mono-tech uppercase tracking-wider font-semibold"
                >
                  Protected Test-Mode Idempotency Replay Check
                </div>
                <p style={{ color: bodyTextColor }} className="text-xs leading-relaxed">
                  Verifies durable deduplication and payload-conflict rejection using isolated test
                  capture without sending any production email, and is unavailable in public demo
                  mode. Waiting for a configured server access token and active durable storage
                  before the check can be run here.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};


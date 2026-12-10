import React from 'react';
import { ArrowDown, ArrowRight } from 'lucide-react';
import type { ProcessStepItem, StorefrontId, StorefrontTheme } from '../data/storefronts';
import {
  checkSupplierConfigurationCompleteness,
  type SupplierConfiguration,
} from '../data/supplierConfig';

interface ProcessSectionProps {
  theme: StorefrontTheme;
  steps: ProcessStepItem[];
  storefrontId?: StorefrontId;
  supplierConfig?: SupplierConfiguration;
}

export const ProcessSection: React.FC<ProcessSectionProps> = ({
  theme,
  steps,
  storefrontId,
  supplierConfig,
}) => {
  const infoColor = theme.isLight ? theme.accentPrimary : theme.accentInfo;
  const upfitHubConfigPending =
    storefrontId === 'truenorth' &&
    Boolean(
      supplierConfig &&
        checkSupplierConfigurationCompleteness(supplierConfig).missingFields.some(
          (f) => f.key === 'supplierAddressOrHub'
        )
    );

  return (
    <section
      id="process"
      style={{
        backgroundColor: theme.isLight ? theme.bgElevated : theme.bgInput,
        borderColor: theme.border,
      }}
      className="border-b scroll-mt-16"
    >
      <div className="mx-auto max-w-[1360px] px-4 sm:px-6 py-12 sm:py-14">
        <div className="mb-7 sm:mb-8">
          <p
            style={{ color: infoColor }}
            className="text-xs font-mono-tech uppercase tracking-[0.16em]"
          >
            03 · Deployment Workflow
          </p>
          <h2
            style={{ color: theme.textPrimary }}
            className="font-display text-2xl sm:text-3xl font-bold mt-1"
          >
            From Spec to Deployment
          </h2>
        </div>

        <div className="relative">
          {/* Subtle desktop progression line behind step headers */}
          <div
            aria-hidden="true"
            style={{ backgroundColor: theme.borderStrong }}
            className="hidden md:block absolute top-7 left-[16%] right-[16%] h-px pointer-events-none"
          />

          <div className="relative grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-6">
            {steps.map((item, idx) => {
              const hasNextStep = idx < steps.length - 1;
              let displayTitle = item.title;
              let displayDescription = item.description;
              if (upfitHubConfigPending) {
                if (item.step === '01') {
                  displayTitle = 'Preview sample hub, chassis & trade';
                  displayDescription =
                    'Preview sample scenario hub options (supplier hub configuration pending), specify vehicle make/model/use, and identify the required equipment bundle.';
                } else if (item.step === '03') {
                  displayTitle = 'Submit demonstration upfit RFQ';
                  displayDescription =
                    'Submit your vehicle groups and upfitting scope to the demonstration RFQ intake (supplier hub scheduling inactive while hub configuration is pending).';
                }
              }

              return (
                <div
                  key={item.step}
                  data-testid={
                    storefrontId === 'truenorth' ? `truenorth-process-step-${item.step}` : undefined
                  }
                  style={{
                    backgroundColor: theme.bgSurface,
                    borderColor: theme.border,
                  }}
                  className="min-w-0 border p-5 sm:p-6 flex flex-col justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        style={{ color: infoColor }}
                        className="font-mono-tech text-xs font-semibold tracking-widest"
                      >
                        STEP {item.step}
                      </span>
                      {hasNextStep ? (
                        <span
                          style={{ color: theme.textMuted }}
                          className="inline-flex items-center gap-1 text-[10px] font-mono-tech uppercase tracking-wider"
                          aria-hidden="true"
                        >
                          <span>Next</span>
                          <ArrowRight className="hidden md:inline-block w-3.5 h-3.5" />
                          <ArrowDown className="md:hidden w-3.5 h-3.5" />
                        </span>
                      ) : (
                        <span
                          style={{ color: theme.textMuted }}
                          className="text-[10px] font-mono-tech uppercase tracking-wider"
                        >
                          Quote review
                        </span>
                      )}
                    </div>

                    <h3
                      style={{ color: theme.textPrimary }}
                      className="font-display text-lg font-bold mt-2 break-words"
                    >
                      {displayTitle}
                    </h3>
                    <p
                      style={{ color: theme.textSecondary }}
                      className="mt-2.5 text-sm leading-relaxed break-words"
                    >
                      {displayDescription}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div
          style={{ borderColor: theme.border }}
          className="mt-6 pt-5 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <p
            style={{ color: theme.textMuted }}
            className="text-xs leading-relaxed break-words"
          >
            {supplierConfig?.configurationStatus === 'controlled-test'
              ? 'Published CAD tiers are sample CAD tiers approved for prototype testing only — TEST RFQs only, no commercial order, no payment, no fulfilment.'
              : 'Published CAD tiers represent sample demonstration pricing only — final pricing, availability, and vehicle compatibility require supplier confirmation.'}
          </p>
          <a
            href="#fitment"
            style={{
              borderColor: theme.borderStrong,
              color: theme.textPrimary,
              backgroundColor: theme.bgSurface,
            }}
            className="inline-flex items-center justify-center gap-2 rounded-xs border px-4 py-2.5 min-h-[40px] text-xs font-medium hover:opacity-85 transition-opacity whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <span>Start with vehicle fitment</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </a>
        </div>
      </div>
    </section>
  );
};

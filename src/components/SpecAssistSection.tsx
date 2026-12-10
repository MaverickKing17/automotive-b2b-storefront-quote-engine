import React, { useEffect, useState } from 'react';
import { Send, TerminalSquare } from 'lucide-react';
import type { StorefrontConfig } from '../data/storefronts';
import { answerSpecAssistQuestion, type SpecAssistAnswer } from '../utils/specAssistEngine';

interface Exchange {
  id: string;
  question: string;
  response: SpecAssistAnswer;
}

export const SpecAssistSection: React.FC<{ storefront: StorefrontConfig }> = ({ storefront }) => {
  const { theme, specAssistPrompts, specAssistPlaceholder } = storefront;
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<Exchange[]>(() => [
    {
      id: `init-${storefront.id}`,
      question: specAssistPrompts[0],
      response: answerSpecAssistQuestion(specAssistPrompts[0], storefront.id),
    },
  ]);

  useEffect(() => {
    const initialPrompt = storefront.specAssistPrompts[0];
    setInput('');
    setHistory([
      {
        id: `init-${storefront.id}`,
        question: initialPrompt,
        response: answerSpecAssistQuestion(initialPrompt, storefront.id),
      },
    ]);
  }, [storefront.id, storefront.specAssistPrompts]);

  const infoColor = theme.isLight ? theme.accentPrimary : theme.accentInfo;

  const submitQuestion = (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    if (!trimmed) return;
    const response = answerSpecAssistQuestion(trimmed, storefront.id);
    setHistory((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        question: trimmed,
        response,
      },
    ]);
    setInput('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitQuestion(input);
  };

  return (
    <section
      id="spec-assist"
      style={{
        backgroundColor: theme.bgCanvas,
        borderColor: theme.border,
      }}
      className="border-b scroll-mt-16"
    >
      <div className="mx-auto max-w-[1360px] px-4 sm:px-6 py-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="min-w-0 lg:col-span-5">
            <p
              style={{ color: infoColor }}
              className="text-xs font-mono-tech uppercase tracking-[0.16em]"
            >
              04 · Technical &amp; Deployment Reference
            </p>
            <h2
              style={{ color: theme.textPrimary }}
              className="font-display text-2xl sm:text-3xl font-bold mt-1"
            >
              Spec Assist
            </h2>
            <p
              style={{ color: theme.textSecondary }}
              className="mt-3 text-sm leading-relaxed"
            >
              {storefront.supplierConfig.configurationStatus === 'controlled-test'
                ? `Helps you review available ${storefront.brandName} product specifications, sample CAD tier tables, and sample deployment details. Responses are grounded strictly in published catalogue records for prototype testing only; TEST RFQs only (not pilot-ready).`
                : `Helps you review available ${storefront.brandName} product specifications, CAD tier tables, and sample deployment details. Responses are grounded strictly in published demonstration catalogue records and route unverified items for supplier confirmation.`}
            </p>

            <div className="mt-6">
              <div
                style={{ color: theme.textMuted }}
                className="text-[11px] font-mono-tech uppercase tracking-wider mb-2.5"
              >
                Example queries
              </div>
              <div className="flex flex-col gap-2">
                {specAssistPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => submitQuestion(prompt)}
                    style={{
                      backgroundColor: theme.bgSurface,
                      borderColor: theme.border,
                      color: theme.textPrimary,
                    }}
                    className="text-left border px-3.5 py-2.5 text-xs hover:opacity-85 transition-opacity cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div
            style={{
              backgroundColor: theme.bgSurface,
              borderColor: theme.border,
            }}
            className="min-w-0 lg:col-span-7 border flex flex-col"
          >
            <div
              style={{
                backgroundColor: theme.bgElevated,
                borderColor: theme.border,
              }}
              className="flex flex-wrap items-center justify-between gap-2 border-b px-4 sm:px-5 py-3"
            >
              <span
                style={{ color: infoColor }}
                className="inline-flex items-center gap-2 text-xs font-mono-tech uppercase tracking-wider font-semibold"
              >
                <TerminalSquare className="w-4 h-4" aria-hidden="true" />
                <span>Spec Assist · {storefront.brandTitleMain} Catalog Lookup</span>
              </span>
              <span style={{ color: theme.textMuted }} className="text-[11px] font-mono-tech">
                Spec Assist is a catalogue lookup, not a live AI backend.
              </span>
            </div>

            <div
              data-testid="spec-assist-transcript"
              role="log"
              aria-live="polite"
              aria-label="Spec Assist responses"
              className="p-4 sm:p-5 space-y-5 max-h-[460px] overflow-y-auto"
            >
              {history.map((item) => (
                <div
                  key={item.id}
                  style={{ borderColor: theme.border }}
                  className="space-y-3 border-b pb-5 last:border-b-0 last:pb-0"
                >
                  <div
                    style={{ color: theme.textSecondary }}
                    className="text-xs font-mono-tech break-words [overflow-wrap:anywhere]"
                  >
                    QUERY: <span style={{ color: theme.textPrimary }}>{item.question}</span>
                  </div>
                  <div
                    style={{
                      backgroundColor: theme.bgCanvas,
                      borderColor:
                        item.response.isFitmentResponse && !item.response.isVerifiedFitment
                          ? theme.badgeWarnBorder
                          : theme.border,
                      color: theme.textPrimary,
                    }}
                    className="border p-3 sm:p-3.5 space-y-2.5"
                  >
                    {item.response.sections.map((section) => {
                      const isWarn = section.tone === 'warning';
                      const isVerified = section.tone === 'verified';
                      const isMuted = section.tone === 'muted';
                      const cardBg = isWarn
                        ? theme.badgeWarnBg
                        : isVerified
                          ? theme.badgeVerifiedBg
                          : isMuted
                            ? theme.bgElevated
                            : theme.bgSurface;
                      const cardBorder = isWarn
                        ? theme.badgeWarnBorder
                        : isVerified
                          ? theme.badgeVerifiedBorder
                          : theme.border;
                      const headingColor = isWarn
                        ? theme.badgeWarnText
                        : isVerified
                          ? theme.badgeVerifiedText
                          : isMuted
                            ? theme.textSecondary
                            : infoColor;

                      return (
                        <div
                          key={section.title}
                          style={{
                            backgroundColor: cardBg,
                            borderColor: cardBorder,
                          }}
                          className="border p-2.5 sm:p-3"
                        >
                          <div
                            style={{ color: headingColor }}
                            className="text-[11px] font-mono-tech uppercase tracking-wider font-semibold"
                          >
                            {section.title}
                          </div>
                          <ul
                            style={{ color: theme.textPrimary }}
                            className="mt-1.5 list-disc pl-4 space-y-1 text-xs leading-relaxed break-words [overflow-wrap:anywhere]"
                          >
                            {section.items.map((bullet, idx) => (
                              <li key={`${section.title}-${idx}`}>{bullet}</li>
                            ))}
                          </ul>
                        </div>
                      );
                    })}
                    <div
                      style={{
                        borderColor: theme.border,
                        color: theme.textMuted,
                      }}
                      className="border-t pt-2 text-[11px] font-mono-tech leading-relaxed break-words [overflow-wrap:anywhere]"
                    >
                      {item.response.sourceNote}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={handleSubmit}
              style={{
                backgroundColor: theme.bgElevated,
                borderColor: theme.border,
              }}
              className="border-t p-4 flex flex-col sm:flex-row gap-3"
            >
              <label htmlFor="spec-assist-input" className="sr-only">
                Ask Spec Assist about hardware specs or vehicle fitment
              </label>
              <input
                id="spec-assist-input"
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={specAssistPlaceholder}
                style={{
                  backgroundColor: theme.bgInput,
                  borderColor: theme.borderStrong,
                  color: theme.textPrimary,
                }}
                className="min-w-0 w-full sm:flex-1 h-11 rounded-xs border px-3.5 text-sm"
              />
              <button
                type="submit"
                style={{
                  backgroundColor: theme.isLight ? '#0F172A' : '#F2EFE9',
                  color: theme.isLight ? '#FFFFFF' : '#111417',
                  borderColor: theme.isLight ? '#0F172A' : '#F2EFE9',
                }}
                className="inline-flex items-center justify-center gap-2 h-11 rounded-xs border px-5 text-xs font-semibold uppercase tracking-wider hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Ask Spec Assist</span>
              </button>
            </form>
          </div>
        </div>
      </div>
    </section>
  );
};

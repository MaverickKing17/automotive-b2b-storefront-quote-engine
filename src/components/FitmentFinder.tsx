import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Car,
  CheckCircle2,
  HelpCircle,
  Plus,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  formatCad,
  getTier1Price,
} from '../data/clientConfig';
import {
  evaluateStorefrontVehicleFitment,
  getProductBySkuForStorefront,
  STOREFRONTS,
  type StorefrontId,
  type StorefrontTheme,
} from '../data/storefronts';
import {
  parsePositiveWholeNumber,
  type ManualVehicleErrors,
} from '../utils/rfqValidation';
import type {
  CheckedVehicleSelection,
  FitmentEvaluation,
  VehicleSelection,
} from '../types/quote';

interface FitmentFinderProps {
  theme: StorefrontTheme;
  storefrontId?: StorefrontId;
  recommendedAddonSku?: string;
  layout?: 'docked-vertical' | 'horizontal-bar';
  onAttachVehicle: (vehicle: VehicleSelection, quantity?: number) => void;
  onAddProduct: (sku: string) => void;
  onOpenDrawer?: () => void;
  attachedGroupCount: number;
  checkedVehicle?: CheckedVehicleSelection | null;
  onCheckedVehicleChange?: (checked: CheckedVehicleSelection | null) => void;
  resetNonce?: number;
}

export const FitmentFinder: React.FC<FitmentFinderProps> = ({
  theme,
  storefrontId = 'astrateq',
  recommendedAddonSku,
  layout = 'docked-vertical',
  onAttachVehicle,
  onAddProduct,
  onOpenDrawer,
  attachedGroupCount,
  checkedVehicle = null,
  onCheckedVehicleChange,
  resetNonce = 0,
}) => {
  const [year, setYear] = useState(checkedVehicle?.year ?? '');
  const [make, setMake] = useState(checkedVehicle?.make ?? '');
  const [model, setModel] = useState(checkedVehicle?.model ?? '');
  const [vehicleClass, setVehicleClass] = useState(checkedVehicle?.vehicleClass ?? '');
  const [qtyDraft, setQtyDraft] = useState('1');
  const [fieldErrors, setFieldErrors] = useState<Omit<ManualVehicleErrors, 'qty'>>({});
  const [qtyError, setQtyError] = useState<string | null>(null);
  const [result, setResult] = useState<FitmentEvaluation | null>(() =>
    checkedVehicle
      ? evaluateStorefrontVehicleFitment(storefrontId, checkedVehicle, checkedVehicle.powerSource)
      : null
  );
  const [attachedNotice, setAttachedNotice] = useState<string | null>(null);
  const [harnessAddedNotice, setHarnessAddedNotice] = useState(false);

  const prevResetNonceRef = useRef<number>(resetNonce);
  const yearRef = useRef<HTMLSelectElement | null>(null);
  const makeRef = useRef<HTMLSelectElement | null>(null);
  const modelRef = useRef<HTMLSelectElement | null>(null);
  const classRef = useRef<HTMLSelectElement | null>(null);
  const qtyRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (prevResetNonceRef.current !== resetNonce) {
      prevResetNonceRef.current = resetNonce;
      setYear('');
      setMake('');
      setModel('');
      setVehicleClass('');
      setQtyDraft('1');
      setFieldErrors({});
      setQtyError(null);
      setResult(null);
      setAttachedNotice(null);
      setHarnessAddedNotice(false);
    }
  }, [resetNonce]);

  const storefront = STOREFRONTS[storefrontId] ?? STOREFRONTS.astrateq;
  const availableModels = make
    ? storefront.fitmentOptions.modelsByMake[make] ?? storefront.fitmentOptions.allModelsFallback
    : storefront.fitmentOptions.allModelsFallback;

  const allFourChosen = Boolean(year && make && model && vehicleClass);
  const hasAnySelection = Boolean(year || make || model || vehicleClass || result);
  const isHorizontal = layout === 'horizontal-bar';

  const handleYearChange = (nextYear: string) => {
    setYear(nextYear);
    if (nextYear) {
      setFieldErrors((prev) => ({ ...prev, year: undefined }));
    }
    setResult(null);
    setAttachedNotice(null);
    setHarnessAddedNotice(false);
    onCheckedVehicleChange?.(null);
  };

  const handleMakeChange = (nextMake: string) => {
    setMake(nextMake);
    setModel('');
    if (nextMake) {
      setFieldErrors((prev) => ({ ...prev, make: undefined }));
    }
    setResult(null);
    setAttachedNotice(null);
    setHarnessAddedNotice(false);
    onCheckedVehicleChange?.(null);
  };

  const handleModelChange = (nextModel: string) => {
    setModel(nextModel);
    if (nextModel) {
      setFieldErrors((prev) => ({ ...prev, model: undefined }));
    }
    setResult(null);
    setAttachedNotice(null);
    setHarnessAddedNotice(false);
    onCheckedVehicleChange?.(null);
  };

  const handleClassChange = (nextClass: string) => {
    setVehicleClass(nextClass);
    if (nextClass) {
      setFieldErrors((prev) => ({ ...prev, vehicleClass: undefined }));
    }
    setResult(null);
    setAttachedNotice(null);
    setHarnessAddedNotice(false);
    onCheckedVehicleChange?.(null);
  };

  const handleClear = () => {
    setYear('');
    setMake('');
    setModel('');
    setVehicleClass('');
    setQtyDraft('1');
    setFieldErrors({});
    setQtyError(null);
    setResult(null);
    setAttachedNotice(null);
    setHarnessAddedNotice(false);
    onCheckedVehicleChange?.(null);
  };

  const validateVehicleDropdowns = (): boolean => {
    const nextErrors: Omit<ManualVehicleErrors, 'qty'> = {};
    if (!year) nextErrors.year = 'Select a vehicle year.';
    if (!make) nextErrors.make = 'Select a vehicle make.';
    if (!model) nextErrors.model = 'Select a vehicle model.';
    if (!vehicleClass) nextErrors.vehicleClass = 'Select a vehicle class.';

    setFieldErrors(nextErrors);

    if (nextErrors.year) {
      yearRef.current?.focus();
      return false;
    }
    if (nextErrors.make) {
      makeRef.current?.focus();
      return false;
    }
    if (nextErrors.model) {
      modelRef.current?.focus();
      return false;
    }
    if (nextErrors.vehicleClass) {
      classRef.current?.focus();
      return false;
    }
    return true;
  };

  const handleCheckCompatibility = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateVehicleDropdowns()) return;
    const selectedVehicle: VehicleSelection = {
      year,
      make,
      model,
      vehicleClass,
    };
    const evaluation = evaluateStorefrontVehicleFitment(storefrontId, selectedVehicle);
    setResult(evaluation);
    setAttachedNotice(null);
    setHarnessAddedNotice(false);
    onCheckedVehicleChange?.(selectedVehicle);
  };

  const handleAttach = () => {
    if (!validateVehicleDropdowns()) return;
    const qtyCheck = parsePositiveWholeNumber(qtyDraft, 'vehicle');
    if (!qtyCheck.valid) {
      setQtyError(qtyCheck.error);
      setAttachedNotice(null);
      qtyRef.current?.focus();
      return;
    }
    setQtyError(null);
    onAttachVehicle({ year, make, model, vehicleClass }, qtyCheck.value);
    setAttachedNotice(
      `${qtyCheck.value} × ${year} ${make} ${model} (${vehicleClass}) attached as a vehicle group.`
    );
  };

  const targetAddonSku = recommendedAddonSku ?? result?.recommendedHarnessSku;
  const recommendedHarness =
    result && targetAddonSku
      ? getProductBySkuForStorefront(storefrontId, targetAddonSku)
      : undefined;

  const selectStyle: React.CSSProperties = isHorizontal
    ? {
        backgroundColor: theme.bgInput,
        borderColor: theme.borderStrong,
        color: theme.textPrimary,
      }
    : {
        backgroundColor: '#0E1726',
        borderColor: '#25354B',
        color: theme.textPrimary,
      };

  const checkBtnStyle: React.CSSProperties = isHorizontal
    ? allFourChosen
      ? {
          backgroundColor: theme.ctaBg,
          color: theme.ctaText,
          borderColor: theme.ctaBg,
        }
      : {
          backgroundColor: theme.bgElevated,
          color: theme.textMuted,
          borderColor: theme.border,
        }
    : allFourChosen
      ? {
          backgroundColor: '#FACC15',
          color: '#090E16',
          borderColor: '#FACC15',
        }
      : {
          backgroundColor: 'rgba(250, 204, 21, 0.35)',
          color: '#E2E8F0',
          borderColor: 'rgba(250, 204, 21, 0.45)',
        };

  return (
    <div id="fitment" className="scroll-mt-20">
      <div
        style={
          isHorizontal
            ? {
                backgroundColor: theme.bgSurface,
                borderColor: theme.border,
              }
            : {
                backgroundColor: 'rgba(11, 18, 29, 0.90)',
                borderColor: '#1F3147',
              }
        }
        className={`rounded-xl border ${
          isHorizontal ? 'p-5 shadow-sm' : 'backdrop-blur-md shadow-2xl p-4'
        }`}
      >
        {/* Header */}
        <div
          style={{ borderColor: isHorizontal ? theme.border : '#1B283C' }}
          className="flex flex-wrap items-center justify-between gap-2.5 border-b pb-3 mb-3"
        >
          <div className="flex items-center gap-2.5">
            <div
              style={{
                borderColor: `${theme.isLight ? theme.accentPrimary : theme.accentInfo}55`,
                backgroundColor: `${theme.isLight ? theme.accentPrimary : theme.accentInfo}1A`,
              }}
              className="w-7 h-7 rounded-md border flex items-center justify-center shrink-0"
            >
              <Car
                style={{ color: theme.isLight ? theme.accentPrimary : theme.accentInfo }}
                className="w-4 h-4"
                aria-hidden="true"
              />
            </div>
            <h2
              style={{ color: theme.textPrimary }}
              className="font-display text-sm font-bold leading-tight"
            >
              Vehicle Fitment Finder
            </h2>
          </div>
          {hasAnySelection || isHorizontal ? (
            <div className="flex items-center gap-3">
              {isHorizontal && (
                <span style={{ color: theme.textMuted }} className="text-[11px] font-mono-tech">
                  {storefront.demoNote}
                </span>
              )}
              {hasAnySelection && (
                <button
                  type="button"
                  data-testid="fitment-clear-btn"
                  aria-label="Clear selected vehicle"
                  onClick={handleClear}
                  style={{ color: isHorizontal ? theme.textPrimary : '#CBD5E1' }}
                  className="inline-flex items-center px-2 py-1 min-h-[36px] text-xs font-medium underline underline-offset-4 hover:opacity-80 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          ) : null}
        </div>

        {/* Form */}
        {isHorizontal ? (
          <form
            noValidate
            onSubmit={handleCheckCompatibility}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-start"
          >
            <div>
              <label
                htmlFor="fitment-year"
                style={{ color: theme.textSecondary }}
                className="block text-[11px] font-mono-tech uppercase mb-1"
              >
                Year
              </label>
              <select
                ref={yearRef}
                id="fitment-year"
                aria-invalid={Boolean(fieldErrors.year)}
                aria-describedby={fieldErrors.year ? 'fitment-year-error' : undefined}
                value={year}
                onChange={(e) => handleYearChange(e.target.value)}
                style={{
                  ...selectStyle,
                  borderColor: fieldErrors.year ? theme.badgeWarnBorder : selectStyle.borderColor,
                }}
                className="w-full h-9 rounded-lg border px-2.5 text-xs"
              >
                <option value="">Select Year</option>
                {storefront.fitmentOptions.years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              {fieldErrors.year && (
                <p
                  id="fitment-year-error"
                  role="alert"
                  style={{ color: theme.badgeWarnText }}
                  className="text-[11px] font-medium mt-1"
                >
                  {fieldErrors.year}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="fitment-make"
                style={{ color: theme.textSecondary }}
                className="block text-[11px] font-mono-tech uppercase mb-1"
              >
                Make
              </label>
              <select
                ref={makeRef}
                id="fitment-make"
                aria-invalid={Boolean(fieldErrors.make)}
                aria-describedby={fieldErrors.make ? 'fitment-make-error' : undefined}
                value={make}
                onChange={(e) => handleMakeChange(e.target.value)}
                style={{
                  ...selectStyle,
                  borderColor: fieldErrors.make ? theme.badgeWarnBorder : selectStyle.borderColor,
                }}
                className="w-full h-9 rounded-lg border px-2.5 text-xs"
              >
                <option value="">Select Make</option>
                {storefront.fitmentOptions.makes.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              {fieldErrors.make && (
                <p
                  id="fitment-make-error"
                  role="alert"
                  style={{ color: theme.badgeWarnText }}
                  className="text-[11px] font-medium mt-1"
                >
                  {fieldErrors.make}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="fitment-model"
                style={{ color: theme.textSecondary }}
                className="block text-[11px] font-mono-tech uppercase mb-1"
              >
                Model
              </label>
              <select
                ref={modelRef}
                id="fitment-model"
                aria-invalid={Boolean(fieldErrors.model)}
                aria-describedby={fieldErrors.model ? 'fitment-model-error' : undefined}
                value={model}
                onChange={(e) => handleModelChange(e.target.value)}
                style={{
                  ...selectStyle,
                  borderColor: fieldErrors.model ? theme.badgeWarnBorder : selectStyle.borderColor,
                }}
                className="w-full h-9 rounded-lg border px-2.5 text-xs"
              >
                <option value="">Select Model</option>
                {availableModels.map((mod) => (
                  <option key={mod} value={mod}>
                    {mod}
                  </option>
                ))}
              </select>
              {fieldErrors.model && (
                <p
                  id="fitment-model-error"
                  role="alert"
                  style={{ color: theme.badgeWarnText }}
                  className="text-[11px] font-medium mt-1"
                >
                  {fieldErrors.model}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="fitment-class"
                style={{ color: theme.textSecondary }}
                className="block text-[11px] font-mono-tech uppercase mb-1"
              >
                Class
              </label>
              <select
                ref={classRef}
                id="fitment-class"
                aria-invalid={Boolean(fieldErrors.vehicleClass)}
                aria-describedby={fieldErrors.vehicleClass ? 'fitment-class-error' : undefined}
                value={vehicleClass}
                onChange={(e) => handleClassChange(e.target.value)}
                style={{
                  ...selectStyle,
                  borderColor: fieldErrors.vehicleClass
                    ? theme.badgeWarnBorder
                    : selectStyle.borderColor,
                }}
                className="w-full h-9 rounded-lg border px-2.5 text-xs"
              >
                <option value="">Select Class</option>
                {storefront.fitmentOptions.vehicleClasses.map((vc) => (
                  <option key={vc} value={vc}>
                    {vc}
                  </option>
                ))}
              </select>
              {fieldErrors.vehicleClass && (
                <p
                  id="fitment-class-error"
                  role="alert"
                  style={{ color: theme.badgeWarnText }}
                  className="text-[11px] font-medium mt-1"
                >
                  {fieldErrors.vehicleClass}
                </p>
              )}
            </div>

            <div className="lg:pt-[20px]">
              <button
                type="submit"
                style={checkBtnStyle}
                className="w-full h-9 rounded-full border px-4 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-95 cursor-pointer whitespace-nowrap"
              >
                <span>Check Compatibility</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </form>
        ) : (
          <form noValidate onSubmit={handleCheckCompatibility} className="space-y-2">
            <div>
              <div className="grid grid-cols-[50px_1fr] items-center gap-2.5">
                <label
                  htmlFor="fitment-year"
                  style={{ color: theme.textSecondary }}
                  className="text-xs font-medium"
                >
                  Year
                </label>
                <select
                  ref={yearRef}
                  id="fitment-year"
                  aria-invalid={Boolean(fieldErrors.year)}
                  aria-describedby={fieldErrors.year ? 'fitment-year-error' : undefined}
                  value={year}
                  onChange={(e) => handleYearChange(e.target.value)}
                  style={{
                    ...selectStyle,
                    borderColor: fieldErrors.year ? theme.badgeWarnBorder : selectStyle.borderColor,
                  }}
                  className="w-full h-9 rounded-md border px-2.5 text-xs"
                >
                  <option value="">Select Year</option>
                  {storefront.fitmentOptions.years.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
              {fieldErrors.year && (
                <p
                  id="fitment-year-error"
                  role="alert"
                  style={{ color: theme.badgeWarnText }}
                  className="text-[11px] font-medium mt-1 pl-[60px]"
                >
                  {fieldErrors.year}
                </p>
              )}
            </div>

            <div>
              <div className="grid grid-cols-[50px_1fr] items-center gap-2.5">
                <label
                  htmlFor="fitment-make"
                  style={{ color: theme.textSecondary }}
                  className="text-xs font-medium"
                >
                  Make
                </label>
                <select
                  ref={makeRef}
                  id="fitment-make"
                  aria-invalid={Boolean(fieldErrors.make)}
                  aria-describedby={fieldErrors.make ? 'fitment-make-error' : undefined}
                  value={make}
                  onChange={(e) => handleMakeChange(e.target.value)}
                  style={{
                    ...selectStyle,
                    borderColor: fieldErrors.make ? theme.badgeWarnBorder : selectStyle.borderColor,
                  }}
                  className="w-full h-9 rounded-md border px-2.5 text-xs"
                >
                  <option value="">Select Make</option>
                  {storefront.fitmentOptions.makes.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              {fieldErrors.make && (
                <p
                  id="fitment-make-error"
                  role="alert"
                  style={{ color: theme.badgeWarnText }}
                  className="text-[11px] font-medium mt-1 pl-[60px]"
                >
                  {fieldErrors.make}
                </p>
              )}
            </div>

            <div>
              <div className="grid grid-cols-[50px_1fr] items-center gap-2.5">
                <label
                  htmlFor="fitment-model"
                  style={{ color: theme.textSecondary }}
                  className="text-xs font-medium"
                >
                  Model
                </label>
                <select
                  ref={modelRef}
                  id="fitment-model"
                  aria-invalid={Boolean(fieldErrors.model)}
                  aria-describedby={fieldErrors.model ? 'fitment-model-error' : undefined}
                  value={model}
                  onChange={(e) => handleModelChange(e.target.value)}
                  style={{
                    ...selectStyle,
                    borderColor: fieldErrors.model ? theme.badgeWarnBorder : selectStyle.borderColor,
                  }}
                  className="w-full h-9 rounded-md border px-2.5 text-xs"
                >
                  <option value="">Select Model</option>
                  {availableModels.map((mod) => (
                    <option key={mod} value={mod}>
                      {mod}
                    </option>
                  ))}
                </select>
              </div>
              {fieldErrors.model && (
                <p
                  id="fitment-model-error"
                  role="alert"
                  style={{ color: theme.badgeWarnText }}
                  className="text-[11px] font-medium mt-1 pl-[60px]"
                >
                  {fieldErrors.model}
                </p>
              )}
            </div>

            <div>
              <div className="grid grid-cols-[50px_1fr] items-center gap-2.5">
                <label
                  htmlFor="fitment-class"
                  style={{ color: theme.textSecondary }}
                  className="text-xs font-medium"
                >
                  Class
                </label>
                <select
                  ref={classRef}
                  id="fitment-class"
                  aria-invalid={Boolean(fieldErrors.vehicleClass)}
                  aria-describedby={fieldErrors.vehicleClass ? 'fitment-class-error' : undefined}
                  value={vehicleClass}
                  onChange={(e) => handleClassChange(e.target.value)}
                  style={{
                    ...selectStyle,
                    borderColor: fieldErrors.vehicleClass
                      ? theme.badgeWarnBorder
                      : selectStyle.borderColor,
                  }}
                  className="w-full h-9 rounded-md border px-2.5 text-xs"
                >
                  <option value="">Select Class</option>
                  {storefront.fitmentOptions.vehicleClasses.map((vc) => (
                    <option key={vc} value={vc}>
                      {vc}
                    </option>
                  ))}
                </select>
              </div>
              {fieldErrors.vehicleClass && (
                <p
                  id="fitment-class-error"
                  role="alert"
                  style={{ color: theme.badgeWarnText }}
                  className="text-[11px] font-medium mt-1 pl-[60px]"
                >
                  {fieldErrors.vehicleClass}
                </p>
              )}
            </div>

            <div className="pt-1.5">
              <button
                type="submit"
                style={checkBtnStyle}
                className="w-full h-9 rounded-full border px-4 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-95 cursor-pointer whitespace-nowrap"
              >
                <span>Check Compatibility</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </form>
        )}

        {/* Result Panel */}
        {result && (
          <div
            data-testid="fitment-result-panel"
            aria-live="polite"
            style={{ borderColor: isHorizontal ? theme.border : '#1B283C' }}
            className="mt-3.5 border-t pt-3 space-y-2.5"
          >
            <div className="flex flex-wrap items-center gap-2">
              {result.status === 'verified' ? (
                <span
                  style={{
                    backgroundColor: theme.badgeVerifiedBg,
                    borderColor: theme.badgeVerifiedBorder,
                    color: theme.badgeVerifiedText,
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{result.headlineBadge}</span>
                </span>
              ) : result.status === 'not-compatible' ? (
                <span
                  style={{
                    backgroundColor: 'rgba(239, 68, 68, 0.14)',
                    borderColor: 'rgba(248, 113, 113, 0.45)',
                    color: theme.isLight ? '#B91C1C' : '#F87171',
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold"
                >
                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{result.headlineBadge}</span>
                </span>
              ) : (
                <span
                  style={{
                    backgroundColor: theme.badgeWarnBg,
                    borderColor: theme.badgeWarnBorder,
                    color: theme.badgeWarnText,
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold"
                >
                  {result.reason === 'missing compatibility data' ? (
                    <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{result.headlineBadge}</span>
                </span>
              )}
              <span style={{ color: theme.textSecondary }} className="text-[11px] font-mono-tech">
                {year} {make} {model} · {vehicleClass}
              </span>
            </div>

            <p style={{ color: theme.textPrimary }} className="text-xs leading-relaxed">
              {result.summaryText}
            </p>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1.5">
                  <label
                    htmlFor="fitment-qty"
                    style={{ color: theme.textSecondary }}
                    className="text-[11px] font-mono-tech uppercase"
                  >
                    Qty
                  </label>
                  <input
                    ref={qtyRef}
                    id="fitment-qty"
                    type="text"
                    inputMode="numeric"
                    aria-invalid={Boolean(qtyError)}
                    aria-describedby={qtyError ? 'fitment-qty-error' : undefined}
                    value={qtyDraft}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setQtyDraft(raw);
                      const check = parsePositiveWholeNumber(raw, 'vehicle');
                      setQtyError(check.valid ? null : check.error);
                    }}
                    style={{
                      ...selectStyle,
                      borderColor: qtyError ? theme.badgeWarnBorder : selectStyle.borderColor,
                    }}
                    className="w-16 h-9 rounded-md border px-2 text-xs font-mono-tech text-center"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleAttach}
                  style={{ backgroundColor: theme.ctaBg, color: theme.ctaText }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-full px-3.5 py-2 min-h-[36px] text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Attach vehicle to quote</span>
                </button>
                {attachedGroupCount > 0 && (
                  <span
                    style={{ color: theme.isLight ? theme.accentPrimary : theme.accentInfo }}
                    className="text-[11px] font-mono-tech"
                  >
                    Groups: {attachedGroupCount}
                  </span>
                )}
              </div>
              {qtyError && (
                <p
                  id="fitment-qty-error"
                  data-testid="fitment-qty-error"
                  role="alert"
                  style={{ color: theme.badgeWarnText }}
                  className="text-[11px] font-medium"
                >
                  {qtyError}
                </p>
              )}
            </div>

            {attachedNotice && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p
                  style={{ color: theme.isLight ? theme.accentPrimary : theme.accentInfo }}
                  className="text-[11px] font-mono-tech"
                >
                  {attachedNotice}
                </p>
                {onOpenDrawer && (
                  <button
                    type="button"
                    onClick={onOpenDrawer}
                    style={{ color: theme.textPrimary }}
                    className="inline-flex items-center py-1.5 min-h-[36px] text-[11px] font-semibold underline underline-offset-4 cursor-pointer"
                  >
                    Review in quote →
                  </button>
                )}
              </div>
            )}

            {recommendedHarness && (
              <div
                style={{
                  backgroundColor: isHorizontal ? theme.bgElevated : '#09101B',
                  borderColor: isHorizontal ? theme.border : '#1B283C',
                }}
                className="rounded-lg border p-2.5 space-y-1.5"
              >
                <div
                  style={{ color: theme.isLight ? theme.accentPrimary : theme.accentInfo }}
                  className="flex items-center justify-between text-[10px] font-mono-tech uppercase tracking-wider"
                >
                  <span className="inline-flex items-center gap-1">
                    <Wrench className="w-3 h-3" aria-hidden="true" />
                    <span>Recommended add-on</span>
                  </span>
                  <span style={{ color: theme.textMuted }}>Optional</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div style={{ color: theme.textPrimary }} className="text-xs font-semibold">
                      {recommendedHarness.name}
                    </div>
                    <div
                      style={{ color: theme.textSecondary }}
                      className="text-[11px] font-mono-tech mt-0.5"
                    >
                      From {formatCad(getTier1Price(recommendedHarness), storefront.currency)} /{' '}
                      {recommendedHarness.unitLabel}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onAddProduct(recommendedHarness.sku);
                      setHarnessAddedNotice(true);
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
                    className="inline-flex items-center justify-center gap-1 rounded-full border px-3 py-1.5 min-h-[36px] text-xs font-semibold hover:opacity-80 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3 h-3" aria-hidden="true" />
                    <span>Add</span>
                  </button>
                </div>
                {harnessAddedNotice && (
                  <p
                    style={{ color: theme.isLight ? theme.accentPrimary : theme.accentInfo }}
                    className="text-[11px] font-mono-tech"
                  >
                    Added {recommendedHarness.sku} to quote list.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Verbatim static disclaimer note */}
        <p
          style={{ borderColor: isHorizontal ? theme.border : '#1B283C', color: theme.textMuted }}
          className="mt-3 pt-2.5 border-t text-[11px] font-mono-tech leading-snug tracking-wide"
        >
          {storefront.fitmentDisclaimer}
        </p>
      </div>
    </div>
  );
};

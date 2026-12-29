import React, { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CurrencyInput } from "@/components/ui/currency-input";
import { useLanguage } from "@/hooks/use-language";
import { translations, formatOnboardingFrequency } from "@/lib/i18n";
import { OnboardingPackage } from "@/types/onboarding";
import { parseCurrencyToNumber, formatNumberToCurrencyInput } from "@/lib/finance-engine";
import { BillingDurationType, BillingModel, normalizeBillingModel } from "@/lib/billing-domain";
import { InfoTooltip } from "@/components/bloom/InfoTooltip";
import { PaymentMethodChips } from "@/components/bloom/PaymentMethodChips";
import { decodePackageMethods, encodePackageMethods } from "@/lib/teacher-payment-methods";

export interface PackageFormData {
  id?: string;
  name: string;
  price: number;
  frequency: "total" | "Monthly" | "One-time" | "Weekly" | string;
  duration: number;
  /** Predetermined number of lessons, or null when the teacher leaves it empty (never invented). */
  lessons: number | null;
  /** One or more methods, joined by " | " (see teacher-payment-methods.ts). */
  method: string;
  defaultInstallmentCount?: number;
  billingModel?: BillingModel;
  billingDurationType?: BillingDurationType | null;
  contractMonths?: number | null;
}

interface PackageFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (pkg: PackageFormData) => void;
  initialData?: PackageFormData | OnboardingPackage | null;
  /** Teacher's custom payment methods (onboarding answer / settings), offered after the built-ins. */
  extraMethods?: string[];
}

export function PackageFormModal({
  isOpen,
  onClose,
  onSave,
  initialData,
  extraMethods = [],
}: PackageFormModalProps) {
  const { lang, t: tr } = useLanguage();
  const t = (translations[lang === "en" ? "en" : "pt"].finance || {}) as Record<string, string>;
  const isPt = lang === "pt";

  const [name, setName] = useState("");
  const [price, setPrice] = useState<string>("");
  const [frequency, setFrequency] = useState<"total" | "Monthly" | "One-time">("Monthly");
  const [duration, setDuration] = useState<string>("");
  const [lessons, setLessons] = useState<string>("");
  const [methods, setMethods] = useState<string[]>(["Pix"]);
  const [methodsError, setMethodsError] = useState(false);
  const [defaultInstallmentCount, setDefaultInstallmentCount] = useState<string>("");
  const [billingDurationType, setBillingDurationType] = useState<BillingDurationType>("continuous");
  const [contractMonths, setContractMonths] = useState<string>("");

  useEffect(() => {
    if (initialData) {
      setName(initialData.name || "");
      setPrice(formatNumberToCurrencyInput(initialData.price, lang));
      setFrequency((initialData.frequency as any) || "Monthly");
      setDuration(initialData.duration ? String(initialData.duration) : "");
      setLessons(initialData.lessons != null && initialData.lessons > 0 ? String(initialData.lessons) : "");
      const saved = decodePackageMethods(initialData.method);
      setMethods(saved.length > 0 ? saved : ["Pix"]);
      setDefaultInstallmentCount(initialData.defaultInstallmentCount ? String(initialData.defaultInstallmentCount) : "");
      setBillingDurationType(initialData.billingDurationType || "continuous");
      setContractMonths(initialData.contractMonths ? String(initialData.contractMonths) : "");
    } else {
      setName("");
      setPrice("");
      setFrequency("Monthly");
      setDuration("");
      setLessons("");
      setMethods(["Pix"]);
      setDefaultInstallmentCount("");
      setBillingDurationType("continuous");
      setContractMonths("");
    }
    setMethodsError(false);
  }, [initialData, isOpen, lang]);


  const sanitizeNumeric = (value: string) => value.replace(/[^0-9]/g, "");

  const sanitizeDecimal = (value: string) => {
    const normalized = value.replace(",", ".").replace(/[^0-9.]/g, "");
    const [intPart, ...rest] = normalized.split(".");
    return rest.length ? `${intPart}.${rest.join("").slice(0, 2)}` : intPart;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    const numericPrice = parseCurrencyToNumber(price);
    const billingModel = normalizeBillingModel(frequency);
    const lessonDurationMinutes = Number(duration);
    const installments = Number(defaultInstallmentCount);
    const fixedMonths = Number(contractMonths);
    if (!lessonDurationMinutes || lessonDurationMinutes < 1) return;
    if (billingModel === "installment_total" && (!installments || installments < 1)) return;
    if (billingModel === "monthly" && billingDurationType === "fixed" && (!fixedMonths || fixedMonths < 1)) return;
    const method = encodePackageMethods(methods);
    if (!method) {
      setMethodsError(true);
      return;
    }
    // Empty lesson count stays empty: no 0 and no default number is saved.
    const lessonCount = Number(lessons);

    onSave({
      id: initialData?.id,
      name: name.trim(),
      price: numericPrice,
      frequency,
      duration: lessonDurationMinutes,
      lessons: Number.isInteger(lessonCount) && lessonCount > 0 ? lessonCount : null,
      method,
      defaultInstallmentCount: billingModel === "installment_total" ? installments : undefined,
      billingModel,
      billingDurationType: billingModel === "monthly" ? billingDurationType : undefined,
      contractMonths: billingModel === "monthly" && billingDurationType === "fixed" ? fixedMonths : undefined,
    });
    onClose();
  };

  const LABEL = "text-xs font-bold text-stone-700";
  const FIELD = "h-10 rounded-xl border border-stone-300 bg-white text-stone-800 text-sm";
  const SELECT = "h-10 rounded-xl border border-stone-300 bg-white text-stone-800 text-xs font-bold";

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      {/* Compact: fits 1366×768 with the footer always visible; only the fields scroll on short screens. */}
      <DialogContent className="sm:max-w-md bg-white rounded-3xl p-0 gap-0 shadow-2xl max-w-[calc(100vw-1.5rem)] w-full max-h-[calc(100dvh-1.5rem)] flex flex-col overflow-hidden">
        <DialogHeader className="px-5 pt-5 pb-3 pr-12">
          <DialogTitle className="text-lg font-bold font-outfit text-stone-900">
            {initialData ? (tr("packageForm.editPackage")) : (tr("packageForm.createNewPackage"))}
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-1 space-y-3">
          {/* Package Name */}
          <div className="space-y-1">
            <Label htmlFor="modal-pkg-name" className={LABEL}>
              {t.packageName}
            </Label>
            <Input
              id="modal-pkg-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.pkgPlaceholderName}
              required
              className={`${FIELD} focus:ring-2 focus:ring-emerald-700`}
            />
          </div>

          {/* Billing Model & Price */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="modal-pkg-freq" className={LABEL}>
                {tr("packageForm.billingModel")}
              </Label>
              <Select value={frequency} onValueChange={(val) => setFrequency(val as any)}>
                <SelectTrigger id="modal-pkg-freq" className={SELECT}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Monthly">{formatOnboardingFrequency("Monthly", lang)}</SelectItem>
                  <SelectItem value="total">{formatOnboardingFrequency("total", lang)}</SelectItem>
                  <SelectItem value="One-time">{formatOnboardingFrequency("One-time", lang)}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="modal-pkg-price" className={LABEL}>
                {frequency === "total"
                  ? (tr("packageForm.totalValue"))
                  : frequency === "Monthly"
                  ? (tr("packageForm.monthlyPrice"))
                  : (tr("packageForm.price"))}
              </Label>
              <CurrencyInput
                id="modal-pkg-price"
                value={price}
                onChange={setPrice}
                placeholder="0,00"
                required
                className={`${FIELD} font-bold`}
              />
            </div>
          </div>

          {/* Billing duration (only for the monthly model), right after the model and its value */}
          {frequency === "Monthly" && (
            <div className={`grid gap-3 rounded-xl border border-stone-200 bg-stone-50 p-2.5 ${billingDurationType === "fixed" ? "grid-cols-2" : "grid-cols-1"}`}>
              <div className="space-y-1">
                <Label htmlFor="modal-pkg-duration-type" className={LABEL}>
                  {tr("packageForm.billingDuration")}
                </Label>
                <Select value={billingDurationType} onValueChange={(value) => setBillingDurationType(value as BillingDurationType)}>
                  <SelectTrigger id="modal-pkg-duration-type" className={SELECT}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="continuous">{tr("packageForm.continuousUntilCancelled")}</SelectItem>
                    <SelectItem value="fixed">{tr("packageForm.fixedPeriod")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {billingDurationType === "fixed" && (
                <div className="space-y-1">
                  <Label htmlFor="modal-pkg-contract-months" className={LABEL}>
                    {tr("packageForm.contractDurationMonths")}
                  </Label>
                  <Input
                    id="modal-pkg-contract-months"
                    type="number"
                    min={1}
                    max={120}
                    value={contractMonths}
                    onChange={(e) => setContractMonths(sanitizeNumeric(e.target.value))}
                    required
                    className={`${FIELD} font-bold`}
                  />
                </div>
              )}
            </div>
          )}

          {/* Lessons (optional) & Duration */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <Label htmlFor="modal-pkg-lessons" className={LABEL}>
                  {tr("packageForm.noOfLessons")}
                </Label>
                <InfoTooltip
                  label={tr("packageForm.noOfLessons")}
                  text={tr("packageForm.lessonsTooltip")}
                  className="h-5 w-5 text-stone-500"
                />
              </div>
              <Input
                id="modal-pkg-lessons"
                type="number"
                min={1}
                inputMode="numeric"
                value={lessons}
                onChange={(e) => setLessons(sanitizeNumeric(e.target.value))}
                placeholder={tr("packageForm.lessonsPlaceholder")}
                className={`${FIELD} font-bold placeholder:font-normal`}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="modal-pkg-duration" className={`${LABEL} block leading-5`}>
                {tr("packageForm.lessonDurationMin")}
              </Label>
              <Input
                id="modal-pkg-duration"
                type="number"
                min={15}
                step={15}
                value={duration}
                onChange={(e) => setDuration(sanitizeNumeric(e.target.value))}
                required
                className={`${FIELD} font-bold`}
              />
            </div>
          </div>

          {/* Installment Suggestion for Total Course Value */}
          {frequency === "total" && (
            <div className="space-y-1">
              <Label htmlFor="modal-pkg-installments" className={LABEL}>
                {tr("packageForm.suggestedDefaultInstallments")}
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="modal-pkg-installments"
                  type="number"
                  min={1}
                  max={24}
                  value={defaultInstallmentCount}
                  onChange={(e) => setDefaultInstallmentCount(sanitizeNumeric(e.target.value))}
                  required
                  className={`${FIELD} w-20 font-bold text-center`}
                />
                <span className="text-xs text-stone-500 font-medium">
                  {tr("packageForm.installmentsChosenPerStudent")}
                </span>
              </div>
            </div>
          )}

          {/* Payment methods (one or more) */}
          <fieldset id="modal-pkg-methods" className="space-y-1.5" aria-describedby={methodsError ? "modal-pkg-methods-error" : undefined}>
            <legend className={`${LABEL} mb-1.5 flex items-baseline gap-1.5`}>
              <span>{tr("packageForm.paymentMethods")}</span>
              <span className="font-medium text-stone-400">{tr("packageForm.paymentMethodsHint")}</span>
            </legend>
            <PaymentMethodChips
              value={methods}
              onChange={(next) => {
                setMethodsError(false);
                setMethods(next);
              }}
              extraMethods={extraMethods}
            />
            {methodsError && (
              <p id="modal-pkg-methods-error" role="alert" className="text-xs font-semibold text-destructive">
                {tr("packageForm.paymentMethodsRequired")}
              </p>
            )}
          </fieldset>
          </div>

          {/* Footer CTAs: always visible */}
          <DialogFooter className="px-5 py-4 mt-1 border-t border-stone-100 flex flex-row justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl border border-stone-300 bg-white text-stone-700 hover:bg-stone-100 font-bold text-sm transition-colors cursor-pointer"
            >
              {t.btnCancel}
            </button>
            <button
              type="submit"
              className="h-10 px-5 rounded-xl bg-[#163020] text-[#F4EBE1] hover:bg-[#1a3825] font-bold text-sm transition-colors cursor-pointer shadow-md"
            >
              {initialData ? (tr("packageForm.saveChanges")) : (tr("packageForm.createPackage"))}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

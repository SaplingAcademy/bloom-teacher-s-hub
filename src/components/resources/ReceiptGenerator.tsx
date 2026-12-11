import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  CloudOff,
  Download,
  Eye,
  FileText,
  Loader2,
  Maximize2,
  Minimize2,
  Palette,
  Pencil,
  ReceiptText,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { useStudentsQuery } from "@/hooks/use-students-query";
import { useTeacherIdentity } from "@/components/layout/TeacherAvatar";
import { listStudentContracts } from "@/lib/student-contracts";
import {
  buildReceiptModel,
  formatBRL,
  emptyReceipt,
  RECEIPT_LIMITS,
  RECEIPT_PAYMENT_METHODS,
  receiptFileName,
  validateReceipt,
  type ReceiptData,
  type ReceiptField,
} from "@/lib/receipt";
import { renderReceiptPdf } from "@/lib/receipt-pdf";
import { ReceiptDocument } from "@/components/resources/ReceiptDocument";
import { ReceiptIdentityFields } from "@/components/resources/ReceiptIdentityFields";
import { ReceiptPayerField } from "@/components/resources/ReceiptPayerField";
import {
  advanceNextNumber,
  defaultReceiptPreferences,
  receiptBranding,
  suggestedReceiptNumber,
  validateBranding,
  RECEIPT_PALETTES,
  type ReceiptImage,
  type ReceiptIssuer,
  type ReceiptPreferences,
} from "@/lib/receipt-branding";
import { fetchReceiptPreferences, saveReceiptPreferences, type ReceiptPreferencesSave } from "@/lib/receipt-preferences";
import { ensureSignatureFonts, renderTypedSignature } from "@/lib/receipt-images";
import {
  fetchStudentReceiptInvoices,
  formatAmountInput,
  formatMonthKey,
  receiptMonthKey,
  suggestReceiptAmount,
  type ReceiptInvoice,
} from "@/lib/receipt-finance";
import { cn } from "@/lib/utils";

const MANUAL = "__manual__";
const formatDueDate = (ymd: string, lang: "pt" | "en") => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat(lang === "pt" ? "pt-BR" : "en-US").format(new Date(y, m - 1, d));
};
type GeneratorTab = "data" | "customize" | "preview";
/** Signature problems live in the "Personalizar" tab; every other missing item is a receipt field. */
type MissingKey = ReceiptField | "signatureName" | "signatureImage";
const ISSUER_FIELDS: ReceiptField[] = ["issuerName", "issuerDocument", "issuerEmail", "issuerPhone", "issuerCity"];
/** Receipt issuer fields ↔ the issuer saved in the receipt preferences. */
const ISSUER_KEYS: Record<string, keyof ReceiptIssuer> = {
  issuerName: "name", issuerDocument: "document", issuerEmail: "email", issuerPhone: "phone", issuerCity: "city",
};
const issuerOf = (d: ReceiptData): ReceiptIssuer => ({
  name: d.issuerName, document: d.issuerDocument, email: d.issuerEmail, phone: d.issuerPhone, city: d.issuerCity,
});
const issuerFields = (i: ReceiptIssuer) => ({
  issuerName: i.name, issuerDocument: i.document, issuerEmail: i.email, issuerPhone: i.phone, issuerCity: i.city,
});
type FinanceState =
  | { studentId: string; status: "loading" }
  | { studentId: string; status: "ok"; invoices: ReceiptInvoice[] }
  | { studentId: string; status: "error" };
/** Order in which the readiness summary lists problems (same order as the form). */
const FIELD_ORDER: ReceiptField[] = [
  "payerName", "payerDocument", "amount", "paymentDate", "description", "paymentMethodOther", "period", "number", ...ISSUER_FIELDS,
];

/**
 * Who pays according to the student's current contract. The document is only used together with
 * the person it belongs to: the student (signer_type "student") or a named guardian/company signer.
 * A guardian/company without a name yields nothing, so the student's name is never paired with
 * someone else's CPF/CNPJ. Issuer fields are never touched here.
 */
export function contractPayer(
  contract: { signer_type: string; signer_name: string | null; signer_document: string | null },
  studentName: string,
): { payerName: string; payerDocument: string } | null {
  const document = contract.signer_document?.trim() ?? "";
  if (contract.signer_type === "student") return document ? { payerName: studentName, payerDocument: document } : null;
  const name = contract.signer_name?.trim() ?? "";
  return name ? { payerName: name, payerDocument: document } : null;
}

/**
 * Receipt generator: form + live A4 preview + PDF download. It reads data only to prefill the form
 * (teacher identity, the teacher's students, the selected student's current contract signer and
 * Finance installments for the amount suggestion). Its only write is the teacher's own receipt
 * preferences (settings.receipt_preferences): no payment is marked as received and no charge,
 * installment or transaction is created or changed.
 */
export function ReceiptGenerator({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const identity = useTeacherIdentity();
  const R = (k: string) => t(`receipts.${k}`);
  const { students, error: studentsError } = useStudentsQuery(user?.id, lang);

  const [data, setData] = useState<ReceiptData>(() => emptyReceipt(lang, { name: identity.name ?? "", email: identity.email }));
  const [studentId, setStudentId] = useState(MANUAL);
  const [contractError, setContractError] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [generating, setGenerating] = useState(false);
  /** "preview" is a phone-only tab: on large screens the preview is always beside the form. */
  const [tab, setTab] = useState<GeneratorTab>("data");
  const [issuerOpen, setIssuerOpen] = useState(false);
  const [sequenceOpen, setSequenceOpen] = useState(false);
  const [fit, setFit] = useState<"page" | "width">("page");
  const customizeRef = useRef<HTMLDivElement>(null);
  const selection = useRef(0);
  // Finance installments of the linked student (read-only) and the amount the generator filled in
  // itself, so a value the teacher typed is never replaced silently.
  const [finance, setFinance] = useState<FinanceState | null>(null);
  const autoAmount = useRef<string | null>(null);

  // Identity/numbering preferences (settings.receipt_preferences). "unavailable"/"error" keep the
  // generator fully usable with the legacy suggested number; nothing else is persisted.
  const [prefs, setPrefs] = useState<ReceiptPreferences>(defaultReceiptPreferences);
  const [prefsStatus, setPrefsStatus] = useState<"loading" | "ok" | "unavailable" | "error">("loading");
  const [saveState, setSaveState] = useState<ReceiptPreferencesSave | "saving" | "idle">("idle");
  const [nextInput, setNextInput] = useState("0");
  const [typedSignature, setTypedSignature] = useState<ReceiptImage | null>(null);
  const prefsDirty = useRef(false);
  const saveChain = useRef<Promise<unknown>>(Promise.resolve());
  const loadAttempt = useRef(0);
  /** Values the receipt opened with, to know whether the teacher edited them before prefs loaded. */
  const emptyNumber = useRef("");
  const emptyIssuer = useRef<ReceiptIssuer | null>(null);

  const persist = (next: ReceiptPreferences) => {
    if (!user?.id || prefsStatus !== "ok") return;
    const teacherId = user.id;
    setSaveState("saving");
    const run = saveChain.current.then(() => saveReceiptPreferences(teacherId, next));
    saveChain.current = run.catch(() => undefined);
    void run.then((result) => setSaveState(result)).catch(() => setSaveState("error"));
  };

  // Fresh, prefilled form each time the generator opens; preferences are reloaded too.
  useEffect(() => {
    if (!open) return;
    const fresh = emptyReceipt(lang, { name: identity.name ?? "", email: identity.email });
    emptyNumber.current = fresh.number;
    emptyIssuer.current = issuerOf(fresh);
    setData(fresh);
    setStudentId(MANUAL);
    setFinance(null);
    autoAmount.current = null;
    setContractError(false);
    setShowErrors(false);
    setTab("data");
    setIssuerOpen(!fresh.issuerName.trim());
    setSequenceOpen(false);
    setSaveState("idle");
    prefsDirty.current = false;
    void ensureSignatureFonts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Preferences load once the generator is open and the session user is known. Waiting for the user
  // id (instead of reading it only at open) avoids reporting "unavailable" when the generator opens
  // before the auth session has finished loading.
  useEffect(() => {
    if (!open) return;
    const attempt = ++loadAttempt.current;
    setPrefsStatus("loading");
    if (!user?.id) return; // session still loading: this effect runs again with the user id
    void fetchReceiptPreferences(user.id)
      .catch(() => ({ status: "error" as const, prefs: defaultReceiptPreferences() }))
      .then((result) => {
        if (attempt !== loadAttempt.current) return;
        setPrefs(result.prefs);
        setNextInput(String(result.prefs.nextNumber));
        setPrefsStatus(result.status);
        // Saved values only replace the opening values the teacher hasn't edited yet.
        if (result.status === "ok") {
          const suggestion = suggestedReceiptNumber(result.prefs);
          const saved = result.prefs.issuer;
          setData((d) => {
            let next = d.number === emptyNumber.current ? { ...d, number: suggestion } : d;
            const opening = emptyIssuer.current;
            if (saved && opening && JSON.stringify(issuerOf(next)) === JSON.stringify(opening)) {
              next = { ...next, ...issuerFields(saved) };
            }
            return next;
          });
          if (saved) setIssuerOpen(!saved.name.trim());
        }
      });
  }, [open, user?.id]);

  // Debounced auto-save of identity/numbering changes made by the teacher.
  useEffect(() => {
    if (!prefsDirty.current || prefsStatus !== "ok") return;
    const timer = setTimeout(() => persist(prefs), 700);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs, prefsStatus]);

  // Typed signature drawn with the chosen script font (the same image goes to the preview and the PDF).
  const palette = RECEIPT_PALETTES[prefs.template];
  useEffect(() => {
    if (prefs.signature.mode !== "typed" || !prefs.signature.typedName.trim()) {
      setTypedSignature(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void renderTypedSignature(prefs.signature.typedName, prefs.signature.typedFont, palette.text)
        .catch(() => null)
        .then((image) => {
          if (!cancelled) setTypedSignature(image);
        });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [prefs.signature.mode, prefs.signature.typedName, prefs.signature.typedFont, palette.text]);

  const updatePrefs = (update: (prev: ReceiptPreferences) => ReceiptPreferences) => {
    prefsDirty.current = true;
    setPrefs(update);
  };

  const set = <K extends ReceiptField>(key: K, value: ReceiptData[K]) => {
    setData((d) => ({ ...d, [key]: value }));
    // Issuer details are saved for the next receipts (receipt preferences only, never the profile).
    const issuerKey = ISSUER_KEYS[key];
    if (issuerKey) updatePrefs((p) => ({ ...p, issuer: { ...(p.issuer ?? issuerOf(data)), [issuerKey]: String(value) } }));
  };
  const errors = validateReceipt(data);
  const brandingErrors = validateBranding(prefs, nextInput);
  const model = useMemo(() => buildReceiptModel(data, lang, t), [data, lang, t]);
  const branding = useMemo(() => receiptBranding(prefs, typedSignature), [prefs, typedSignature]);
  const suggestion = prefsStatus === "ok" ? suggestedReceiptNumber(prefs) : null;

  const changeNextNumber = (value: string) => {
    setNextInput(value);
    const v = value.trim();
    if (!/^\d+$/.test(v) || !Number.isSafeInteger(Number(v))) return;
    const previous = suggestedReceiptNumber(prefs);
    updatePrefs((p) => ({ ...p, nextNumber: Number(v) }));
    // Follow the new base while the current number is still the untouched suggestion.
    setData((d) => (d.number === previous ? { ...d, number: String(Number(v)) } : d));
  };

  const selectStudent = async (id: string) => {
    setStudentId(id);
    setContractError(false);
    const attempt = ++selection.current;
    // An amount the generator filled for the previous student never carries over; a typed one stays.
    const previousAuto = autoAmount.current;
    autoAmount.current = null;
    if (previousAuto !== null) setData((d) => (d.amount === previousAuto ? { ...d, amount: "" } : d));
    setFinance(id === MANUAL || !user?.id ? null : { studentId: id, status: "loading" });
    if (id === MANUAL) return;
    const student = students.find((s) => s.id === id);
    if (!student) return;
    setData((d) => ({ ...d, payerName: student.name, payerDocument: "" }));
    if (user?.id) {
      void fetchStudentReceiptInvoices(user.id, id)
        .then((invoices) => attempt === selection.current && setFinance({ studentId: id, status: "ok", invoices }))
        .catch(() => attempt === selection.current && setFinance({ studentId: id, status: "error" }));
    }
    try {
      // The current contract's signer (guardian/company) is who pays; keep everything editable.
      const contracts = await listStudentContracts(id);
      if (attempt !== selection.current) return;
      const current = contracts.find((c) => c.status === "active") ?? null;
      const payer = current ? contractPayer(current, student.name) : null;
      if (payer) {
        // Only fill fields still holding what this selection set: never overwrite the teacher's edits.
        setData((d) => (d.payerName === student.name && d.payerDocument === "" ? { ...d, ...payer } : d));
      }
    } catch {
      if (attempt === selection.current) setContractError(true);
    }
  };

  // Amount suggestion from the linked student's installments for the reference month. It fills the
  // amount only while it is empty or still holds the previous suggestion.
  const monthKey = receiptMonthKey(data.period, data.paymentDate);
  const amountSuggestion = finance?.status === "ok" ? suggestReceiptAmount(finance.invoices, monthKey) : null;
  const suggestedAmount = amountSuggestion ? formatAmountInput(amountSuggestion.amountCents, lang) : "";
  useEffect(() => {
    if (!finance || finance.status === "loading") return;
    const untouched = !data.amount.trim() || (autoAmount.current !== null && data.amount === autoAmount.current);
    if (!untouched) return;
    autoAmount.current = suggestedAmount || null;
    if (data.amount !== suggestedAmount) setData((d) => ({ ...d, amount: suggestedAmount }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finance, suggestedAmount]);

  const unlinkStudent = () => void selectStudent(MANUAL);
  const linkedStudent = studentId === MANUAL ? null : (students.find((s) => s.id === studentId) ?? null);

  const B = (k: string) => t(`receiptBranding.${k}`);
  const fieldLabel = (key: MissingKey) =>
    key === "number" ? B("currentNumber") : key === "payerName" ? B("nameLabel") : key === "signatureName" ? B("typedName") : key === "signatureImage" ? B("signatureImage") : R(key);

  // Everything that blocks the PDF, in form order. The sequence's next number never blocks it.
  const missing: MissingKey[] = [
    ...FIELD_ORDER.filter((key) => errors[key]),
    ...(brandingErrors.signatureName ? (["signatureName"] as const) : []),
    ...(brandingErrors.signatureImage ? (["signatureImage"] as const) : []),
  ];
  const tabOf = (key: MissingKey): GeneratorTab => (key === "signatureName" || key === "signatureImage" ? "customize" : "data");

  /** Opens the tab holding the problem, reveals the issuer block when needed and focuses the field. */
  const goTo = (key: MissingKey) => {
    setShowErrors(true);
    setTab(tabOf(key));
    if (ISSUER_FIELDS.includes(key as ReceiptField)) setIssuerOpen(true);
    window.setTimeout(() => {
      const target =
        key === "signatureName"
          ? customizeRef.current?.querySelector<HTMLElement>('input[id$="-typed-name"]')
          : key === "signatureImage"
            ? customizeRef.current?.querySelector<HTMLElement>('button[aria-describedby$="-signature-image-help"]')
            : document.getElementById(`receipt-${key}`);
      target?.focus();
      target?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    }, 30);
  };

  const download = async () => {
    if (missing.length > 0) {
      goTo(missing[0]);
      toast.error(Object.keys(errors).length > 0 ? R("fixErrors") : B("fixBranding"));
      return;
    }
    setGenerating(true);
    try {
      // Typed signature: draw it now if the debounced preview image isn't ready yet.
      let finalBranding = branding;
      if (prefs.signature.mode === "typed" && !typedSignature) {
        const image = await renderTypedSignature(prefs.signature.typedName, prefs.signature.typedFont, palette.text);
        finalBranding = receiptBranding(prefs, image);
      }
      const pdf = await renderReceiptPdf(model, finalBranding);
      pdf.save(receiptFileName(data, lang));
      toast.success(R("downloaded"));
      // Sequence: issuing number N (≥ next) makes N + 1 the next suggestion.
      const advanced = advanceNextNumber(prefs.nextNumber, data.number);
      if (advanced !== prefs.nextNumber) {
        const next = { ...prefs, nextNumber: advanced };
        prefsDirty.current = false;
        setPrefs(next);
        setNextInput(String(advanced));
        persist(next);
      }
    } catch (error) {
      console.error("[ReceiptGenerator] PDF failed:", error);
      toast.error(R("pdfError"));
    } finally {
      setGenerating(false);
    }
  };

  const errorText = (key: ReceiptField) => (showErrors && errors[key] ? R(errors[key]!) : null);
  const field = (key: ReceiptField, label: string, control: ReactNode, hint?: ReactNode, className?: string) => (
    <div className={cn("min-w-0 space-y-1", className)}>
      <Label htmlFor={`receipt-${key}`} className="text-xs font-semibold text-foreground">{label}</Label>
      {control}
      {errorText(key) ? <p id={`receipt-${key}-error`} className="text-[0.6875rem] font-medium text-destructive">{errorText(key)}</p> : hint}
    </div>
  );
  const text = (key: ReceiptField, max: number, props: React.ComponentProps<typeof Input> = {}) => (
    <Input
      id={`receipt-${key}`}
      value={data[key] as string}
      maxLength={max}
      onChange={(e) => set(key, e.target.value as never)}
      aria-invalid={Boolean(errorText(key))}
      aria-describedby={errorText(key) ? `receipt-${key}-error` : undefined}
      className={cn("h-10 rounded-xl text-sm", errorText(key) && "border-destructive")}
      {...props}
    />
  );
  const card = (title: string, children: ReactNode, aside?: ReactNode) => (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-[var(--shadow-sm)]">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );

  const prefsNotice =
    prefsStatus === "loading"
      ? B("loading")
      : prefsStatus === "unavailable" || saveState === "unavailable"
        ? B("unavailable")
        : prefsStatus === "error" || saveState === "error"
          ? B("saveError")
          : saveState === "saving"
            ? B("saving")
            : saveState === "saved"
              ? B("saved")
              : null;
  const prefsWarning = prefsStatus === "unavailable" || prefsStatus === "error" || saveState === "unavailable" || saveState === "error";

  const issuerHasError = showErrors && ISSUER_FIELDS.some((key) => errors[key]);
  const issuerVisible = issuerOpen || issuerHasError;
  const sequenceVisible = sequenceOpen || Boolean(brandingErrors.nextNumber);
  const issuerSummary = [data.issuerName, data.issuerDocument, data.issuerEmail, data.issuerPhone, data.issuerCity]
    .map((v) => v.trim())
    .filter(Boolean)
    .join(" · ");

  // What the amount suggestion is based on. An installment that merely exists in Finance is never
  // presented as received: only one recorded as paid is described as paid.
  const monthLabel = monthKey ? formatMonthKey(monthKey, lang) : "";
  const financeText = (() => {
    if (!finance) return null;
    if (finance.status === "loading") return { tone: "muted", text: B("financeLoading") };
    if (finance.status === "error") return { tone: "warn", text: B("financeError") };
    if (!amountSuggestion) return { tone: "muted", text: B("financeNone").replace("{period}", monthLabel) };
    const base = B(amountSuggestion.paid ? "financePaid" : "financeOpen").replace("{period}", monthLabel);
    const rule = amountSuggestion.paid
      ? B("financeRulePaid")
      : B("financeRuleDue").replace("{date}", amountSuggestion.dueDate ? formatDueDate(amountSuggestion.dueDate, lang) : "—");
    const multiple = amountSuggestion.matches > 1
      ? ` ${B("financeMultiple").replace("{n}", String(amountSuggestion.matches)).replace("{rule}", rule)}`
      : "";
    return { tone: amountSuggestion.paid ? "ok" : "warn", text: base + multiple };
  })();
  const amountDiffers = Boolean(suggestedAmount) && data.amount.trim() !== suggestedAmount;
  const financeHint = financeText ? (
    <div id="receipt-amount-hint" className="space-y-0.5" data-testid="receipt-amount-hint">
      <p
        role="status"
        className={cn(
          "text-[0.6875rem] leading-snug",
          financeText.tone === "ok" ? "text-primary" : financeText.tone === "warn" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground",
        )}
      >
        {financeText.text}
      </p>
      {amountDiffers && (
        <button
          type="button"
          onClick={() => {
            autoAmount.current = suggestedAmount;
            setData((d) => ({ ...d, amount: suggestedAmount }));
          }}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md text-[0.6875rem] font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <RotateCcw className="h-3 w-3" aria-hidden="true" />
          {B("financeUse").replace("{amount}", formatBRL(amountSuggestion!.amountCents, lang))}
        </button>
      )}
    </div>
  ) : undefined;

  const dataPanel = (
    <div className="space-y-4">
      {/* One continuous block, in filling order: who paid, how much, for what, when and how. */}
      <section className="grid grid-cols-1 gap-3 rounded-2xl border border-border bg-card p-4 shadow-[var(--shadow-sm)] sm:grid-cols-2">
        {field("payerName", B("nameLabel"), (
          <ReceiptPayerField
            id="receipt-payerName"
            value={data.payerName}
            onChange={(v) => set("payerName", v)}
            students={students}
            linkedName={linkedStudent?.name ?? null}
            onPick={(id) => void selectStudent(id)}
            onUnlink={unlinkStudent}
            placeholder={B("namePlaceholder")}
            listLabel={B("studentsList")}
            linkedLabel={B("linkedStudent")}
            unlinkLabel={B("unlinkStudent")}
            invalid={Boolean(errorText("payerName"))}
            describedBy={errorText("payerName") ? "receipt-payerName-error" : undefined}
            maxLength={RECEIPT_LIMITS.name}
          />
        ), (studentsError || contractError) ? (
          <>
            {studentsError && <p role="alert" className="text-[0.6875rem] text-destructive">{R("studentsError")}</p>}
            {contractError && <p role="status" className="text-[0.6875rem] text-muted-foreground">{R("contractError")}</p>}
          </>
        ) : undefined)}
        {field("payerDocument", R("payerDocument"), text("payerDocument", RECEIPT_LIMITS.document, { autoComplete: "off" }))}
        {field("amount", R("amount"), (
          <div className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm font-semibold text-muted-foreground" aria-hidden="true">
              {lang === "pt" ? "R$" : "$"}
            </span>
            {text("amount", 16, {
              inputMode: "decimal",
              placeholder: R("amountPlaceholder"),
              "aria-describedby": errorText("amount") ? "receipt-amount-error" : financeHint ? "receipt-amount-hint" : undefined,
              className: cn("h-10 rounded-xl pl-10 text-sm font-semibold tabular-nums", errorText("amount") && "border-destructive"),
            })}
          </div>
        ), financeHint)}
        {field("paymentDate", R("paymentDate"), text("paymentDate", 10, { type: "date" }))}
        {field("description", R("description"), (
          <Textarea
            id="receipt-description"
            value={data.description}
            maxLength={RECEIPT_LIMITS.description}
            rows={2}
            placeholder={R("descriptionPlaceholder")}
            onChange={(e) => set("description", e.target.value)}
            aria-invalid={Boolean(errorText("description"))}
            aria-describedby={errorText("description") ? "receipt-description-error" : undefined}
            className={cn("min-h-[4rem] rounded-xl text-sm", errorText("description") && "border-destructive")}
          />
        ), (
          <p className="text-right text-[0.6875rem] text-muted-foreground tabular-nums">
            {R("counter").replace("{count}", String(data.description.length)).replace("{max}", String(RECEIPT_LIMITS.description))}
          </p>
        ), "sm:col-span-2")}
        {field("paymentMethod", R("paymentMethod"), (
          <Select value={data.paymentMethod} onValueChange={(v) => set("paymentMethod", v as ReceiptData["paymentMethod"])}>
            <SelectTrigger id="receipt-paymentMethod" className="h-10 rounded-xl text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              {RECEIPT_PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{t(`receiptDoc.methods.${m}`)}</SelectItem>)}
            </SelectContent>
          </Select>
        ))}
        {field("period", R("period"), text("period", RECEIPT_LIMITS.period))}
        {data.paymentMethod === "other" &&
          field("paymentMethodOther", R("paymentMethodOther"), text("paymentMethodOther", RECEIPT_LIMITS.methodOther), undefined, "sm:col-span-2")}
      </section>

      {card(B("sectionNumbering"), (
        <div className="space-y-3">
          {field("number", B("currentNumber"), (
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-full max-w-[13.75rem] flex-1">{text("number", RECEIPT_LIMITS.number, { className: cn("h-10 rounded-xl font-semibold tabular-nums", errorText("number") && "border-destructive") })}</div>
              {suggestion && data.number.trim() !== suggestion && (
                <button
                  type="button"
                  onClick={() => set("number", suggestion)}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> {B("useSuggested").replace("{n}", suggestion)}
                </button>
              )}
            </div>
          ))}
          {prefsStatus === "ok" && (
            <div>
              <button
                type="button"
                aria-expanded={sequenceVisible}
                aria-controls="receipt-sequence"
                onClick={() => setSequenceOpen((v) => !v)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md text-[0.6875rem] font-semibold text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", sequenceVisible && "rotate-180")} aria-hidden="true" />
                {sequenceVisible ? B("sequenceHide") : `${B("sequenceToggle")} · ${B("nextNumber").toLowerCase()}: ${prefs.nextNumber}`}
              </button>
              <div id="receipt-sequence" hidden={!sequenceVisible} className="mt-2 space-y-1 rounded-xl bg-muted/50 p-3">
                <Label htmlFor="receipt-nextNumber" className="text-xs font-semibold text-foreground">{B("nextNumber")}</Label>
                <Input
                  id="receipt-nextNumber"
                  inputMode="numeric"
                  value={nextInput}
                  maxLength={9}
                  onChange={(e) => changeNextNumber(e.target.value.replace(/[^\d]/g, ""))}
                  aria-invalid={Boolean(brandingErrors.nextNumber)}
                  aria-describedby="receipt-nextNumber-help"
                  className={cn("h-10 max-w-[10rem] rounded-xl bg-card text-sm tabular-nums", brandingErrors.nextNumber && "border-destructive")}
                />
                <p id="receipt-nextNumber-help" className={cn("text-[0.6875rem]", brandingErrors.nextNumber ? "text-destructive" : "text-muted-foreground")}>
                  {brandingErrors.nextNumber ? B("invalidNumber") : B("nextNumberHelp")}
                </p>
              </div>
            </div>
          )}
        </div>
      ))}

      {card(B("issuerTitle"), (
        <>
          {!issuerVisible && (
            <p className={cn("truncate text-sm", issuerSummary ? "text-muted-foreground" : "text-destructive")}>
              {issuerSummary || B("issuerEmpty")}
            </p>
          )}
          <div id="receipt-issuer" hidden={!issuerVisible} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {field("issuerName", R("issuerName"), text("issuerName", RECEIPT_LIMITS.name))}
            {field("issuerDocument", R("issuerDocument"), text("issuerDocument", RECEIPT_LIMITS.document))}
            {field("issuerEmail", R("issuerEmail"), text("issuerEmail", RECEIPT_LIMITS.email, { type: "email" }))}
            {field("issuerPhone", R("issuerPhone"), text("issuerPhone", RECEIPT_LIMITS.phone, { inputMode: "tel" }))}
            {field("issuerCity", R("issuerCity"), text("issuerCity", RECEIPT_LIMITS.city), undefined, "sm:col-span-2")}
          </div>
        </>
      ), !issuerHasError && (
        <button
          type="button"
          aria-expanded={issuerVisible}
          aria-controls="receipt-issuer"
          onClick={() => setIssuerOpen((v) => !v)}
          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-semibold text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {issuerVisible ? B("issuerHide") : <><Pencil className="h-3 w-3" aria-hidden="true" /> {B("issuerEdit")}</>}
        </button>
      ))}

    </div>
  );

  const tabs: { id: GeneratorTab; label: string; short?: string; icon: typeof FileText }[] = [
    { id: "data", label: B("tabData"), short: B("tabDataShort"), icon: FileText },
    { id: "customize", label: B("tabCustomize"), icon: Palette },
    { id: "preview", label: B("tabPreview"), icon: Eye },
  ];
  const customizeMissing = missing.some((key) => tabOf(key) === "customize");
  const dataMissing = missing.some((key) => tabOf(key) === "data");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[100dvh] max-h-[100dvh] w-full max-w-6xl flex-col gap-0 overflow-hidden p-0 sm:h-[94vh] sm:max-h-[94vh] sm:rounded-2xl">
        <DialogHeader className="shrink-0 space-y-0 border-b border-border px-5 py-3 pr-12 text-left">
          <DialogTitle className="flex items-center gap-2 font-display text-lg font-bold">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <ReceiptText className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            {R("title")}
          </DialogTitle>
          {/* Kept for screen readers only: the visible header is just the icon and the title. */}
          <DialogDescription className="sr-only">{R("subtitle")}</DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(23.75rem,0.95fr)]">
          {/* Editing column: tabs keep the essentials first and the appearance options out of the way. */}
          <div className={cn("flex min-h-0 flex-col", tab === "preview" && "hidden lg:flex")}>
            <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-2 sm:px-5">
              <div role="tablist" aria-label={R("title")} className="grid w-full grid-cols-3 gap-1 rounded-xl bg-muted/60 p-1 sm:flex sm:w-auto">
                {tabs.map(({ id, label, short, icon: Icon }) => {
                  // On large screens the preview is always visible, so its tab counts as "data".
                  const selected = tab === id;
                  const flagged = (id === "data" && dataMissing) || (id === "customize" && customizeMissing);
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      id={`receipt-tab-${id}`}
                      aria-selected={selected}
                      aria-controls={`receipt-panel-${id}`}
                      onClick={() => setTab(id)}
                      className={cn(
                        "relative inline-flex min-w-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs sm:px-3 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selected ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                        id === "preview" && "lg:hidden",
                        id === "data" && tab === "preview" && "lg:bg-card lg:text-foreground lg:shadow-sm",
                      )}
                    >
                      <Icon className="hidden h-3.5 w-3.5 shrink-0 min-[400px]:block" aria-hidden="true" />
                      {short ? (
                        <>
                          <span className="truncate sm:hidden">{short}</span>
                          <span className="hidden truncate sm:inline">{label}</span>
                        </>
                      ) : (
                        <span className="truncate">{label}</span>
                      )}
                      {showErrors && flagged && <span className="h-1.5 w-1.5 rounded-full bg-destructive" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
              {prefsNotice && (
                <p
                  role="status"
                  data-testid="receipt-prefs-status"
                  className={cn(
                    "flex min-w-0 items-center gap-1 text-[0.6875rem]",
                    prefsWarning ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground",
                  )}
                >
                  {saveState === "saving" || prefsStatus === "loading" ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                  ) : prefsWarning ? (
                    <CloudOff className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  <span className="min-w-0">{prefsNotice}</span>
                </p>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-muted/20 px-4 py-4 sm:px-5">
              {/* Both panels stay mounted so values, upload notices and focus targets survive tab switches. */}
              <div id="receipt-panel-data" role="tabpanel" aria-labelledby="receipt-tab-data" hidden={tab === "customize"}>
                {dataPanel}
              </div>
              <div ref={customizeRef} id="receipt-panel-customize" role="tabpanel" aria-labelledby="receipt-tab-customize" hidden={tab !== "customize"}>
                <ReceiptIdentityFields prefs={prefs} onChange={updatePrefs} errors={brandingErrors} showErrors={showErrors} />
              </div>
            </div>
          </div>

          {/* Preview: the whole A4 page fits by default (no inner scroll); "Ampliar" fills the width. */}
          <div
            id="receipt-panel-preview"
            role="region"
            aria-label={R("preview")}
            className={cn("flex min-h-0 flex-col bg-muted/50 lg:border-l lg:border-border", tab !== "preview" && "hidden lg:flex")}
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2 sm:px-5">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{R("preview")}</p>
              <div role="group" aria-label={B("previewSize")} className="flex gap-1 rounded-xl bg-muted p-1">
                {(["page", "width"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={fit === mode}
                    onClick={() => setFit(mode)}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[0.6875rem] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      fit === mode ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {mode === "page" ? <Minimize2 className="h-3 w-3" aria-hidden="true" /> : <Maximize2 className="h-3 w-3" aria-hidden="true" />}
                    {mode === "page" ? B("fitPage") : B("fitWidth")}
                  </button>
                ))}
              </div>
            </div>
            <div className={cn("min-h-0 flex-1 px-4 py-4 sm:px-6", fit === "width" ? "overflow-y-auto overscroll-contain" : "overflow-hidden")}>
              <ReceiptDocument model={model} branding={branding} fit={fit} />
            </div>
          </div>
        </div>

        <footer className="flex shrink-0 flex-col gap-2 border-t border-border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5">
          <div className="min-w-0 flex-1" data-testid="receipt-readiness" aria-live="polite">
            {missing.length === 0 ? (
              <p className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> {B("ready")}
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={cn("text-xs font-semibold", showErrors ? "text-destructive" : "text-muted-foreground")}>{B("missingTitle")}</span>
                {missing.map((key) => (
                  <button
                    key={key}
                    type="button"
                    data-testid={`receipt-missing-${key}`}
                    onClick={() => goTo(key)}
                    className={cn(
                      "inline-flex h-6 cursor-pointer items-center rounded-full border px-2.5 text-[0.6875rem] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      showErrors
                        ? "border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/15"
                        : "border-border bg-secondary/60 text-foreground hover:border-primary/50 hover:bg-primary/10",
                    )}
                  >
                    {fieldLabel(key)}
                  </button>
                ))}
              </div>
            )}
            <p className="mt-1 hidden text-[0.6875rem] text-muted-foreground sm:block">{R("notInvoice")}</p>
          </div>
          <div className="flex shrink-0 items-center justify-end gap-2">
            <Button variant="outline" className="h-10 rounded-xl text-xs font-semibold" onClick={() => onOpenChange(false)}>{R("close")}</Button>
            <Button className="h-10 flex-1 gap-1.5 rounded-xl px-5 text-sm font-semibold sm:flex-none" onClick={() => void download()} disabled={generating}>
              {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              {generating ? R("generating") : R("download")}
            </Button>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

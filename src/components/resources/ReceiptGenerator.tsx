import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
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
import {
  advanceNextNumber,
  defaultReceiptPreferences,
  receiptBranding,
  suggestedReceiptNumber,
  validateBranding,
  RECEIPT_PALETTES,
  type ReceiptImage,
  type ReceiptPreferences,
} from "@/lib/receipt-branding";
import { fetchReceiptPreferences, saveReceiptPreferences, type ReceiptPreferencesSave } from "@/lib/receipt-preferences";
import { ensureSignatureFonts, renderTypedSignature } from "@/lib/receipt-images";
import { cn } from "@/lib/utils";

const MANUAL = "__manual__";
type GeneratorTab = "data" | "customize" | "preview";
/** Signature problems live in the "Personalizar" tab; every other missing item is a receipt field. */
type MissingKey = ReceiptField | "signatureName" | "signatureImage";
const ISSUER_FIELDS: ReceiptField[] = ["issuerName", "issuerDocument", "issuerEmail", "issuerPhone", "issuerCity"];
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
 * Receipt generator: form + live A4 preview + PDF download. It only reads data to prefill the form
 * (teacher identity, the teacher's students and the selected student's current contract signer) and
 * never writes anything: no payment is marked as received and no charge or transaction is created.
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

  // Identity/numbering preferences (settings.receipt_preferences). "unavailable"/"error" keep the
  // generator fully usable with the legacy suggested number; nothing else is persisted.
  const [prefs, setPrefs] = useState<ReceiptPreferences>(defaultReceiptPreferences);
  const [prefsStatus, setPrefsStatus] = useState<"loading" | "ok" | "unavailable" | "error">("loading");
  const [saveState, setSaveState] = useState<ReceiptPreferencesSave | "saving" | "idle">("idle");
  const [nextInput, setNextInput] = useState("1");
  const [typedSignature, setTypedSignature] = useState<ReceiptImage | null>(null);
  const prefsDirty = useRef(false);
  const saveChain = useRef<Promise<unknown>>(Promise.resolve());
  const loadAttempt = useRef(0);
  /** Legacy suggestion of the receipt opened last, to know whether the teacher edited the number. */
  const emptyNumber = useRef("");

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
    setData(fresh);
    setStudentId(MANUAL);
    setContractError(false);
    setShowErrors(false);
    setTab("data");
    setIssuerOpen(!fresh.issuerName.trim());
    setSequenceOpen(false);
    setSaveState("idle");
    prefsDirty.current = false;
    void ensureSignatureFonts();
    const attempt = ++loadAttempt.current;
    if (!user?.id) {
      setPrefsStatus("unavailable");
      return;
    }
    setPrefsStatus("loading");
    void fetchReceiptPreferences(user.id)
      .catch(() => ({ status: "error" as const, prefs: defaultReceiptPreferences() }))
      .then((result) => {
        if (attempt !== loadAttempt.current) return;
        setPrefs(result.prefs);
        setNextInput(String(result.prefs.nextNumber));
        setPrefsStatus(result.status);
        // The sequence only replaces the legacy suggestion while the teacher hasn't typed a number.
        if (result.status === "ok") {
          const suggestion = suggestedReceiptNumber(result.prefs);
          setData((d) => (d.number === emptyNumber.current ? { ...d, number: suggestion } : d));
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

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

  const set = <K extends ReceiptField>(key: K, value: ReceiptData[K]) => setData((d) => ({ ...d, [key]: value }));
  const errors = validateReceipt(data);
  const brandingErrors = validateBranding(prefs, nextInput);
  const model = useMemo(() => buildReceiptModel(data, lang, t), [data, lang, t]);
  const branding = useMemo(() => receiptBranding(prefs, typedSignature), [prefs, typedSignature]);
  const suggestion = prefsStatus === "ok" ? suggestedReceiptNumber(prefs) : null;

  const changeNextNumber = (value: string) => {
    setNextInput(value);
    const v = value.trim();
    if (!/^\d+$/.test(v) || Number(v) < 1 || !Number.isSafeInteger(Number(v))) return;
    const previous = suggestedReceiptNumber(prefs);
    updatePrefs((p) => ({ ...p, nextNumber: Number(v) }));
    // Follow the new base while the current number is still the untouched suggestion.
    setData((d) => (d.number === previous ? { ...d, number: String(Number(v)) } : d));
  };

  const selectStudent = async (id: string) => {
    setStudentId(id);
    setContractError(false);
    const attempt = ++selection.current;
    if (id === MANUAL) return;
    const student = students.find((s) => s.id === id);
    if (!student) return;
    setData((d) => ({ ...d, payerName: student.name, payerDocument: "" }));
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


  const B = (k: string) => t(`receiptBranding.${k}`);
  const fieldLabel = (key: MissingKey) =>
    key === "number" ? B("currentNumber") : key === "signatureName" ? B("typedName") : key === "signatureImage" ? B("signatureImage") : R(key);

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
      {errorText(key) ? <p id={`receipt-${key}-error`} className="text-[11px] font-medium text-destructive">{errorText(key)}</p> : hint}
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

  const dataPanel = (
    <div className="space-y-4">
      {card(B("sectionPayer"), (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="min-w-0 space-y-1 sm:col-span-2">
            <Label htmlFor="receipt-student" className="text-xs font-semibold text-foreground">{R("student")}</Label>
            <Select value={studentId} onValueChange={(v) => void selectStudent(v)}>
              <SelectTrigger id="receipt-student" className="h-10 rounded-xl text-sm"><SelectValue placeholder={R("studentPlaceholder")} /></SelectTrigger>
              <SelectContent>
                <SelectItem value={MANUAL}>{R("manual")}</SelectItem>
                {students.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {studentsError && <p role="alert" className="text-[11px] text-destructive">{R("studentsError")}</p>}
            {contractError && <p role="status" className="text-[11px] text-muted-foreground">{R("contractError")}</p>}
          </div>
          {field("payerName", R("payerName"), text("payerName", RECEIPT_LIMITS.name, { autoComplete: "off" }))}
          {field("payerDocument", R("payerDocument"), text("payerDocument", RECEIPT_LIMITS.document, { autoComplete: "off" }))}
        </div>
      ))}

      {card(B("sectionPayment"), (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {field("amount", R("amount"), (
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm font-semibold text-muted-foreground" aria-hidden="true">
                {lang === "pt" ? "R$" : "$"}
              </span>
              {text("amount", 16, { inputMode: "decimal", placeholder: R("amountPlaceholder"), className: cn("h-10 rounded-xl pl-10 text-sm font-semibold tabular-nums", errorText("amount") && "border-destructive") })}
            </div>
          ))}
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
              className={cn("min-h-[64px] rounded-xl text-sm", errorText("description") && "border-destructive")}
            />
          ), (
            <p className="text-right text-[11px] text-muted-foreground tabular-nums">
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
        </div>
      ))}

      {card(B("sectionNumbering"), (
        <div className="space-y-3">
          {field("number", B("currentNumber"), (
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-full max-w-[220px] flex-1">{text("number", RECEIPT_LIMITS.number, { className: cn("h-10 rounded-xl font-semibold tabular-nums", errorText("number") && "border-destructive") })}</div>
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
                className="inline-flex cursor-pointer items-center gap-1 rounded-md text-[11px] font-semibold text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                  className={cn("h-10 max-w-[160px] rounded-xl bg-card text-sm tabular-nums", brandingErrors.nextNumber && "border-destructive")}
                />
                <p id="receipt-nextNumber-help" className={cn("text-[11px]", brandingErrors.nextNumber ? "text-destructive" : "text-muted-foreground")}>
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

      {/* Appearance stays one click away without taking room from the receipt data. */}
      <button
        type="button"
        onClick={() => setTab("customize")}
        className="group flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-dashed border-border bg-card/60 p-3 text-left transition-colors hover:border-primary/50 hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: palette.accent, color: palette.accentText }}>
          <Palette className="h-4 w-4" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">{B("appearance")}</span>
          <span className="block truncate text-sm text-foreground">
            {[
              B(`templates.${prefs.template}`),
              prefs.logo ? B("withLogo") : B("noLogo"),
              B(`signatureModes.${prefs.signature.mode}`),
            ].join(" · ")}
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-primary">
          {B("tabCustomize")} <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
        </span>
      </button>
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
        <DialogHeader className="shrink-0 border-b border-border px-5 py-3.5 pr-12 text-left">
          <DialogTitle className="flex items-center gap-2 font-display text-lg font-bold">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <ReceiptText className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            {R("title")}
          </DialogTitle>
          <DialogDescription className="text-xs">{R("subtitle")}</DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(380px,0.95fr)]">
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
                    "flex min-w-0 items-center gap-1 text-[11px]",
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
                      "inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
                      "inline-flex h-6 cursor-pointer items-center rounded-full border px-2.5 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
            <p className="mt-1 hidden text-[11px] text-muted-foreground sm:block">{R("notInvoice")}</p>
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

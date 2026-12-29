import { OnboardingWelcome } from "@/components/onboarding/OnboardingWelcome";
import { CurrencyInput } from "@/components/ui/currency-input";
import { finalizeGroupedMoneyInput, formatMoneyAmount, isOptionalMoneyInputValid, isValidMoneyAmount, MONTHLY_GOAL_MIN, parseGroupedMoney } from "@/lib/money-input";
import { needsEmailVerification } from "@/lib/email-otp";
import { fmt } from "@/lib/i18n";
import { mergeOnboardingNotificationPreferences } from "@/lib/unusual-hour-reminders";
import { focusFirstOnboardingError } from "@/lib/onboarding-validation-feedback";
import { getUserItem, setUserItem, removeUserItem } from "@/lib/user-storage";
import {
  resolveInitialPreferredName,
  toProfileFullName,
  stripNameFromAnswers,
  profileNameState,
} from "@/lib/onboarding-name";
import { useState, useEffect, useRef } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { onboardingGate } from "@/lib/onboarding-status";
import { useAccessGate } from "@/hooks/use-access-gate";
import { pendingOnboardingStep } from "@/lib/billing/access-gate";
import {
  type OnboardingPhase,
  type OnboardingQuestionId,
  legacyStepOf,
  nextPhase,
  previousPhase,
  questionMeta,
  questionPosition,
  questionProgress,
  resumePhase,
} from "@/lib/onboarding-questions";
import { useAuth } from "@/hooks/use-auth";
import { LegalAcceptanceScreen, useLegalAcceptanceGate } from "@/components/legal/LegalAcceptanceGate";
import { isStudentUser } from "@/lib/student-portal/activation";
import { useLanguage } from "@/hooks/use-language";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import {
  convertOnboardingToWorkingAvailability,
  saveTeacherWorkingAvailability,
} from "@/lib/availability-engine";
import { toast } from "sonner";
import {
  ArrowRight,
  ArrowLeft,
  Check,
  Plus,
  Trash2,
  HelpCircle,
  AlertCircle,
  CheckCircle2,
  DollarSign,
  Calendar as CalendarIcon,
  CreditCard,
  FileText,
  Users,
  Briefcase,
  Globe,
  TrendingUp,
  ShieldCheck,
  ChevronRight,
  Pencil,
  Loader2,
  X,
} from "lucide-react";

import {
  OnboardingData,
  OnboardingPackage,
  DayAvailability,
  OnboardingRestBlock,
  OnboardingTimeOff,
} from "@/types/onboarding";
import { saveTeacherRestBlocks } from "@/lib/availability-engine";
import { saveOnboardingInitialSetup } from "@/lib/onboarding-initial-setup";
import { PackageFormModal, PackageFormData } from "@/components/bloom/PackageFormModal";
import { InfoTooltip } from "@/components/bloom/InfoTooltip";
import {
  ONBOARDING_PAYMENT_METHODS,
  OTHER_PAYMENT_METHOD,
  builtinPaymentMethodKey,
  customPaymentMethods,
  dedupePaymentMethods,
  decodePackageMethods,
  finalOnboardingPaymentMethods,
  normalizeCustomPaymentMethod,
  CUSTOM_PAYMENT_METHODS_LIMIT,
  CUSTOM_PAYMENT_METHOD_MAX,
} from "@/lib/teacher-payment-methods";
import { finalOnboardingLanguages, normalizeLanguageTag, CUSTOM_LANGUAGE_MAX, OTHER_LANGUAGE } from "@/lib/teacher-languages";
import { formatReaisToBRL } from "@/lib/finance-engine";
import {
  formatOnboardingLanguage,
  formatOnboardingPaymentMethod,
  formatOnboardingStudentRange,
  formatOnboardingManagementTool,
  formatOnboardingLessonType,
  formatOnboardingContractPreference,
  formatOnboardingFrequency,
  formatWeekdayName,
} from "@/lib/i18n";

export const Route = createFileRoute("/onboarding")({
  head: () => ({
    meta: [
      { title: "Workspace setup · Bloom" },
      { name: "description", content: "Set up your Bloom teaching workspace, availability and packages." },
      { property: "og:title", content: "Workspace setup · Bloom" },
      { property: "og:description", content: "Set up your Bloom teaching workspace, availability and packages." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      // Question titles use the landing's title typeface (Bricolage Grotesque, as on /conheca and /auth)
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400..800&display=swap",
      },
      // "Musgo imersivo" background: the landing hero's branch texture
      { rel: "preload", as: "image", href: "/landing/hero-branches.webp", type: "image/webp" },
    ],
  }),
  component: OnboardingPage,
});

const DEFAULT_DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

const LANGUAGE_OPTIONS = [
  "English",
  "Spanish",
  "French",
  "Italian",
  "German",
  "Japanese",
  "Korean",
  "Portuguese",
  "Other",
];

const MANAGEMENT_OPTIONS = [
  "none",
  "excel",
  "sheets",
  "calendar",
  "notion",
  "trello",
  "another_platform",
  "other",
];

const STUDENT_RANGE_OPTIONS = [
  "0",
  "1-5",
  "6-10",
  "11-20",
  "21-40",
  "40+",
];

const LESSON_TYPE_OPTIONS = [
  "Individual",
  "Pair",
  "Group",
];

const PAYMENT_METHOD_OPTIONS = ONBOARDING_PAYMENT_METHODS;

const INITIAL_DATA: OnboardingData = {
  languages: ["English"],
  otherLanguage: "",
  managementTool: "none",
  managementTools: ["none"],
  otherPlatformText: "",
  otherManagementText: "",
  studentRange: "1-5",
  workingDays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
  sameAvailabilityAllDays: true,
  unifiedAvailability: { startTime: "09:00", endTime: "18:00" },
  customAvailability: {
    Monday: { startTime: "09:00", endTime: "18:00" },
    Tuesday: { startTime: "09:00", endTime: "18:00" },
    Wednesday: { startTime: "09:00", endTime: "18:00" },
    Thursday: { startTime: "09:00", endTime: "18:00" },
    Friday: { startTime: "09:00", endTime: "18:00" },
  },
  restBlocks: [],
  timeOff: [],
  lessonTypes: ["Individual"],
  packages: [],
  monthlyGoal: "",
  monthlyExpense: "",
  knowsHourlyRate: null,
  hourlyRate: "",
  paymentMethods: ["PIX", "Credit card"],
  contractsPreference: "YES",
};

export function normalizeOnboardingData(raw: any): OnboardingData {
  const base = { ...INITIAL_DATA };
  if (!raw) return base;

  let tools: string[] = [];
  if (Array.isArray(raw.managementTools)) {
    tools = raw.managementTools;
  } else if (Array.isArray(raw.management_tools)) {
    tools = raw.management_tools;
  } else if (typeof raw.managementTool === "string" && raw.managementTool.trim() !== "") {
    tools = [raw.managementTool.trim()];
  } else if (typeof raw.management_tool === "string" && raw.management_tool.trim() !== "") {
    tools = [raw.management_tool.trim()];
  }

  if (tools.length === 0) {
    tools = ["none"];
  }

  // Rule 2: "none" is exclusive. If selected with other tools, filter out "none"
  if (tools.includes("none") && tools.length > 1) {
    tools = tools.filter((t) => t !== "none");
  }

  const languages = Array.isArray(raw.languages) ? raw.languages : base.languages;
  const otherLanguage = raw.otherLanguage ?? raw.other_language ?? base.otherLanguage;
  const studentRange = raw.studentRange ?? raw.student_range ?? base.studentRange;
  const workingDays = Array.isArray(raw.workingDays)
    ? raw.workingDays
    : Array.isArray(raw.working_days)
      ? raw.working_days
      : base.workingDays;

  const sameAvailabilityAllDays =
    raw.sameAvailabilityAllDays ?? raw.same_availability_all_days ?? base.sameAvailabilityAllDays;
  const unifiedAvailability =
    raw.unifiedAvailability ?? raw.unified_availability ?? base.unifiedAvailability;
  const customAvailability =
    raw.customAvailability ?? raw.custom_availability ?? base.customAvailability;

  const lessonTypes = Array.isArray(raw.lessonTypes)
    ? raw.lessonTypes
    : Array.isArray(raw.lesson_types)
      ? raw.lesson_types
      : base.lessonTypes;

  const packages = Array.isArray(raw.packages) ? raw.packages : base.packages;

  // Older drafts kept the goal as typed ("8000"): shown in the money format, same value.
  const monthlyGoal = finalizeGroupedMoneyInput(String(raw.monthlyGoal ?? raw.monthly_goal ?? base.monthlyGoal ?? ""));
  const monthlyExpense = raw.monthlyExpense ?? raw.monthly_expense ?? base.monthlyExpense;
  const knowsHourlyRate = raw.knowsHourlyRate ?? raw.knows_hourly_rate ?? base.knowsHourlyRate;
  const hourlyRate = raw.hourlyRate ?? raw.hourly_rate ?? base.hourlyRate;

  const storedPaymentMethods: unknown[] = Array.isArray(raw.paymentMethods)
    ? raw.paymentMethods
    : Array.isArray(raw.payment_methods)
      ? raw.payment_methods
      : base.paymentMethods;
  // Completed answers store custom methods as labels: they come back under "Outro".
  const storedCustomMethods = customPaymentMethods(storedPaymentMethods);
  const otherPaymentMethods = dedupePaymentMethods([
    ...(Array.isArray(raw.otherPaymentMethods) ? raw.otherPaymentMethods : []),
    ...storedCustomMethods,
  ]);
  const paymentMethods = storedPaymentMethods.filter(
    (m): m is string => typeof m === "string" && builtinPaymentMethodKey(m) !== null,
  );
  if (otherPaymentMethods.length > 0 && !paymentMethods.includes(OTHER_PAYMENT_METHOD)) paymentMethods.push(OTHER_PAYMENT_METHOD);

  const contractsPreference =
    raw.contractsPreference ?? raw.contracts_preference ?? base.contractsPreference;

  return {
    ...base,
    ...raw,
    languages,
    otherLanguage,
    studentRange,
    workingDays,
    sameAvailabilityAllDays,
    unifiedAvailability,
    customAvailability,
    lessonTypes,
    packages,
    monthlyGoal,
    monthlyExpense,
    knowsHourlyRate,
    hourlyRate,
    paymentMethods,
    otherPaymentMethods,
    contractsPreference,
    managementTools: tools,
    managementTool: tools[0] || "none",
    restBlocks: Array.isArray(raw.restBlocks)
      ? raw.restBlocks
      : Array.isArray(raw.rest_blocks)
        ? raw.rest_blocks
        : [],
    timeOff: Array.isArray(raw.timeOff)
      ? raw.timeOff
      : Array.isArray(raw.time_off)
        ? raw.time_off
        : [],
    otherPlatformText: raw.otherPlatformText || raw.other_platform_text || "",
    otherManagementText: raw.otherManagementText || raw.other_management_text || "",
  };
}

export function OnboardingPage() {
  const { user, session, loading: authLoading, profile, error: authError, signOut, updateProfileState } = useAuth();
  // Onboarding status only from the profile loaded from Supabase (see onboarding-status.ts).
  const gate = onboardingGate({ loading: authLoading, error: authError, profile });
  const { lang, t } = useLanguage();
  const navigate = useNavigate();
  // The onboarding cannot be completed before the legal acceptance (also enforced by the database).
  const legalGate = useLegalAcceptanceGate(isStudentUser(user) ? undefined : user?.id);

  // Draft/step are restored per user id inside the hydration effect below.
  // One question per screen: "welcome", a question id, or "summary" (see onboarding-questions.ts).
  const [phase, setPhase] = useState<OnboardingPhase>("welcome");
  const [data, setData] = useState<OnboardingData>(INITIAL_DATA);
  // Presentation-only: whether the "same hours every day?" choice was made in this visit.
  const [availabilityChosen, setAvailabilityChosen] = useState(false);

  const [showHourlySkipModal, setShowHourlySkipModal] = useState(false);
  const [showSkipWarningModal, setShowSkipWarningModal] = useState(false);
  const [showSkipNameModal, setShowSkipNameModal] = useState(false);
  const [nameError, setNameError] = useState(false);
  /** Blocking error of the current question (i18n key under onboardingUi), cleared on any answer change. */
  const [questionError, setQuestionError] = useState<string | null>(null);
  /** Custom payment method typed but not added yet; added on "Adicionar", Enter or Continue. */
  const [pendingPaymentMethod, setPendingPaymentMethod] = useState("");
  const [savingSkipName, setSavingSkipName] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccessView, setIsSuccessView] = useState(false);
  // A teacher who already completed the setup never sees the questionnaire again; a status read
  // error is not treated as "pending" either ("/" shows it with retry). The success screen right
  // after finishing is kept (the profile turns "completed" while it is shown).
  // Accounts that must subscribe answer the questionnaire only after the trial is confirmed by the
  // database: until then "/" sends them to /assinatura (same rule and cached gate as _app, no loop).
  const accessGate = useAccessGate(user && !isStudentUser(user) ? user.id : undefined);
  const subscriptionStep = pendingOnboardingStep({
    pending: accessGate.isPending,
    error: accessGate.isError,
    gate: accessGate.data?.gate,
  });
  const awaitingSubscription = Boolean(user) && !isStudentUser(user) && gate === "pending" && subscriptionStep !== "onboarding";
  const leaveOnboarding =
    Boolean(user) && !isSubmitting && !isSuccessView &&
    (gate === "completed" || gate === "error" || (awaitingSubscription && subscriptionStep === "subscription"));
  useEffect(() => {
    // New accounts must finish the Diagnóstico Inicial before the standard onboarding.
    if (leaveOnboarding) navigate({ to: "/", replace: true });
  }, [leaveOnboarding, gate, navigate]);

  const headerRef = useRef<HTMLElement>(null);
  const stepContentRef = useRef<HTMLDivElement>(null);
  const skipNameFormRef = useRef<HTMLFormElement>(null);
  const pendingValidationRef = useRef(false);
  const [validationAttempt, setValidationAttempt] = useState(0);

  const reportValidationError = () => {
    pendingValidationRef.current = true;
    setValidationAttempt((attempt) => attempt + 1);
  };

  useEffect(() => {
    if (!pendingValidationRef.current) return;
    // Wait for inline errors (or the existing return to step 1) to render first.
    const frame = window.requestAnimationFrame(() => {
      pendingValidationRef.current = false;
      const container = skipNameFormRef.current ?? stepContentRef.current;
      focusFirstOnboardingError(container, skipNameFormRef.current ? null : headerRef.current);
      toast.error(t("onboardingUi.reviewHighlightedField"), { duration: 5000 });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [validationAttempt, t]);

  const isPt = lang === "pt";

  // Redirect to login if user session is invalid
  useEffect(() => {
    // No session, or an e-mail/password account whose address is not confirmed yet (code screen).
    if (!authLoading && (!user || needsEmailVerification(user))) {
      navigate({ to: "/auth" });
    }
  }, [user, authLoading, navigate]);

  // Fetch saved onboarding answers ONCE per teacher. The Supabase session
  // object is replaced on every token refresh (e.g. when the tab regains
  // focus), so we key on the stable user id and never re-hydrate after the
  // first load. Local edits (dirty form) always win over server data.
  const hydrationUserId = user?.id || session?.user?.id || null;
  const hydratedForRef = useRef<string | null>(null);
  const isDirtyRef = useRef(false);
  const initialSetupSavedRef = useRef(false);

  useEffect(() => {
    const userId = hydrationUserId;
    if (!userId) return;
    if (hydratedForRef.current === userId) return;
    hydratedForRef.current = userId;

    // Restore only this user's local draft (scoped by user id).
    let hasLocalStep = false;
    let localData: OnboardingData = INITIAL_DATA;
    try {
      const savedDraft = getUserItem("bloom.onboarding.draft", userId);
      localData = savedDraft ? normalizeOnboardingData(JSON.parse(savedDraft)) : INITIAL_DATA;
      setData(localData);
      // Exact question first; a step saved before one-question-per-screen resumes at its first question.
      const resumed = resumePhase(
        getUserItem("bloom.onboarding.question", userId),
        getUserItem("bloom.onboarding.step", userId),
        localData
      );
      setPhase(resumed ?? "welcome");
      hasLocalStep = resumed !== null;
    } catch (e) {
      console.warn("Could not restore draft onboarding state", e);
    }

    let isMounted = true;
    async function loadSavedOnboarding() {
      try {
        const { data: record } = await supabase
          .from("onboarding")
          .select("answers")
          .eq("teacher_id", userId)
          .maybeSingle();

        if (!isMounted || isDirtyRef.current) return;
        if (record?.answers) {
          const { status, current_step, current_question, updated_at, ...savedAnswers } = stripNameFromAnswers(
            record.answers
          );
          const merged = normalizeOnboardingData({ ...localData, ...savedAnswers });
          if (savedAnswers && Object.keys(savedAnswers).length > 0) {
            setData((prev) => normalizeOnboardingData({ ...prev, ...savedAnswers }));
          }
          if (!hasLocalStep) {
            const resumed = resumePhase(current_question, current_step, merged);
            if (resumed) setPhase(resumed);
          }
        }
      } catch (err) {
        console.warn("[Onboarding] Error restoring remote answers:", err);
      }
    }

    // Prefill the name only from this user's profiles.full_name (never from e-mail).
    async function loadProfileName() {
      try {
        const { data: prof } = await supabase
          .from("profiles")
          .select("full_name")
          .eq("id", userId)
          .maybeSingle();
        if (!isMounted) return;
        const email = user?.email ?? session?.user?.email;
        setData((prev) => {
          const next = resolveInitialPreferredName(prev.preferredName, prof?.full_name, email);
          return next === (prev.preferredName ?? "") ? prev : { ...prev, preferredName: next };
        });
      } catch (err) {
        console.warn("[Onboarding] Error loading profile name:", err);
      }
    }

    loadSavedOnboarding().then(loadProfileName);
    return () => {
      isMounted = false;
    };
  }, [hydrationUserId]);

  // Save progress automatically to localStorage
  useEffect(() => {
    try {
      const uid = hydrationUserId;
      if (!uid || hydratedForRef.current !== uid) return;
      setUserItem("bloom.onboarding.draft", JSON.stringify(data), uid);
      setUserItem("bloom.onboarding.step", String(legacyStepOf(phase)), uid);
      setUserItem("bloom.onboarding.question", phase, uid);
    } catch (e) {
      console.warn("Draft auto-save error:", e);
    }
  }, [data, phase, hydrationUserId]);

  // Auto-redirect to dashboard when final success screen is rendered
  useEffect(() => {
    if (!isSuccessView) return;
    const timer = setTimeout(() => {
      navigate({ to: "/" });
    }, 2600);
    return () => clearTimeout(timer);
  }, [isSuccessView, navigate]);

  const savePartialProgress = async (status: "in_progress" | "skipped", target: OnboardingPhase) => {
    const userId = user?.id || session?.user?.id;
    if (!userId) return;
    // The name lives only in public.profiles.full_name — never in onboarding answers.
    const answersWithoutName = stripNameFromAnswers(data);
    try {
      await supabase.from("onboarding").upsert(
        {
          teacher_id: userId,
          answers: {
            ...answersWithoutName,
            management_tool: data.managementTools?.[0] || data.managementTool || "none",
            management_tools: data.managementTools || ["none"],
            other_platform_text: data.otherPlatformText || "",
            other_management_text: data.otherManagementText || "",
            status,
            // Legacy step (1–7) stays for readers of current_step; the exact screen is current_question.
            current_step: legacyStepOf(target),
            current_question: target,
            updated_at: new Date().toISOString(),
          },
        },
        { onConflict: "teacher_id" }
      );
    } catch (e) {
      console.warn("[Onboarding] Partial progress save error:", e);
    }
  };

  const updateData = <K extends keyof OnboardingData>(key: K, value: OnboardingData[K]) => {
    isDirtyRef.current = true;
    setQuestionError(null);
    setData((prev) => ({ ...prev, [key]: value }));
  };

  // Every move to another screen is saved (local draft + onboarding.answers), so a reload or a
  // later visit resumes on the same question with every answer kept.
  const goTo = (target: OnboardingPhase) => {
    setQuestionError(null);
    setPhase(target);
    savePartialProgress("in_progress", target);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleNext = () => {
    if (phase === "name" && !toProfileFullName(data.preferredName)) {
      setNameError(true);
      reportValidationError();
      return;
    }
    if (phase === "languages" && data.languages.includes(OTHER_LANGUAGE) && !normalizeLanguageTag(data.otherLanguage)) {
      setQuestionError("otherLanguageRequired");
      reportValidationError();
      return;
    }
    // Required, with no answer preselected: the choice is page-local, so it is asked on each visit.
    if (phase === "sameHours" && !availabilityChosen) {
      setQuestionError("sameHoursRequired");
      reportValidationError();
      return;
    }
    if (phase === "paymentMethods" && data.paymentMethods.includes(OTHER_PAYMENT_METHOD)) {
      const pending = normalizeCustomPaymentMethod(pendingPaymentMethod);
      const customs = dedupePaymentMethods([...(data.otherPaymentMethods ?? []), ...(pending ? [pending] : [])]);
      if (customs.length === 0) {
        setQuestionError("otherPaymentRequired");
        reportValidationError();
        return;
      }
      if (pending) {
        updateData("otherPaymentMethods", customs.slice(0, CUSTOM_PAYMENT_METHODS_LIMIT));
        setPendingPaymentMethod("");
      }
    }
    // Optional answer: empty skips it; anything typed must be a valid amount (R$ 0,01–9.999.999,99).
    if (phase === "monthlyGoal" && !isOptionalMoneyInputValid(data.monthlyGoal, MONTHLY_GOAL_MIN)) {
      setQuestionError("monthlyGoalInvalid");
      reportValidationError();
      return;
    }
    if (phase === "hourlyRate" && data.knowsHourlyRate === false) {
      setShowHourlySkipModal(true);
      return;
    }
    if (phase !== "summary") goTo(nextPhase(phase, data));
  };

  const handleBack = () => {
    const previous = previousPhase(phase, data);
    if (previous) goTo(previous);
  };

  const handleSkipTrigger = () => {
    setShowSkipWarningModal(true);
  };

  const handleConfirmSkip = () => {
    setShowSkipWarningModal(false);
    setNameError(false);
    setShowSkipNameModal(true);
  };

  const handleFinishSkip = async () => {
    const name = toProfileFullName(data.preferredName);
    if (!name) {
      setNameError(true);
      reportValidationError();
      return;
    }
    const userId = user?.id || session?.user?.id;
    if (!userId) return;
    setSavingSkipName(true);
    const { error } = await supabase.from("profiles").update({ full_name: name }).eq("id", userId);
    setSavingSkipName(false);
    if (error) {
      toast.error(t("onboardingUi.nameSaveError"));
      return;
    }
    updateProfileState(profileNameState(name));
    setShowSkipNameModal(false);
    await savePartialProgress("skipped", phase);
    updateProfileState({ onboarding_status: "skipped" });
    if (typeof window !== "undefined") {
      localStorage.setItem("bloom.onboarding.skipped", "true");
    }
    toast.info(
      t("onboardingUi.youCanResumeSetupAnytime")
    );
    navigate({ to: "/" });
  };

  // Final finish handler: Save configuration to database
  const handleCompleteOnboarding = async () => {
    if (!toProfileFullName(data.preferredName)) {
      setNameError(true);
      setPhase("name");
      reportValidationError();
      return;
    }
    if (!isOptionalMoneyInputValid(data.monthlyGoal, MONTHLY_GOAL_MIN)) {
      setPhase("monthlyGoal");
      setQuestionError("monthlyGoalInvalid");
      reportValidationError();
      return;
    }
    setIsSubmitting(true);
    try {
      const userId = user?.id || session?.user?.id;
      if (!userId) throw new Error("No authenticated user session found");

      // 0. Initial packages, monthly goal (business_goals) and days off (teacher_time_off) go through
      // the database's onboarding setup RPC, BEFORE the profile is marked completed: an account that
      // still has to subscribe may record only this first setup (never other protected writes).
      // Empty or invalid goal input means "goal not defined yet"; nothing is invented.
      if (!initialSetupSavedRef.current) {
        const goalValue = parseGroupedMoney(data.monthlyGoal);
        const setupRes = await saveOnboardingInitialSetup(userId, {
          packages: (data.packages || []).map((pkg) => ({
            name: pkg.name,
            price: Number(pkg.price || 0), // STORED DIRECTLY IN REAIS (NOT CENTS)
            // Empty stays empty (null), never 0 or the column default.
            lessons: pkg.lessons != null && pkg.lessons > 0 ? pkg.lessons : null,
            lesson_duration_minutes: pkg.duration,
            // One or more methods (" | "); databases without 20261229120000 still store 'Pix'.
            method: pkg.method || "Pix",
            frequency: pkg.frequency,
            default_installment_count: pkg.billingModel === "installment_total" ? pkg.defaultInstallmentCount : null,
            billing_model: pkg.billingModel,
            billing_duration_type: pkg.billingModel === "monthly" ? pkg.billingDurationType : null,
            contract_duration_months: pkg.billingModel === "monthly" && pkg.billingDurationType === "fixed" ? pkg.contractMonths : null,
          })),
          monthlyGoal: isValidMoneyAmount(goalValue, MONTHLY_GOAL_MIN) ? goalValue : null,
          timeOff: (data.timeOff || [])
            .filter((p) => p.startDate && p.endDate && p.endDate >= p.startDate)
            .map((p) => ({ start_date: p.startDate, end_date: p.endDate, title: p.title?.trim() || undefined })),
        });
        if (!setupRes.success) {
          throw new Error(setupRes.error || "onboarding initial setup failed");
        }
        // A retry after a later failure (e.g. profile update) must not insert the packages again.
        initialSetupSavedRef.current = true;
      }

      // 1. Update profiles table
      // The typed language becomes a regular language tag (canonical id when Bloom lists it, never twice).
      const finalLanguages = finalOnboardingLanguages(data.languages, data.otherLanguage);
      // Built-ins as keys, custom methods as typed labels (only while "Outro" is selected), once each.
      const finalPaymentMethods = finalOnboardingPaymentMethods(data.paymentMethods, data.otherPaymentMethods ?? []);

      const preferredFullName = toProfileFullName(data.preferredName);
      const { error: profileError } = await supabase
        .from("profiles")
        .update({
          onboarding_completed: true,
          languages_taught: finalLanguages,
          full_name: preferredFullName,
        })
        .eq("id", userId);

      if (profileError) {
        throw new Error(profileError.message);
      }

      // 2. Insert into onboarding table (structured answers)
      const { error: onboardingError } = await supabase.from("onboarding").upsert(
        {
          teacher_id: userId,
          answers: {
            languages: finalLanguages,
            management_tool: data.managementTools?.[0] || data.managementTool || "none",
            management_tools: data.managementTools || ["none"],
            other_platform_text: data.otherPlatformText || "",
            other_management_text: data.otherManagementText || "",
            student_range: data.studentRange,
            working_days: data.workingDays,
            same_availability_all_days: data.sameAvailabilityAllDays,
            unified_availability: data.unifiedAvailability,
            custom_availability: data.customAvailability,
            rest_blocks: data.restBlocks || [],
            time_off: data.timeOff || [],
            lesson_types: data.lessonTypes,
            packages: data.packages,
            monthly_goal: data.monthlyGoal,
            monthly_expense: data.monthlyExpense,
            knows_hourly_rate: data.knowsHourlyRate,
            hourly_rate: data.hourlyRate,
            payment_methods: finalPaymentMethods,
            contracts_preference: data.contractsPreference,
            status: "completed",
            completed_at: new Date().toISOString(),
          },
        },
        { onConflict: "teacher_id" }
      );

      if (onboardingError) {
        throw new Error(onboardingError.message);
      }

      // 5. Update settings table & initialize working_availability from onboarding schedule.
      // notification_preferences is merged with what is stored (e.g. wellbeing_reminders) instead
      // of replaced; if the current value cannot be read, the column is left untouched.
      const { data: storedSettings, error: storedSettingsError } = await supabase
        .from("settings")
        .select("notification_preferences")
        .eq("teacher_id", userId)
        .maybeSingle();
      if (storedSettingsError) {
        console.warn("[Onboarding] Could not read notification preferences; keeping them unchanged:", storedSettingsError.message);
      }
      const { error: settingsError } = await supabase.from("settings").upsert(
        {
          teacher_id: userId,
          currency: "BRL",
          default_class_duration: 60,
          ...(storedSettingsError
            ? {}
            : {
                notification_preferences: mergeOnboardingNotificationPreferences(storedSettings?.notification_preferences, {
                  payment_methods: finalPaymentMethods,
                  contracts: data.contractsPreference,
                }),
              }),
        },
        { onConflict: "teacher_id" }
      );

      if (settingsError) {
        console.warn("[Onboarding] Settings update warning:", settingsError.message);
      }

      // Working availability → settings.working_availability, exactly as chosen now.
      const availRes = await saveTeacherWorkingAvailability(
        userId,
        convertOnboardingToWorkingAvailability(data)
      );
      if (!availRes.success) {
        throw new Error(availRes.error || "working availability save failed");
      }

      // 5b. Recurring pauses → settings.rest_blocks (existing source of truth)
      const validRestBlocks = (data.restBlocks || []).filter(
        (b) => b.day && b.startTime && b.endTime && b.startTime < b.endTime
      );
      if (validRestBlocks.length > 0) {
        const restRes = await saveTeacherRestBlocks(
          userId,
          validRestBlocks.map((b) => ({
            id: b.id,
            day: b.day,
            startTime: b.startTime,
            endTime: b.endTime,
            label: b.label || undefined,
          }))
        );
        if (!restRes.success) {
          console.warn("[Onboarding] Rest blocks save warning:", restRes.error);
        }
      }

      // 6. Update local and AuthProvider state
      updateProfileState({
        onboarding_completed: true,
        onboarding_status: "completed",
        languages_taught: finalLanguages,
        ...profileNameState(preferredFullName),
      });
      if (typeof window !== "undefined") {
        localStorage.setItem("bloom.onboarding.completed", "true");
        removeUserItem("bloom.onboarding.draft", user?.id ?? null);
        localStorage.removeItem("bloom.onboarding.skipped");
        removeUserItem("bloom.onboarding.step", user?.id ?? null);
        removeUserItem("bloom.onboarding.question", user?.id ?? null);
      }

      setIsSuccessView(true);
    } catch (err: any) {
      console.error("[Onboarding] Finalization error:", err);
      toast.error(
        t("onboardingUi.couldNotSaveYourSetup")
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (authLoading || needsEmailVerification(user) || (Boolean(user) && gate === "loading") || leaveOnboarding || (awaitingSubscription && !isSubmitting && !isSuccessView)) {
    return (
      <div className="flex h-screen w-full flex-col items-center justify-center bg-[#163020]">
        <div className="h-16 w-16 rounded-2xl bg-[#F4EBE1] flex items-center justify-center shadow-lg animate-pulse">
          <span className="font-outfit font-extrabold text-[#163020] text-3xl">B</span>
        </div>
      </div>
    );
  }

  if (user && legalGate.state !== "ok") {
    if (legalGate.state === "loading") {
      return (
        <div className="flex h-screen w-full flex-col items-center justify-center bg-[#163020]">
          <div className="h-16 w-16 rounded-2xl bg-[#F4EBE1] flex items-center justify-center shadow-lg animate-pulse">
            <span className="font-outfit font-extrabold text-[#163020] text-3xl">B</span>
          </div>
        </div>
      );
    }
    return (
      <LegalAcceptanceScreen user={user} state={legalGate.state} onRetry={legalGate.refetch} onSignOut={() => void signOut()} />
    );
  }

  const isWelcomeStep = phase === "welcome";
  const isSummaryStep = phase === "summary";
  const question: OnboardingQuestionId | null = isWelcomeStep || isSummaryStep ? null : phase;
  const step = question ? questionMeta(question).step : null;
  const position = question ? questionPosition(question, data) : null;
  const previous = previousPhase(phase, data);

  // Welcome screen: full-screen "Jardim imersivo" (presentation only; same texts and onStart).
  if (isWelcomeStep && !isSuccessView) {
    return <OnboardingWelcome onStart={() => goTo(nextPhase("welcome", data))} />;
  }

  return (
    <div
      data-testid="onboarding-shell"
      className="relative isolate min-h-screen w-full bg-[#2F4114] font-figtree text-slate-900 flex flex-col select-none"
    >
      {/* "Musgo imersivo" (presentation only): landing hero moss + branch texture, fixed behind a cream card */}
      <div
        aria-hidden="true"
        data-testid="onboarding-backdrop"
        className="pointer-events-none fixed inset-0 -z-10 bg-[radial-gradient(70%_60%_at_50%_38%,rgb(36_51_9/0.78),rgb(36_51_9/0.25)_70%,rgb(36_51_9/0)),url('/landing/hero-branches.webp')] bg-cover bg-center bg-no-repeat opacity-55"
      />
      {/* Top Header / Progress Bar */}
      {!isSuccessView && (
        <header ref={headerRef} className="sticky top-0 z-30 bg-[#2F4114] shadow-[0_8px_24px_-16px_rgb(0_0_0/0.6)] px-4 sm:px-8 py-3 sm:py-4">
          <div className="max-w-[41rem] mx-auto flex items-center justify-between">
            {/* Logo & Step indicator */}
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-xl bg-[#F8F5EC] flex items-center justify-center text-[#2F4114] font-outfit font-black text-lg shadow-sm">
                B
              </div>
              {isWelcomeStep && (
                <span className="text-xs sm:text-sm font-semibold text-[#2F4114] font-outfit bg-[#C9DD6A] px-2.5 py-0.5 rounded-full">
                  {t("onboardingUi.welcome")}
                </span>
              )}
              {isSummaryStep && (
                <span className="text-xs sm:text-sm font-semibold text-[#2F4114] font-outfit bg-[#C9DD6A] px-2.5 py-0.5 rounded-full">
                  {t("onboardingUi.bloomSummary")}
                </span>
              )}
            </div>

            {/* Skip Step Button (Available on steps 1-7) */}
            {!isWelcomeStep && !isSummaryStep && (
              <button
                type="button"
                onClick={handleSkipTrigger}
                className="text-xs sm:text-sm font-semibold text-[#EEF2E4]/85 hover:text-white px-3 py-1.5 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
              >
                {t("onboardingUi.skip")}
              </button>
            )}
          </div>

          {/* Thin progress bar of the real position (question N of M); the count stays for screen readers. */}
          {position && (
            <div
              role="progressbar"
              aria-label={fmt(t("onboardingUi.questionOf"), position.index, position.total)}
              aria-valuemin={0}
              aria-valuemax={position.total}
              aria-valuenow={position.index}
              data-testid="onboarding-progress"
              className="absolute inset-x-0 top-0 h-[3px] bg-[#EEF2E4]/15"
            >
              <div
                className="h-full rounded-r-full bg-[#C9DD6A] transition-[width] duration-500 ease-out"
                style={{ width: `${Math.round(questionProgress(phase, data) * 1000) / 10}%` }}
              />
            </div>
          )}
        </header>
      )}

      {/* Main Form Container */}
      <main className={`flex-1 w-full mx-auto px-3 sm:px-4 flex flex-col ${isWelcomeStep && !isSuccessView ? "max-w-xl py-4 sm:py-5 justify-center" : isSummaryStep ? "max-w-[48rem] pt-2 pb-8 sm:pt-4 sm:pb-12" : isSuccessView ? "max-w-[41rem] py-8 sm:py-16" : "max-w-[41rem] pt-2 pb-8 sm:pt-4 sm:pb-12"}`}>
        {/* Cream card: grows with each question's content; the page (not the card) scrolls */}
        <div
          data-testid="onboarding-card"
          className="w-full rounded-[22px] sm:rounded-[28px] bg-[#F8F5EC] px-5 py-6 sm:px-10 sm:py-10 shadow-[0_30px_70px_-28px_rgb(0_0_0/0.55)] ring-1 ring-black/5"
        >
        {isSuccessView ? (
          <div className="space-y-8 text-center max-w-lg mx-auto py-4 sm:py-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
            <div className="h-16 w-16 mx-auto rounded-full bg-emerald-100 flex items-center justify-center text-emerald-800 shadow-inner">
              <CheckCircle2 className="h-8 w-8 text-emerald-800" />
            </div>
            <div className="space-y-3">
              <h2 className="text-3xl font-extrabold font-outfit text-[#163020]">
                {t("onboardingUi.allSetYourBloomHas")}
              </h2>
              <p className="text-base text-stone-600 font-medium leading-relaxed">
                {t("onboardingUi.weVeTailoredYourExperience")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate({ to: "/" })}
              className="w-full flex h-14 items-center justify-center gap-2 rounded-2xl bg-[#163020] text-[#F4EBE1] hover:bg-[#1a3825] font-extrabold text-base shadow-lg transition-all cursor-pointer"
            >
              <span>{t("onboardingUi.enterBloom")}</span>
              <ArrowRight className="h-5 w-5" />
            </button>
          </div>
        ) : (
          <>
            <div ref={stepContentRef} className="animate-in fade-in slide-in-from-bottom-4 duration-300">
              {question && step === 1 && (
                <Step1AboutYou
                  question={question}
                  questionError={questionError}
                  nameError={nameError}
                  setNameError={setNameError}
                  data={data}
                  updateData={updateData}
                  isPt={isPt}
                />
              )}

              {question && step === 2 && <Step2YourBusiness data={data} updateData={updateData} isPt={isPt} />}

              {question && step === 3 && (
                <Step3YourSchedule
                  question={question}
                  questionError={questionError}
                  availabilityChosen={availabilityChosen}
                  setAvailabilityChosen={setAvailabilityChosen}
                  data={data}
                  updateData={updateData}
                  isPt={isPt}
                />
              )}

              {question && step === 4 && <Step4PlansPackages question={question} data={data} updateData={updateData} isPt={isPt} />}

              {question && step === 5 && <Step5Finances question={question} data={data} updateData={updateData} isPt={isPt} questionError={questionError} />}

              {question && step === 6 && (
                <Step6Payments
                  data={data}
                  updateData={updateData}
                  isPt={isPt}
                  questionError={questionError}
                  pendingCustom={pendingPaymentMethod}
                  setPendingCustom={setPendingPaymentMethod}
                />
              )}

              {question && step === 7 && <Step7Contracts data={data} updateData={updateData} isPt={isPt} />}

              {isSummaryStep && <StepFinalSummary data={data} isPt={isPt} />}
            </div>

            {/* Bottom Navigation CTAs */}
            {!isWelcomeStep && (
              <div className="mt-8 sm:mt-10 flex flex-wrap items-center justify-between gap-3">
                {previous ? (
                  <button
                    type="button"
                    onClick={handleBack}
                    className="h-12 px-5 flex items-center gap-2 rounded-2xl border border-stone-300 bg-white text-stone-700 hover:bg-stone-100 font-semibold text-sm shadow-sm transition-all cursor-pointer"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span>{t("onboardingUi.back")}</span>
                  </button>
                ) : (
                  <div />
                )}

                {question && questionMeta(question).optional && (
                  <button
                    type="button"
                    onClick={() => goTo(nextPhase(question, data))}
                    className="ml-auto h-12 px-3 text-sm font-semibold text-stone-500 hover:text-stone-800 rounded-xl hover:bg-stone-200/50 transition-colors cursor-pointer"
                  >
                    {t("onboardingUi.skipQuestion")}
                  </button>
                )}

                {!isSummaryStep ? (
                  <button
                    type="button"
                    onClick={handleNext}
                    className="h-12 px-8 flex items-center justify-center gap-2 rounded-2xl bg-[#163020] text-[#F4EBE1] hover:bg-[#1a3825] active:scale-[0.98] font-bold text-sm sm:text-base shadow-md transition-all cursor-pointer ml-auto"
                  >
                    <span>{t("onboardingUi.continue")}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleCompleteOnboarding}
                    disabled={isSubmitting}
                    className="flex-1 min-w-[13.75rem] h-14 flex items-center justify-center gap-2 rounded-2xl bg-[#163020] text-[#F4EBE1] hover:bg-[#1a3825] active:scale-[0.98] font-extrabold text-base sm:text-lg shadow-lg transition-all cursor-pointer disabled:opacity-50"
                  >
                    {isSubmitting ? (
                      <span className="flex items-center gap-2">
                        <Loader2 className="h-5 w-5 animate-spin" />
                        {t("onboardingUi.preparingYourBloom")}
                      </span>
                    ) : (
                      <span className="flex items-center gap-2">
                        <CheckCircle2 className="h-5 w-5" />
                        {t("onboardingUi.prepareMyBloom")}
                      </span>
                    )}
                  </button>
                )}
              </div>
            )}
          </>
        )}
        </div>
      </main>

      {/* Confirmation Modal for Skipping Entire Onboarding */}
      {showSkipWarningModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl space-y-6 text-center">
            <div className="h-14 w-14 rounded-2xl bg-amber-100 text-amber-800 mx-auto flex items-center justify-center">
              <HelpCircle className="h-7 w-7" />
            </div>

            <div className="space-y-2">
              <h3 className="text-xl font-bold font-outfit text-stone-900">
                {t("onboardingUi.areYouSureYouWant")}
              </h3>
              <p className="text-sm text-stone-600 leading-relaxed">
                {t("onboardingUi.bloomUsesThisInformationTo")}
              </p>
            </div>

            <div className="flex flex-col gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowSkipWarningModal(false)}
                className="w-full h-12 rounded-2xl bg-[#163020] text-[#F4EBE1] hover:bg-[#1a3825] font-bold text-sm shadow-sm transition-colors cursor-pointer"
              >
                {t("onboardingUi.continuePersonalizing")}
              </button>
              <button
                type="button"
                onClick={handleConfirmSkip}
                className="w-full h-11 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 font-bold text-xs text-stone-600 transition-colors cursor-pointer"
              >
                {t("onboardingUi.skipForNow")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mandatory name after skipping (saved to profiles.full_name) */}
      {showSkipNameModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <form
            ref={skipNameFormRef}
            onSubmit={(e) => { e.preventDefault(); handleFinishSkip(); }}
            className="bg-white rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl space-y-5 text-center"
          >
            <label htmlFor="skip-preferred-name" className="block text-xl font-bold font-outfit text-stone-900">
              {t("onboardingUi.skipNameTitle")}
            </label>
            <input
              id="skip-preferred-name"
              type="text"
              autoFocus
              autoComplete="given-name"
              maxLength={80}
              value={data.preferredName ?? ""}
              onChange={(e) => { updateData("preferredName", e.target.value); setNameError(false); }}
              placeholder={t("onboardingUi.eGDeBora")}
              aria-invalid={nameError}
              aria-describedby={nameError ? "skip-name-error" : undefined}
              className={`w-full h-12 rounded-xl border bg-white px-4 text-base text-stone-900 focus:outline-none focus:ring-2 ${nameError ? "border-destructive ring-2 ring-destructive focus:ring-destructive" : "border-stone-300 focus:ring-emerald-700"}`}
            />
            {nameError && <p id="skip-name-error" role="alert" className="text-sm text-destructive">{t("onboardingUi.nameRequired")}</p>}
            <button
              type="submit"
              disabled={savingSkipName}
              className="w-full h-12 rounded-2xl bg-[#163020] text-[#F4EBE1] hover:bg-[#1a3825] font-bold text-sm shadow-sm transition-colors cursor-pointer disabled:opacity-60"
            >
              {t("onboardingUi.skipNameSave")}
            </button>
          </form>
        </div>
      )}

      {/* Confirmation Modal for Skipping Hourly Rate in Step 5 */}
      {showHourlySkipModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl space-y-6 text-center">
            <div className="h-14 w-14 rounded-2xl bg-amber-100 text-amber-700 mx-auto flex items-center justify-center">
              <HelpCircle className="h-7 w-7" />
            </div>

            <div className="space-y-2">
              <h3 className="text-xl font-bold font-outfit text-stone-900">
                {t("onboardingUi.skipHourlyRate")}
              </h3>
              <p className="text-sm text-stone-600 leading-relaxed">
                {t("onboardingUi.yourHourlyRateHelpsBloom")}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowHourlySkipModal(false)}
                className="w-full h-11 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 font-bold text-sm text-stone-700 transition-colors cursor-pointer"
              >
                {t("onboardingUi.goBack")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowHourlySkipModal(false);
                  goTo(nextPhase("hourlyRate", data));
                }}
                className="w-full h-11 rounded-xl bg-[#163020] hover:bg-[#1a3825] font-bold text-sm text-[#F4EBE1] transition-colors cursor-pointer"
              >
                {t("onboardingUi.skipForNow")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* Questionnaire visual hierarchy (steps 1–7): one style per role, applied consistently. */
const STEP_EYEBROW = "text-xs font-bold text-emerald-800 tracking-wider uppercase font-outfit";
const Q_TITLE = "text-2xl sm:text-[1.75rem] font-extrabold font-landing-display text-stone-900 tracking-[-0.03em] leading-tight";
const FIELD_LABEL = "block text-sm font-semibold text-stone-700";
const Q_GROUP = "space-y-5";
const ANSWER_BUTTON = "flex min-h-12 items-center justify-between gap-3 px-4 py-3 rounded-2xl border text-sm sm:text-base font-semibold";

/** Question title with an optional discreet info tooltip beside it (tap on touch, hover/focus on desktop). */
function QuestionTitle({
  text,
  tip,
  id,
  as: Tag = "h2",
  className = Q_TITLE,
}: {
  text: string;
  tip?: string;
  id?: string;
  as?: "h2" | "h3";
  className?: string;
}) {
  const { t } = useLanguage();
  return (
    <div className="flex items-start gap-1.5">
      <Tag id={id} className={className}>
        {text}
      </Tag>
      {tip && (
        <InfoTooltip
          label={fmt(t("onboardingUi.questionInfo"), text)}
          text={tip}
          className="mt-1 sm:mt-1.5 text-stone-500"
        />
      )}
    </div>
  );
}

/* =========================================================================
   STEP 1 — ABOUT YOU
   ========================================================================= */
function Step1AboutYou({
  question,
  questionError,
  data,
  updateData,
  isPt,
  nameError,
  setNameError,
}: {
  question: OnboardingQuestionId;
  questionError: string | null;
  data: OnboardingData;
  updateData: <K extends keyof OnboardingData>(key: K, value: OnboardingData[K]) => void;
  isPt: boolean;
  nameError: boolean;
  setNameError: (v: boolean) => void;
}) {
  const { lang, t } = useLanguage();
  const toggleLanguage = (langId: string) => {
    let next: string[];
    if (data.languages.includes(langId)) {
      next = data.languages.filter((l) => l !== langId);
    } else {
      next = [...data.languages, langId];
    }
    updateData("languages", next);
  };

  return (
    <div className="space-y-6">
      {/* Title */}
      <div className="space-y-2">
        <span className="text-xs font-bold text-emerald-800 tracking-wider uppercase font-outfit">
          {t("onboardingUi.step1AboutYou")}
        </span>
      </div>

      {/* Preferred name (saved to profiles.full_name) */}
      {question === "name" && (
      <div data-onboarding-error-region className="space-y-3">
        <label
          htmlFor="onboarding-preferred-name"
          className={`block ${Q_TITLE}`}
        >
          {t("onboardingUi.whatWouldYouLikeTo")}
        </label>
        <input
          id="onboarding-preferred-name"
          type="text"
          autoComplete="given-name"
          maxLength={80}
          value={data.preferredName ?? ""}
          onChange={(e) => { updateData("preferredName", e.target.value); setNameError(false); }}
          placeholder={t("onboardingUi.eGDeBora")}
          aria-invalid={nameError}
          aria-describedby={nameError ? "onboarding-name-error" : undefined}
          className={`w-full h-12 rounded-xl border bg-white px-4 text-base text-stone-900 focus:outline-none focus:ring-2 ${nameError ? "border-destructive ring-2 ring-destructive focus:ring-destructive" : "border-stone-300 focus:ring-emerald-700"}`}
        />
        {nameError && <p id="onboarding-name-error" role="alert" className="text-sm text-destructive">{t("onboardingUi.nameRequired")}</p>}
      </div>
      )}

      {question === "languages" && (
      <>
      <QuestionTitle text={t("onboardingUi.whatLanguageSDoYou")} tip={t("onboardingUi.selectAllLanguagesYouTeach")} />

      {/* Languages Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {LANGUAGE_OPTIONS.map((langId) => {
          const selected = data.languages.includes(langId);
          return (
            <button
              key={langId}
              type="button"
              onClick={() => toggleLanguage(langId)}
              className={`${ANSWER_BUTTON} transition-all cursor-pointer ${
                selected
                  ? "bg-[#163020] text-[#F4EBE1] border-[#163020] shadow-sm"
                  : "bg-white text-stone-700 border-stone-200 hover:border-stone-300 hover:bg-stone-50/50"
              }`}
            >
              <span>{formatOnboardingLanguage(langId, lang)}</span>
              <div
                className={`h-5 w-5 rounded-md flex items-center justify-center text-xs transition-colors ${
                  selected ? "bg-emerald-500 text-white" : "border border-stone-300"
                }`}
              >
                {selected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
              </div>
            </button>
          );
        })}
      </div>

      {/* If "Other" is checked: the typed language is saved as a language tag (see teacher-languages.ts) */}
      {data.languages.includes(OTHER_LANGUAGE) && (
        <div data-onboarding-error-region className="pt-1 animate-in fade-in slide-in-from-top-2 duration-200">
          <label htmlFor="onboarding-other-language" className={`${FIELD_LABEL} mb-1.5`}>
            {t("onboardingUi.specifyOtherLanguage")}
          </label>
          <input
            id="onboarding-other-language"
            type="text"
            maxLength={CUSTOM_LANGUAGE_MAX}
            value={data.otherLanguage || ""}
            onChange={(e) => updateData("otherLanguage", e.target.value)}
            placeholder={t("onboardingUi.eGMandarinRussian")}
            aria-invalid={questionError === "otherLanguageRequired"}
            aria-describedby={questionError === "otherLanguageRequired" ? "onboarding-other-language-error" : undefined}
            className={`w-full h-11 px-4 rounded-xl border bg-white text-stone-800 focus:outline-none focus:ring-2 text-sm ${questionError === "otherLanguageRequired" ? "border-destructive ring-2 ring-destructive focus:ring-destructive" : "border-stone-300 focus:ring-emerald-700"}`}
          />
          {questionError === "otherLanguageRequired" && (
            <p id="onboarding-other-language-error" role="alert" className="mt-1.5 text-sm text-destructive">
              {t("onboardingUi.otherLanguageRequired")}
            </p>
          )}
        </div>
      )}
      </>
      )}

      {/* Management Tools Multi-Selection */}
      {question === "management" && (
      <div className={Q_GROUP}>
        <h3 className={Q_TITLE}>
          {t("onboarding.managementToolTitle")}
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {MANAGEMENT_OPTIONS.map((toolId) => {
            const currentTools = data.managementTools || [];
            const selected = currentTools.includes(toolId);

            const toggleTool = (idToToggle: string) => {
              let nextTools: string[];
              if (idToToggle === "none") {
                // Rule 2: "Não uso nenhum sistema" is exclusive
                nextTools = ["none"];
              } else {
                if (currentTools.includes(idToToggle)) {
                  nextTools = currentTools.filter((tItem) => tItem !== idToToggle);
                  if (nextTools.length === 0) {
                    nextTools = ["none"];
                  }
                } else {
                  // Add toolId and deselect "none"
                  nextTools = [...currentTools.filter((tItem) => tItem !== "none"), idToToggle];
                }
              }

              updateData("managementTools", nextTools);
              updateData("managementTool", nextTools[0] || "none");
            };

            return (
              <button
                key={toolId}
                type="button"
                onClick={() => toggleTool(toolId)}
                className={`${ANSWER_BUTTON} transition-all text-left cursor-pointer ${
                  selected
                    ? "bg-[#163020] text-[#F4EBE1] border-[#163020] shadow-sm"
                    : "bg-white text-stone-700 border-stone-200 hover:border-stone-300 hover:bg-stone-50/50"
                }`}
              >
                <span className="text-xs sm:text-sm">{formatOnboardingManagementTool(toolId, lang)}</span>
                <div
                  className={`h-5 w-5 rounded-md flex items-center justify-center text-xs transition-colors shrink-0 ${
                    selected ? "bg-emerald-500 text-white" : "border border-stone-300"
                  }`}
                >
                  {selected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                </div>
              </button>
            );
          })}
        </div>

        {/* Conditional Field 1: "Outra plataforma" (another_platform) */}
        {(data.managementTools || []).includes("another_platform") && (
          <div className="pt-2 space-y-1.5 animate-in fade-in slide-in-from-top-2 duration-200">
            <label className={FIELD_LABEL}>
              {t("onboarding.otherPlatformLabel")}
            </label>
            <input
              type="text"
              value={data.otherPlatformText || ""}
              onChange={(e) => updateData("otherPlatformText", e.target.value)}
              placeholder={t("onboarding.otherPlatformPlaceholder")}
              className="w-full h-11 px-4 rounded-xl border border-stone-300 bg-white text-stone-800 focus:outline-none focus:ring-2 focus:ring-emerald-700 text-sm shadow-xs"
            />
          </div>
        )}

        {/* Conditional Field 2: "Outro" (other) */}
        {(data.managementTools || []).includes("other") && (
          <div className="pt-2 space-y-1.5 animate-in fade-in slide-in-from-top-2 duration-200">
            <label className={FIELD_LABEL}>
              {t("onboarding.otherManagementLabel")}
            </label>
            <textarea
              rows={3}
              value={data.otherManagementText || ""}
              onChange={(e) => updateData("otherManagementText", e.target.value)}
              placeholder={t("onboarding.otherManagementPlaceholder")}
              className="w-full p-3.5 rounded-xl border border-stone-300 bg-white text-stone-800 focus:outline-none focus:ring-2 focus:ring-emerald-700 text-sm shadow-xs resize-none"
            />
          </div>
        )}
      </div>
      )}
    </div>
  );
}

/* =========================================================================
   STEP 2 — YOUR BUSINESS
   ========================================================================= */
function Step2YourBusiness({
  data,
  updateData,
  isPt,
}: {
  data: OnboardingData;
  updateData: <K extends keyof OnboardingData>(key: K, value: OnboardingData[K]) => void;
  isPt: boolean;
}) {
  const { lang, t } = useLanguage();
  return (
    <div className="space-y-6">
      {/* Title */}
      <div className="space-y-2">
        <span className="text-xs font-bold text-emerald-800 tracking-wider uppercase font-outfit">
          {t("onboardingUi.step2YourBusiness")}
        </span>
        <h2 className={Q_TITLE}>
          {t("onboardingUi.howManyActiveStudentsDo")}
        </h2>
      </div>

      {/* Options List */}
      <div className="space-y-3">
        {STUDENT_RANGE_OPTIONS.map((rangeId) => {
          const selected = data.studentRange === rangeId;
          return (
            <button
              key={rangeId}
              type="button"
              onClick={() => updateData("studentRange", rangeId)}
              className={`w-full ${ANSWER_BUTTON} transition-all cursor-pointer ${
                selected
                  ? "bg-[#163020] text-[#F4EBE1] border-[#163020] shadow-md scale-[1.01]"
                  : "bg-white text-stone-800 border-stone-200 hover:border-stone-300 hover:bg-stone-50"
              }`}
            >
              <div className="flex items-center gap-3">
                <Users className={`h-5 w-5 ${selected ? "text-emerald-400" : "text-stone-400"}`} />
                <span>{formatOnboardingStudentRange(rangeId, lang)}</span>
              </div>
              <div
                className={`h-5 w-5 rounded-full border flex items-center justify-center ${
                  selected ? "border-emerald-400 bg-emerald-500" : "border-stone-300"
                }`}
              >
                {selected && <div className="h-2 w-2 rounded-full bg-white" />}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* =========================================================================
   STEP 3 — YOUR SCHEDULE
   ========================================================================= */
function Step3YourSchedule({
  question,
  questionError,
  availabilityChosen: hasChosenAvailability,
  setAvailabilityChosen: setHasChosenAvailability,
  data,
  updateData,
  isPt,
}: {
  question: OnboardingQuestionId;
  questionError: string | null;
  availabilityChosen: boolean;
  setAvailabilityChosen: (chosen: boolean) => void;
  data: OnboardingData;
  updateData: <K extends keyof OnboardingData>(key: K, value: OnboardingData[K]) => void;
  isPt: boolean;
}) {
  const { lang, t } = useLanguage();
  const toggleDay = (day: string) => {
    let next: string[];
    if (data.workingDays.includes(day)) {
      next = data.workingDays.filter((d) => d !== day);
    } else {
      next = [...data.workingDays, day];
    }
    updateData("workingDays", next);
  };

  const handleUnifiedChange = (field: "startTime" | "endTime", val: string) => {
    const nextUni = { ...data.unifiedAvailability, [field]: val };
    updateData("unifiedAvailability", nextUni);

    // Copy to all custom availability days as well
    const nextCustom = { ...data.customAvailability };
    data.workingDays.forEach((day) => {
      nextCustom[day] = nextUni;
    });
    updateData("customAvailability", nextCustom);
  };

  const handleCustomDayChange = (day: string, field: "startTime" | "endTime", val: string) => {
    const nextCustom = {
      ...data.customAvailability,
      [day]: {
        ...(data.customAvailability[day] || { startTime: "09:00", endTime: "18:00" }),
        [field]: val,
      },
    };
    updateData("customAvailability", nextCustom);
  };

  return (
    <div className="space-y-6">
      {/* Title */}
      <div>
        <h2 className={STEP_EYEBROW}>
          {t("onboardingUi.step3YourSchedule")}
        </h2>
      </div>

      {/* Days Selection — Uniform 7-column grid */}
      {question === "workingDays" && (
      <section aria-labelledby="onboarding-working-days" className="space-y-5">
        <h3 id="onboarding-working-days" className={Q_TITLE}>
          {t("onboardingUi.selectYourWorkingDays")}
        </h3>
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {DEFAULT_DAYS.map((day) => {
            const selected = data.workingDays.includes(day);
            return (
              <Button
                key={day}
                type="button"
                variant="outline"
                onClick={() => toggleDay(day)}
                aria-pressed={selected}
                aria-label={formatWeekdayName(day, lang, false)}
                title={formatWeekdayName(day, lang, false)}
                className={`h-12 sm:h-14 min-w-0 px-0 rounded-xl text-xs sm:text-sm font-bold ${
                  selected
                    ? "bg-sidebar text-sidebar-foreground border-sidebar hover:bg-sidebar/90 hover:text-sidebar-foreground"
                    : "bg-card text-foreground border-border hover:bg-muted"
                }`}
              >
                {formatWeekdayName(day, lang, true)}
              </Button>
            );
          })}
        </div>
      </section>
      )}

      {/* Same availability question */}
      {question === "sameHours" && data.workingDays.length > 0 && (
        <section aria-labelledby="onboarding-same-hours" data-onboarding-error-region className="space-y-5">
          <h3 id="onboarding-same-hours" className={Q_TITLE}>
            {t("onboardingUi.doYouUsuallyHaveThe")}
          </h3>
          <div className="grid grid-cols-2 gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setHasChosenAvailability(true);
                updateData("sameAvailabilityAllDays", true);
              }}
              aria-pressed={hasChosenAvailability && data.sameAvailabilityAllDays}
              aria-controls="onboarding-hours"
              className={`h-auto min-h-12 px-3 py-3 rounded-xl whitespace-normal text-sm font-bold ${
                hasChosenAvailability && data.sameAvailabilityAllDays
                  ? "bg-sidebar text-sidebar-foreground border-sidebar hover:bg-sidebar/90 hover:text-sidebar-foreground"
                  : "bg-card text-foreground border-border hover:bg-muted"
              }`}
            >
              {t("onboardingUi.sameAvailabilityYes")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setHasChosenAvailability(true);
                updateData("sameAvailabilityAllDays", false);
              }}
              aria-pressed={hasChosenAvailability && !data.sameAvailabilityAllDays}
              aria-controls="onboarding-hours"
              className={`h-auto min-h-12 px-3 py-3 rounded-xl whitespace-normal text-sm font-bold ${
                hasChosenAvailability && !data.sameAvailabilityAllDays
                  ? "bg-sidebar text-sidebar-foreground border-sidebar hover:bg-sidebar/90 hover:text-sidebar-foreground"
                  : "bg-card text-foreground border-border hover:bg-muted"
              }`}
            >
              {t("onboardingUi.sameAvailabilityNo")}
            </Button>
          </div>
          {questionError === "sameHoursRequired" && (
            <p role="alert" data-onboarding-invalid="true" tabIndex={-1} className="text-sm text-destructive outline-none">
              {t("onboardingUi.sameHoursRequired")}
            </p>
          )}
        </section>
      )}

      {question === "hours" && data.workingDays.length > 0 && (
        <section id="onboarding-hours" aria-labelledby="onboarding-hours-title" className="space-y-5">
          <h3 id="onboarding-hours-title" className={Q_TITLE}>
            {t(data.sameAvailabilityAllDays ? "onboardingUi.standardTimeForAllDays" : "onboardingUi.configureEachDaySeparately")}
          </h3>
          {/* Unified availability editor */}
          {data.sameAvailabilityAllDays ? (
              <div className="grid grid-cols-2 gap-3">
                <label className="min-w-0 space-y-1.5 text-sm font-medium text-muted-foreground">
                  <span>{t("onboardingUi.scheduleStartTime")}</span>
                <input
                  type="time"
                  value={data.unifiedAvailability.startTime}
                  onChange={(e) => handleUnifiedChange("startTime", e.target.value)}
                  className="block h-11 w-full min-w-0 px-2.5 rounded-xl border border-input bg-card font-bold text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
                </label>
                <label className="min-w-0 space-y-1.5 text-sm font-medium text-muted-foreground">
                  <span>{t("onboardingUi.scheduleEndTime")}</span>
                <input
                  type="time"
                  value={data.unifiedAvailability.endTime}
                  onChange={(e) => handleUnifiedChange("endTime", e.target.value)}
                  className="block h-11 w-full min-w-0 px-2.5 rounded-xl border border-input bg-card font-bold text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
                </label>
              </div>
          ) : (
            /* Custom availability editor per selected day */
            <div className="space-y-3">
              {data.workingDays.map((day) => {
                const avail = data.customAvailability[day] || { startTime: "09:00", endTime: "18:00" };
                return (
                  <div
                    key={day}
                    className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] items-center gap-2.5 py-3 border-b border-border/70 last:border-b-0 last:pb-0"
                  >
                    <span className="text-sm font-bold text-foreground">
                      {formatWeekdayName(day, lang, false)}
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="time"
                        value={avail.startTime}
                        onChange={(e) => handleCustomDayChange(day, "startTime", e.target.value)}
                        aria-label={`${formatWeekdayName(day, lang, false)}: ${t("onboardingUi.scheduleStartTime")}`}
                        className="h-10 w-full min-w-0 px-2.5 rounded-xl border border-input bg-card font-bold text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                      />
                      <input
                        type="time"
                        value={avail.endTime}
                        onChange={(e) => handleCustomDayChange(day, "endTime", e.target.value)}
                        aria-label={`${formatWeekdayName(day, lang, false)}: ${t("onboardingUi.scheduleEndTime")}`}
                        className="h-10 w-full min-w-0 px-2.5 rounded-xl border border-input bg-card font-bold text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Optional recurring pauses (rest_blocks), offered only once the hours above are valid. */}
          {hasValidWorkingHours(data) && (
            <div className="pt-6 border-t border-border/70 animate-in fade-in duration-200">
              <RestBlocksSection data={data} updateData={updateData} isPt={isPt} />
            </div>
          )}
        </section>
      )}


      {/* ---- Optional: vacations & days off (teacher_time_off) ---- */}
      {question === "timeOff" && <TimeOffSection data={data} updateData={updateData} isPt={isPt} />}
    </div>
  );
}

/** True when every working day has a start before its end (fixed hours or one row per day). */
export function hasValidWorkingHours(data: Pick<OnboardingData, "workingDays" | "sameAvailabilityAllDays" | "unifiedAvailability" | "customAvailability">): boolean {
  const valid = (a: { startTime?: string; endTime?: string } | undefined) =>
    Boolean(a?.startTime && a?.endTime && a.startTime < a.endTime);
  if (data.workingDays.length === 0) return false;
  if (data.sameAvailabilityAllDays) return valid(data.unifiedAvailability);
  return data.workingDays.every((day) => valid(data.customAvailability[day] ?? { startTime: "09:00", endTime: "18:00" }));
}

const OPTIONAL_SECTION_DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

function RestBlocksSection({
  data,
  updateData,
  isPt,
}: {
  data: OnboardingData;
  updateData: <K extends keyof OnboardingData>(key: K, value: OnboardingData[K]) => void;
  isPt: boolean;
}) {
  const { lang, t } = useLanguage();
  const blocks = data.restBlocks || [];

  const addBlock = () => {
    const day = data.workingDays[0] || "Monday";
    const next: OnboardingRestBlock[] = [
      ...blocks,
      {
        id: `rest-${Date.now()}`,
        day,
        startTime: "12:00",
        endTime: "13:00",
        label: t("onboardingUi.break"),
      },
    ];
    updateData("restBlocks", next);
  };

  const updateBlock = (id: string, field: keyof OnboardingRestBlock, value: string) => {
    updateData(
      "restBlocks",
      blocks.map((b) => (b.id === id ? { ...b, [field]: value } : b))
    );
  };

  const removeBlock = (id: string) => {
    updateData("restBlocks", blocks.filter((b) => b.id !== id));
  };

  return (
    <div className={Q_GROUP}>
      <QuestionTitle
        as="h3"
        className="text-lg sm:text-xl font-bold font-landing-display text-stone-900 tracking-[-0.02em] leading-tight"
        text={t("onboardingUi.recurringBreaks")}
        tip={t("onboardingUi.fixedWeeklyBreaksLikeLunch")}
      />

      {blocks.length > 0 && (
        <div className="space-y-3">
          {blocks.map((b) => {
            const invalid = b.startTime >= b.endTime;
            return (
              <div
                key={b.id}
                className="p-3.5 bg-white rounded-2xl border border-stone-200 space-y-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={b.day}
                    onChange={(e) => updateBlock(b.id, "day", e.target.value)}
                    className="h-10 px-2.5 rounded-xl border border-stone-300 bg-stone-50 font-bold text-stone-800 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700 cursor-pointer"
                  >
                    {DEFAULT_DAYS.map((d) => (
                      <option key={d} value={d}>
                        {formatWeekdayName(d, lang, false)}
                      </option>
                    ))}
                  </select>
                  <input
                    type="time"
                    value={b.startTime}
                    onChange={(e) => updateBlock(b.id, "startTime", e.target.value)}
                    className="h-10 px-2.5 rounded-xl border border-stone-300 bg-stone-50 font-bold text-stone-800 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                  <span className="text-xs font-bold text-stone-400">–</span>
                  <input
                    type="time"
                    value={b.endTime}
                    onChange={(e) => updateBlock(b.id, "endTime", e.target.value)}
                    className="h-10 px-2.5 rounded-xl border border-stone-300 bg-stone-50 font-bold text-stone-800 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                  <input
                    type="text"
                    value={b.label || ""}
                    onChange={(e) => updateBlock(b.id, "label", e.target.value)}
                    placeholder={t("onboardingUi.nameOptional")}
                    className="h-10 px-3 flex-1 min-w-[8.125rem] rounded-xl border border-stone-300 bg-stone-50 font-medium text-stone-800 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                  <button
                    type="button"
                    onClick={() => removeBlock(b.id)}
                    className="h-10 w-10 flex items-center justify-center rounded-xl border border-stone-200 text-stone-400 hover:text-red-600 hover:border-red-200 hover:bg-red-50 transition-colors cursor-pointer"
                    aria-label={t("onboardingUi.removeBreak")}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                {invalid && (
                  <p className="text-xs font-semibold text-red-600 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {t("onboardingUi.endTimeMustBeAfter")}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      <button
        type="button"
        onClick={addBlock}
        className="w-full h-12 rounded-2xl border border-dashed border-stone-300 text-sm font-bold text-stone-600 hover:border-emerald-700 hover:text-emerald-800 hover:bg-emerald-50/50 transition-colors flex items-center justify-center gap-2 cursor-pointer"
      >
        <Plus className="w-4 h-4" />
        {t("onboardingUi.addBreak")}
      </button>
    </div>
  );
}

function TimeOffSection({
  data,
  updateData,
  isPt,
}: {
  data: OnboardingData;
  updateData: <K extends keyof OnboardingData>(key: K, value: OnboardingData[K]) => void;
  isPt: boolean;
}) {
  const { t } = useLanguage();
  const periods = data.timeOff || [];

  const addPeriod = () => {
    const today = new Date().toISOString().slice(0, 10);
    const next: OnboardingTimeOff[] = [
      ...periods,
      { id: `off-${Date.now()}`, startDate: today, endDate: today, title: "" },
    ];
    updateData("timeOff", next);
  };

  const updatePeriod = (id: string, field: keyof OnboardingTimeOff, value: string) => {
    updateData(
      "timeOff",
      periods.map((p) => {
        if (p.id !== id) return p;
        const updated = { ...p, [field]: value };
        if (field === "startDate" && updated.endDate < updated.startDate) {
          updated.endDate = updated.startDate;
        }
        return updated;
      })
    );
  };

  const removePeriod = (id: string) => {
    updateData("timeOff", periods.filter((p) => p.id !== id));
  };

  return (
    <div className={Q_GROUP}>
      <QuestionTitle as="h3" text={t("onboardingUi.vacationsDaysOff")} tip={t("onboardingUi.periodsWhenYouWonT")} />

      {periods.length > 0 && (
        <div className="space-y-3">
          {periods.map((p) => {
            const invalid = p.endDate < p.startDate;
            return (
              <div
                key={p.id}
                className="p-3.5 bg-white rounded-2xl border border-stone-200 space-y-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    value={p.startDate}
                    onChange={(e) => updatePeriod(p.id, "startDate", e.target.value)}
                    className="h-10 px-2.5 rounded-xl border border-stone-300 bg-stone-50 font-bold text-stone-800 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                  <span className="text-xs font-bold text-stone-400">–</span>
                  <input
                    type="date"
                    value={p.endDate}
                    min={p.startDate}
                    onChange={(e) => updatePeriod(p.id, "endDate", e.target.value)}
                    className="h-10 px-2.5 rounded-xl border border-stone-300 bg-stone-50 font-bold text-stone-800 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                  <input
                    type="text"
                    value={p.title || ""}
                    onChange={(e) => updatePeriod(p.id, "title", e.target.value)}
                    placeholder={t("onboardingUi.nameEGJulyVacation")}
                    className="h-10 px-3 flex-1 min-w-[9.375rem] rounded-xl border border-stone-300 bg-stone-50 font-medium text-stone-800 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                  <button
                    type="button"
                    onClick={() => removePeriod(p.id)}
                    className="h-10 w-10 flex items-center justify-center rounded-xl border border-stone-200 text-stone-400 hover:text-red-600 hover:border-red-200 hover:bg-red-50 transition-colors cursor-pointer"
                    aria-label={t("onboardingUi.removePeriod")}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                {invalid && (
                  <p className="text-xs font-semibold text-red-600 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {t("onboardingUi.endDateCanTBe")}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      <button
        type="button"
        onClick={addPeriod}
        className="w-full h-12 rounded-2xl border border-dashed border-stone-300 text-sm font-bold text-stone-600 hover:border-emerald-700 hover:text-emerald-800 hover:bg-emerald-50/50 transition-colors flex items-center justify-center gap-2 cursor-pointer"
      >
        <Plus className="w-4 h-4" />
        {t("onboardingUi.addPeriod")}
      </button>
    </div>
  );
}

/* =========================================================================
   STEP 4 — PLANS & PACKAGES
   ========================================================================= */
function Step4PlansPackages({
  question,
  data,
  updateData,
  isPt,
}: {
  question: OnboardingQuestionId;
  data: OnboardingData;
  updateData: <K extends keyof OnboardingData>(key: K, value: OnboardingData[K]) => void;
  isPt: boolean;
}) {
  const { lang, t } = useLanguage();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingPkg, setEditingPkg] = useState<OnboardingPackage | null>(null);

  const toggleLessonType = (typeId: string) => {
    let next: string[];
    if (data.lessonTypes.includes(typeId)) {
      next = data.lessonTypes.filter((tItem) => tItem !== typeId);
    } else {
      next = [...data.lessonTypes, typeId];
    }
    updateData("lessonTypes", next);
  };

  const handleOpenCreate = () => {
    setEditingPkg(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (pkg: OnboardingPackage) => {
    setEditingPkg(pkg);
    setIsModalOpen(true);
  };

  const handleRemovePackage = (pkgId: string) => {
    updateData(
      "packages",
      data.packages.filter((p) => p.id !== pkgId)
    );
  };

  const handleSavePackageModal = (formData: PackageFormData) => {
    if (formData.id) {
      // Edit existing package (prevents duplicate creation!)
      const updated = data.packages.map((p) =>
        p.id === formData.id
          ? {
              ...p,
              name: formData.name,
              price: formData.price,
              frequency: formData.frequency,
              duration: formData.duration,
              lessons: formData.lessons,
              method: formData.method,
              defaultInstallmentCount: formData.defaultInstallmentCount,
              billingModel: formData.billingModel,
              billingDurationType: formData.billingDurationType,
              contractMonths: formData.contractMonths,
            }
          : p
      );
      updateData("packages", updated);
    } else {
      // Create new package
      const newPkg: OnboardingPackage = {
        id: `pkg-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        name: formData.name,
        price: formData.price,
        frequency: formData.frequency,
        duration: formData.duration,
        lessons: formData.lessons,
        method: formData.method,
        defaultInstallmentCount: formData.defaultInstallmentCount,
        billingModel: formData.billingModel,
        billingDurationType: formData.billingDurationType,
        contractMonths: formData.contractMonths,
      };
      updateData("packages", [...data.packages, newPkg]);
    }
  };

  return (
    <div className="space-y-6">
      {/* Title */}
      <div className="space-y-2">
        <span className="text-xs font-bold text-emerald-800 tracking-wider uppercase font-outfit">
          {t("onboardingUi.step4PlansPackages")}
        </span>
      </div>

      {question === "lessonTypes" && (
      <>
      <QuestionTitle text={t("onboardingUi.whatTypeOfLessonsDo")} tip={t("onboardingUi.selectAllLessonModalities")} />

      {/* Lesson Types */}
      <div className="grid grid-cols-3 gap-3">
        {LESSON_TYPE_OPTIONS.map((typeId) => {
          const selected = data.lessonTypes.includes(typeId);
          return (
            <button
              key={typeId}
              type="button"
              onClick={() => toggleLessonType(typeId)}
              className={`flex min-h-12 items-center justify-center px-4 py-3 rounded-2xl border text-center font-semibold text-sm sm:text-base transition-all cursor-pointer ${
                selected
                  ? "bg-[#163020] text-[#F4EBE1] border-[#163020] shadow-sm"
                  : "bg-white text-stone-700 border-stone-200 hover:border-stone-300"
              }`}
            >
              {formatOnboardingLessonType(typeId, lang)}
            </button>
          );
        })}
      </div>
      </>
      )}

      {/* Packages Builder */}
      {question === "packages" && (
      <div className={Q_GROUP}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <QuestionTitle as="h3" text={t("onboarding.packagesStepTitle")} tip={t("onboarding.packagesStepSubtitle")} />

          <button
            type="button"
            onClick={handleOpenCreate}
            className="h-10 px-4 rounded-xl bg-[#163020] text-[#F4EBE1] hover:bg-[#1a3825] font-bold text-xs shadow-sm transition-all cursor-pointer flex items-center gap-1.5 shrink-0"
          >
            <Plus className="h-4 w-4" />
            <span>{t("onboardingUi.createPackage")}</span>
          </button>
        </div>

        {/* Active Packages List Catalog */}
        <div className="space-y-3">
          {data.packages.length === 0 ? (
            <div className="p-6 text-center rounded-2xl border border-dashed border-stone-300 bg-stone-50/50 space-y-2">
              <p className="text-sm font-medium text-stone-600">
                {t("onboardingUi.noPackagesCreatedYet")}
              </p>
              <p className="text-xs text-stone-400">
                {t("onboardingUi.youCanCreatePackagesNow")}
              </p>
            </div>
          ) : (
            data.packages.map((pkg) => {
              const freqLabel = formatOnboardingFrequency(pkg.frequency, lang);
              const methodLabel = decodePackageMethods(pkg.method).map((m) => formatOnboardingPaymentMethod(m, lang)).join(" · ");

              return (
                <div
                  key={pkg.id}
                  className="flex items-start justify-between gap-4 p-5 bg-white rounded-2xl border border-stone-200 shadow-xs hover:border-stone-300 transition-all"
                  data-testid="onboarding-package-card"
                >
                  <div className="min-w-0">
                    {/* name, then type in a softer tone (no badge) */}
                    <p className="font-display text-lg font-bold leading-tight text-stone-900">{pkg.name}</p>
                    <p className="mt-0.5 text-[0.8125rem] text-stone-500">{freqLabel}</p>
                    {/* lessons and lesson length on one line */}
                    <p className="mt-3 text-sm text-stone-700">
                      {pkg.lessons != null && pkg.lessons > 0 ? (
                        <>
                          {pkg.lessons} {t("onboardingUi.lessons")}{" "}
                          <span className="mx-0.5 text-stone-300" aria-hidden>·</span>{" "}
                        </>
                      ) : null}
                      {fmt(t("onboardingUi.minutesPerLesson"), pkg.duration)}
                    </p>
                    {/* price, with the installment suggestion right after (plain text) */}
                    <p className="mt-2 flex flex-wrap items-baseline gap-x-2">
                      <span className="font-display text-xl font-bold text-[#163020]">{formatReaisToBRL(pkg.price)}</span>{" "}
                      {pkg.frequency === "total" && pkg.defaultInstallmentCount && pkg.defaultInstallmentCount > 1 ? (
                        <span className="text-[0.8125rem] text-stone-500">
                          {fmt(
                            t("onboardingUi.installmentSuggestion"),
                            pkg.defaultInstallmentCount,
                            formatReaisToBRL(pkg.price / pkg.defaultInstallmentCount),
                          )}
                        </span>
                      ) : null}
                    </p>
                    {/* payment methods as plain text, after a little space */}
                    {methodLabel ? <p className="mt-3 text-[0.8125rem] text-stone-500">{methodLabel}</p> : null}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleOpenEdit(pkg)}
                      className="p-2 text-stone-400 hover:text-stone-700 rounded-lg hover:bg-stone-100 transition-colors cursor-pointer"
                      title={t("onboardingUi.editPackage")}
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemovePackage(pkg.id)}
                      className="p-2 text-stone-400 hover:text-red-600 rounded-lg hover:bg-red-50 transition-colors cursor-pointer"
                      title={t("onboardingUi.deletePackage")}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
      )}

      {/* Package Creation & Edition Shared Modal */}
      <PackageFormModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSave={handleSavePackageModal}
        initialData={editingPkg}
        extraMethods={data.paymentMethods.includes(OTHER_PAYMENT_METHOD) ? data.otherPaymentMethods ?? [] : []}
      />
    </div>
  );
}

/* =========================================================================
   STEP 5 — FINANCES
   ========================================================================= */
function Step5Finances({
  question,
  data,
  updateData,
  isPt,
  questionError,
}: {
  question: OnboardingQuestionId;
  data: OnboardingData;
  updateData: <K extends keyof OnboardingData>(key: K, value: OnboardingData[K]) => void;
  isPt: boolean;
  questionError: string | null;
}) {
  const { t } = useLanguage();
  return (
    <div className="space-y-6">
      {/* Title */}
      <div className="space-y-2">
        <span className="text-xs font-bold text-emerald-800 tracking-wider uppercase font-outfit">
          {t("onboardingUi.step5Finances")}
        </span>
      </div>

      {question === "monthlyGoal" && (
      <>
      <QuestionTitle text={t("onboardingUi.whatIsYourMonthlyIncome")} tip={t("onboardingUi.setAGoalToTrack")} />

      {/* Monthly Goal Input */}
      <div className="relative">
        <span className="absolute left-4 top-1/2 -translate-y-1/2 font-extrabold text-stone-400 text-lg">
          R$
        </span>
        {/* Shared Bloom money field, pt-BR mask: 10000 → 10.000 (10.000,00 on blur), max R$ 9.999.999,99.
            The extra classes only neutralize the base Input defaults, so the layout stays the same. */}
        <CurrencyInput
          grouped
          id="onboarding-monthly-goal"
          value={data.monthlyGoal}
          onChange={(value) => updateData("monthlyGoal", value)}
          placeholder="12.000"
          aria-invalid={questionError === "monthlyGoalInvalid"}
          aria-describedby={questionError === "monthlyGoalInvalid" ? "onboarding-monthly-goal-error" : undefined}
          className={`w-full h-14 pl-12 pr-4 py-0 rounded-2xl border bg-white text-stone-900 font-extrabold text-xl md:text-xl focus:outline-none focus:ring-2 focus-visible:ring-2 shadow-sm placeholder:text-stone-900/50 ${questionError === "monthlyGoalInvalid" ? "border-destructive ring-2 ring-destructive focus:ring-destructive focus-visible:ring-destructive" : "border-stone-300 focus:ring-emerald-700 focus-visible:ring-emerald-700"}`}
        />
      </div>
      {questionError === "monthlyGoalInvalid" && (
        <p id="onboarding-monthly-goal-error" role="alert" className="text-sm font-medium text-destructive">
          {t("onboardingUi.monthlyGoalInvalid")}
        </p>
      )}
      </>
      )}

      {/* Hourly Rate Question */}
      {question === "hourlyRate" && (
      <div className={Q_GROUP}>
        <h2 className={Q_TITLE}>
          {t("onboardingUi.doYouKnowYourHourly")}
        </h2>

        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => updateData("knowsHourlyRate", true)}
            className={`flex-1 min-h-12 py-3 px-4 rounded-xl border text-sm sm:text-base font-semibold transition-all cursor-pointer ${
              data.knowsHourlyRate === true
                ? "bg-[#163020] text-[#F4EBE1] border-[#163020]"
                : "bg-white text-stone-700 border-stone-300 hover:bg-stone-50"
            }`}
          >
            {t("onboardingUi.yes")}
          </button>
          <button
            type="button"
            onClick={() => updateData("knowsHourlyRate", false)}
            className={`flex-1 min-h-12 py-3 px-4 rounded-xl border text-sm sm:text-base font-semibold transition-all cursor-pointer ${
              data.knowsHourlyRate === false
                ? "bg-[#163020] text-[#F4EBE1] border-[#163020]"
                : "bg-white text-stone-700 border-stone-300 hover:bg-stone-50"
            }`}
          >
            {t("onboardingUi.no")}
          </button>
        </div>

        {data.knowsHourlyRate === true && (
          <div className="relative pt-2">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 font-bold text-stone-400 text-sm">
              R$ / hora
            </span>
            <input
              type="text"
              value={data.hourlyRate}
              onChange={(e) => updateData("hourlyRate", e.target.value)}
              placeholder="120"
              className="w-full h-12 pl-24 pr-4 rounded-2xl border border-stone-300 bg-white text-stone-800 font-bold text-base focus:outline-none focus:ring-2 focus:ring-emerald-700"
            />
          </div>
        )}
      </div>
      )}
    </div>
  );
}

/* =========================================================================
   STEP 6 — PAYMENTS
   ========================================================================= */
function Step6Payments({
  data,
  updateData,
  isPt,
  questionError,
  pendingCustom,
  setPendingCustom,
}: {
  data: OnboardingData;
  updateData: <K extends keyof OnboardingData>(key: K, value: OnboardingData[K]) => void;
  isPt: boolean;
  questionError: string | null;
  pendingCustom: string;
  setPendingCustom: (value: string) => void;
}) {
  const { lang, t } = useLanguage();
  const customs = data.otherPaymentMethods ?? [];
  const hasError = questionError === "otherPaymentRequired";
  const addCustom = () => {
    const clean = normalizeCustomPaymentMethod(pendingCustom);
    if (!clean) return;
    // A label equal to a built-in (e.g. "pix") or already added is not added twice.
    if (builtinPaymentMethodKey(clean)) {
      const key = builtinPaymentMethodKey(clean)!;
      if (!data.paymentMethods.includes(key)) updateData("paymentMethods", [...data.paymentMethods, key]);
    } else {
      updateData("otherPaymentMethods", dedupePaymentMethods([...customs, clean]).slice(0, CUSTOM_PAYMENT_METHODS_LIMIT));
    }
    setPendingCustom("");
  };
  const removeCustom = (label: string) => {
    updateData("otherPaymentMethods", customs.filter((c) => c !== label));
  };
  const togglePaymentMethod = (methodId: string) => {
    let next: string[];
    if (data.paymentMethods.includes(methodId)) {
      next = data.paymentMethods.filter((m) => m !== methodId);
    } else {
      next = [...data.paymentMethods, methodId];
    }
    updateData("paymentMethods", next);
  };

  return (
    <div className="space-y-6">
      {/* Title */}
      <div className="space-y-2">
        <span className="text-xs font-bold text-emerald-800 tracking-wider uppercase font-outfit">
          {t("onboardingUi.step6Payments")}
        </span>
        <QuestionTitle text={t("onboardingUi.howDoYourStudentsUsually")} tip={t("onboardingUi.weWillAutomaticallyCreatePayment")} />
      </div>

      {/* Payment Options */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {PAYMENT_METHOD_OPTIONS.map((methodId) => {
          const selected = data.paymentMethods.includes(methodId);
          return (
            <button
              key={methodId}
              type="button"
              onClick={() => togglePaymentMethod(methodId)}
              className={`${ANSWER_BUTTON} transition-all cursor-pointer ${
                selected
                  ? "bg-[#163020] text-[#F4EBE1] border-[#163020] shadow-sm"
                  : "bg-white text-stone-700 border-stone-200 hover:border-stone-300 hover:bg-stone-50"
              }`}
            >
              <div className="flex items-center gap-3">
                <CreditCard className={`h-4 w-4 ${selected ? "text-emerald-400" : "text-stone-400"}`} />
                <span>{formatOnboardingPaymentMethod(methodId, lang)}</span>
              </div>
              <div
                className={`h-5 w-5 rounded-md flex items-center justify-center text-xs transition-colors ${
                  selected ? "bg-emerald-500 text-white" : "border border-stone-300"
                }`}
              >
                {selected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
              </div>
            </button>
          );
        })}
      </div>

      {/* "Outro": custom methods typed by the teacher, saved with the others and offered across Bloom */}
      {data.paymentMethods.includes(OTHER_PAYMENT_METHOD) && (
        <div data-onboarding-error-region className="space-y-2.5 animate-in fade-in slide-in-from-top-2 duration-200">
          <label htmlFor="onboarding-other-payment" className={FIELD_LABEL}>
            {t("onboardingUi.otherPaymentLabel")}
          </label>
          <div className="flex gap-2">
            <input
              id="onboarding-other-payment"
              type="text"
              maxLength={CUSTOM_PAYMENT_METHOD_MAX}
              value={pendingCustom}
              onChange={(e) => setPendingCustom(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addCustom();
                }
              }}
              placeholder={t("onboardingUi.otherPaymentPlaceholder")}
              aria-invalid={hasError}
              aria-describedby={hasError ? "onboarding-other-payment-error" : undefined}
              className={`min-w-0 flex-1 h-11 px-4 rounded-xl border bg-white text-stone-800 focus:outline-none focus:ring-2 text-sm ${hasError ? "border-destructive ring-2 ring-destructive focus:ring-destructive" : "border-stone-300 focus:ring-emerald-700"}`}
            />
            <button
              type="button"
              onClick={addCustom}
              disabled={!normalizeCustomPaymentMethod(pendingCustom) || customs.length >= CUSTOM_PAYMENT_METHODS_LIMIT}
              className="h-11 px-4 rounded-xl bg-[#163020] text-[#F4EBE1] hover:bg-[#1a3825] font-bold text-sm shadow-sm transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 shrink-0"
            >
              <Plus className="h-4 w-4" />
              {t("onboardingUi.addPaymentMethod")}
            </button>
          </div>
          {hasError && (
            <p id="onboarding-other-payment-error" role="alert" className="text-sm text-destructive">
              {t("onboardingUi.otherPaymentRequired")}
            </p>
          )}
          {customs.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label={t("onboardingUi.otherPaymentLabel")}>
              {customs.map((label) => (
                <li key={label} className="flex items-center gap-1 rounded-full bg-[#163020] text-[#F4EBE1] pl-3 pr-1 py-1 text-sm font-semibold">
                  <span>{label}</span>
                  <button
                    type="button"
                    onClick={() => removeCustom(label)}
                    aria-label={fmt(t("onboardingUi.removePaymentMethod"), label)}
                    className="h-6 w-6 grid place-items-center rounded-full hover:bg-white/15 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/* =========================================================================
   STEP 7 — CONTRACTS
   ========================================================================= */
function Step7Contracts({
  data,
  updateData,
  isPt,
}: {
  data: OnboardingData;
  updateData: <K extends keyof OnboardingData>(key: K, value: OnboardingData[K]) => void;
  isPt: boolean;
}) {
  const { lang, t } = useLanguage();
  const options: Array<"YES" | "NO" | "Planning to start"> = [
    "YES",
    "NO",
    "Planning to start",
  ];

  return (
    <div className="space-y-6">
      {/* Title */}
      <div className="space-y-2">
        <span className="text-xs font-bold text-emerald-800 tracking-wider uppercase font-outfit">
          {t("onboardingUi.step7Contracts")}
        </span>
        <QuestionTitle text={t("onboardingUi.doYouUseLessonContracts")} tip={t("onboardingUi.bloomIncludesReadyMadeTemplates")} />
      </div>

      {/* Options */}
      <div className="space-y-3">
        {options.map((optKey) => {
          const selected = data.contractsPreference === optKey;
          return (
            <button
              key={optKey}
              type="button"
              onClick={() => updateData("contractsPreference", optKey)}
              className={`w-full ${ANSWER_BUTTON} transition-all cursor-pointer ${
                selected
                  ? "bg-[#163020] text-[#F4EBE1] border-[#163020] shadow-md scale-[1.01]"
                  : "bg-white text-stone-800 border-stone-200 hover:border-stone-300 hover:bg-stone-50"
              }`}
            >
              <div className="flex items-center gap-3">
                <FileText className={`h-5 w-5 ${selected ? "text-emerald-400" : "text-stone-400"}`} />
                <span>{formatOnboardingContractPreference(optKey, lang)}</span>
              </div>
              <div
                className={`h-5 w-5 rounded-full border flex items-center justify-center ${
                  selected ? "border-emerald-400 bg-emerald-500" : "border-stone-300"
                }`}
              >
                {selected && <div className="h-2 w-2 rounded-full bg-white" />}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* =========================================================================
   FINAL SUMMARY SCREEN
   ========================================================================= */
function StepFinalSummary({ data, isPt }: { data: OnboardingData; isPt: boolean }) {
  const { lang, t } = useLanguage();

  // Same list that will be saved: the typed language appears as its own tag.
  const formattedLanguages = finalOnboardingLanguages(data.languages || [], data.otherLanguage)
    .map((l) => formatOnboardingLanguage(l, lang))
    .join(", ") || (t("onboardingUi.notSpecified"));

  const formattedStudents = formatOnboardingStudentRange(data.studentRange, lang);

  const formattedDays = (data.workingDays || [])
    .map((d) => formatWeekdayName(d, lang, true))
    .join(", ") || "-";

  const packagesCount = data.packages ? data.packages.length : 0;
  const formattedPackages = fmt(t("onboardingUi.packageS"), packagesCount);

  const goalAmount = parseGroupedMoney(data.monthlyGoal);
  const formattedGoal = `R$ ${isValidMoneyAmount(goalAmount) ? formatMoneyAmount(goalAmount) : data.monthlyGoal || "0"}`;

  const formattedTools = (data.managementTools || [])
    .map((toolId) => {
      const label = formatOnboardingManagementTool(toolId, lang);
      if (toolId === "another_platform" && data.otherPlatformText) {
        return `${label} (${data.otherPlatformText})`;
      }
      if (toolId === "other" && data.otherManagementText) {
        return `${label} (${data.otherManagementText})`;
      }
      return label;
    })
    .join(", ") || "-";

  const formattedPaymentMethods = finalOnboardingPaymentMethods(data.paymentMethods || [], data.otherPaymentMethods ?? [])
    .map((method) => formatOnboardingPaymentMethod(method, lang))
    .join(", ") || "-";

  return (
    <div className="space-y-6">
      {/* Title */}
      <div className="text-center space-y-2">
        <div className="h-12 w-12 rounded-2xl bg-emerald-100 text-emerald-800 mx-auto flex items-center justify-center">
          <CheckCircle2 className="h-6 w-6" />
        </div>
        <h2 className="text-3xl font-extrabold font-outfit text-stone-900 tracking-tight">
          {t("onboardingUi.everythingIsSet")}
        </h2>
        <p className="text-sm text-stone-600 max-w-sm mx-auto">
          {t("onboardingUi.hereIsASummaryOf")}
        </p>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
        {/* Languages */}
        <div className="p-4 bg-white rounded-2xl border border-stone-200 space-y-1">
          <span className="text-xs font-bold text-stone-400 uppercase font-outfit flex items-center gap-1.5">
            <Globe className="h-3.5 w-3.5 text-emerald-700" />
            {t("onboardingUi.languages")}
          </span>
          <p className="font-bold text-stone-800 text-sm">
            {formattedLanguages}
          </p>
        </div>

        {/* Students */}
        <div className="p-4 bg-white rounded-2xl border border-stone-200 space-y-1">
          <span className="text-xs font-bold text-stone-400 uppercase font-outfit flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5 text-emerald-700" />
            {t("onboardingUi.activeStudents")}
          </span>
          <p className="font-bold text-stone-800 text-sm">
            {formattedStudents}
          </p>
        </div>

        {/* Working Days */}
        <div className="p-4 bg-white rounded-2xl border border-stone-200 space-y-1">
          <span className="text-xs font-bold text-stone-400 uppercase font-outfit flex items-center gap-1.5">
            <CalendarIcon className="h-3.5 w-3.5 text-emerald-700" />
            {t("onboardingUi.workingDays")}
          </span>
          <p className="font-bold text-stone-800 text-sm">
            {formattedDays}
          </p>
        </div>

        {/* Packages */}
        <div className="p-4 bg-white rounded-2xl border border-stone-200 space-y-1">
          <span className="text-xs font-bold text-stone-400 uppercase font-outfit flex items-center gap-1.5">
            <Briefcase className="h-3.5 w-3.5 text-emerald-700" />
            {t("onboardingUi.packagesCreated")}
          </span>
          <p className="font-bold text-stone-800 text-sm">
            {formattedPackages}
          </p>
        </div>

        {/* Monthly Goal */}
        <div className="p-4 bg-white rounded-2xl border border-stone-200 space-y-1">
          <span className="text-xs font-bold text-stone-400 uppercase font-outfit flex items-center gap-1.5">
            <TrendingUp className="h-3.5 w-3.5 text-emerald-700" />
            {t("onboardingUi.monthlyGoal")}
          </span>
          <p className="font-bold text-stone-800 text-sm">
            {formattedGoal}
          </p>
        </div>

        {/* Management Tools */}
        <div className="p-4 bg-white rounded-2xl border border-stone-200 space-y-1">
          <span className="text-xs font-bold text-stone-400 uppercase font-outfit flex items-center gap-1.5">
            <Briefcase className="h-3.5 w-3.5 text-emerald-700" />
            {t("onboardingUi.managementTools")}
          </span>
          <p className="font-bold text-stone-800 text-sm">
            {formattedTools}
          </p>
        </div>

        {/* Payment Methods */}
        <div className="p-4 bg-white rounded-2xl border border-stone-200 space-y-1">
          <span className="text-xs font-bold text-stone-400 uppercase font-outfit flex items-center gap-1.5">
            <CreditCard className="h-3.5 w-3.5 text-emerald-700" />
            {t("onboardingUi.paymentMethods")}
          </span>
          <p className="font-bold text-stone-800 text-sm">
            {formattedPaymentMethods}
          </p>
        </div>
      </div>
    </div>
  );
}

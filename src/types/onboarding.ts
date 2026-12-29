export interface OnboardingPackage {
  id: string;
  name: string;
  /** Lessons in the course when it has a predetermined number; null = not informed (never invented). */
  lessons: number | null;
  price: number; // stored in REAIS (e.g., 500 for R$ 500,00)
  duration?: number; // lesson duration in minutes
  frequency?: "Monthly" | "total" | "One-time" | "Weekly" | string; // "Monthly" (Mensalidade), "total" (Valor total), or "One-time" (Aula avulsa)
  defaultInstallmentCount?: number; // default suggested installment count for total value package
  billingModel?: "monthly" | "installment_total" | "one_time";
  billingDurationType?: "fixed" | "continuous" | null;
  contractMonths?: number | null;
  /** Payment methods for this package, joined by " | " in packages.method (see teacher-payment-methods.ts). */
  method?: string;
}

export interface DayAvailability {
  startTime: string; // "09:00"
  endTime: string;   // "18:00"
}

/** Recurring weekly rest block collected in onboarding (saved to settings.rest_blocks) */
export interface OnboardingRestBlock {
  id: string;
  day: string; // "Monday"
  startTime: string; // "12:00"
  endTime: string; // "13:30"
  label?: string;
}

/** Vacation / day-off period collected in onboarding (saved to teacher_time_off) */
export interface OnboardingTimeOff {
  id: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  title?: string;
}

export interface OnboardingData {
  // Step 1 - About You
  /** Preferred display name. Persisted only in public.profiles.full_name (local draft is UI state). */
  preferredName?: string;
  languages: string[];
  otherLanguage?: string;
  managementTool?: string; // Legacy string for backward compatibility
  managementTools: string[];
  otherPlatformText?: string;
  otherManagementText?: string;

  // Step 2 - Your Business
  studentRange: string;

  // Step 3 - Your Schedule
  workingDays: string[];
  sameAvailabilityAllDays: boolean;
  unifiedAvailability: DayAvailability;
  customAvailability: Record<string, DayAvailability>;
  /** Optional — recurring weekly pauses (rest_blocks) */
  restBlocks: OnboardingRestBlock[];
  /** Optional — vacations and days off (teacher_time_off) */
  timeOff: OnboardingTimeOff[];

  // Step 4 - Plans & Packages
  lessonTypes: string[];
  packages: OnboardingPackage[];

  // Step 5 - Finances
  monthlyGoal: string;
  monthlyExpense: string;
  knowsHourlyRate: boolean | null;
  hourlyRate: string;

  // Step 6 - Payments
  paymentMethods: string[];
  /** Custom methods typed after choosing "Outro" (kept as labels; saved only while "Outro" is on). */
  otherPaymentMethods?: string[];

  // Step 7 - Contracts
  contractsPreference: "YES" | "NO" | "Planning to start" | "";
}

export interface OnboardingState {
  currentStep: number; // 1 to 8 (8 is summary)
  data: OnboardingData;
  isDraftSaved: boolean;
}

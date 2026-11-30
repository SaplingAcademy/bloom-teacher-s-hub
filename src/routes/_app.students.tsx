import { reportUserError, toUserMessage } from "@/lib/user-error";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, useEffect, useRef } from "react";
import { coursePeriodFromStudent } from "@/lib/lesson-plan-period";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLanguage } from "@/hooks/use-language";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { t as i18nT } from "@/lib/i18n";
import { usePlan } from "@/hooks/use-plan";
import { canAddActiveStudent, countActiveStudents, isFreePlanLimitError } from "@/lib/plans";
import { useAuth } from "@/hooks/use-auth";
import { useUnusualHourReminder } from "@/hooks/use-unusual-hour-reminder";
import { changedRecurringStartTimes } from "@/lib/unusual-hour-reminders";
import { studentStartDate } from "@/lib/student-start-date";
import { StudentStartDateField } from "@/components/bloom/StudentStartDateField";
import { useTeacherLanguages } from "@/hooks/use-teacher-languages";
import { useCatalogOptions } from "@/hooks/use-catalog-options";
import {
  getActiveCatalogOptions,
  resolveCatalogLabel,
  type CatalogCategory,
} from "@/lib/catalog-options";
import { CatalogOptionSelect } from "@/components/bloom/CatalogOptionSelect";
import {
  saveStudentEnrollmentAgreement,
  updateStudentAgreementSchedule,
  FinanceSyncError,
  calculateLastDueDate,
  calculateInstallmentSchedule,
  getFirstDueDateFromDay,
  getStudentFinancialSummary,
  getStudentPackageHistory,
  getStudentPaymentHistory,
  getStudentFinancialTimeline,
  checkPackageExpirationAlerts,
  markInvoiceAsPaid,
  updateInvoiceStatus,
  formatCentsToBRL,
  formatReaisToBRL,
  StudentFinancialSummary,
  PackageRenewalAlert,
  PackageAgreementRecord,
  PaymentHistoryItem,
  FinancialTimelineEvent,
} from "@/lib/finance-engine";
import { PackageRenewalModal } from "@/components/bloom/PackageRenewalModal";
import { PriorPaymentsDialog } from "@/components/bloom/PriorPaymentsDialog";
import { buildBillingAgreement, billingModelFromPackage } from "@/lib/billing-domain";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";
import { useSaveFeedback } from "@/hooks/use-save-feedback";
import { SaveButtonLabel, SaveErrorMessage } from "@/components/bloom/SaveFeedback";
import { createLatestWinsSaver, updateStudentColor, type ColorSaveStatus } from "@/lib/student-color";
import type { BrandColorKey } from "@/lib/brand-colors";
import {
  Users,
  Search,
  Plus,
  ChevronLeft,
  Phone,
  Mail,
  Calendar,
  Clock,
  BookOpen,
  CheckSquare,
  FileText,
  DollarSign,
  MessageSquare,
  TrendingUp,
  Settings,
  Trash2,
  FileCode,
  Tag,
  AlertCircle,
  User,
  UserX,
  Receipt,
  UserCheck,
  ChevronDown,
  Pencil,
  RefreshCw,
  Loader2,
} from "lucide-react";
import { PageHeader } from "@/components/bloom/PageHeader";
import { InfoTooltip } from "@/components/bloom/InfoTooltip";
import { CardsGridSkeleton } from "@/components/bloom/skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogClose,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const Route = createFileRoute("/_app/students")({
  validateSearch: (search: Record<string, unknown>): {
    studentId?: string;
    classId?: string;
    eventId?: string;
    tab?: string;
  } => ({
    ...(typeof search.studentId === "string" ? { studentId: search.studentId } : {}),
    // Deep links (e.g. Today priorities) may open a specific student hub tab.
    ...(typeof search.tab === "string" && ["Overview", "Lessons", "Progress", "Finance", "Contracts", "Settings"].includes(search.tab)
      ? { tab: search.tab }
      : {}),
    ...(typeof search.classId === "string" ? { classId: search.classId } : {}),
    ...(typeof search.eventId === "string" ? { eventId: search.eventId } : {}),
  }),
  head: () => ({
    meta: [
      { title: "Students · Bloom" },
      { property: "og:title", content: "Students · Bloom" },
      { property: "og:description", content: "Manage students, classes and their academic and financial history in Bloom." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      {
        name: "description",
        content: "Manage your students, progress and class history in one place.",
      },
    ],
  }),
  component: StudentsPage,
});

import {
  CEFRLevel,
  CourseFocus,
  StudentStatus,
  StudentType,
  ScheduleDetails,
  CalendarEvent,
  getCalendarEvents,
  saveCalendarEvents,
  syncStudentScheduleWithEvents,
  deleteStudentEvents,
  syncStudentSchedulesToSupabaseEvents,
} from "@/lib/calendar-sync";
import { StudentLessonPlanTable } from "@/components/bloom/StudentLessonPlanTable";
import { StudentClassLessonsHistory } from "@/components/bloom/StudentClassLessonsHistory";
import { StudentContractsSection } from "@/components/bloom/StudentContractsSection";
import { StudentProgressSection } from "@/components/bloom/StudentProgressSection";
import { StudentContractRegistrationFields } from "@/components/bloom/StudentContractRegistrationFields";
import { createCurrentStudentContract, uploadContractDocument } from "@/lib/student-contracts";
import {
  StudentLesson,
  fetchStudentLessonsOrThrow,
  ensureStudentLessonPlanInitialized,
} from "@/lib/lesson-plan-sync";

import {
  AddTypeSelectionModal,
  ClassFormModal,
  ClassSessionAttendanceModal,
  ClassCard,
  ClassDetailsView,
} from "@/components/bloom/ClassManagementComponents";
import {
  ClassWithDetails,
  fetchTeacherClasses,
  fetchActiveClassMemberStudentIds,
} from "@/lib/class-sync";
import { InactivateStudentModal } from "@/components/bloom/InactivateStudentModal";
import { ClassRemovalModal, type StudentNextStep } from "@/components/bloom/ClassRemovalModal";

export interface ScheduleInput {
  id?: string;
  weekday: string;
  startTime: string;
  duration: number;
  deliveryMode: "Online" | "In person";
  locationLink: string;
  colorKey?: string | null;
}

import { ColorSelector } from "@/components/bloom/ColorSelector";
import { CalendarColorPicker } from "@/components/bloom/CalendarColorPicker";
import {
  findInvalidMeetingUrl,
  persistStudentSchedules,
  rowDurationMinutes,
  rowToFormInput,
  sortScheduleRows,
  type StudentScheduleRow,
} from "@/lib/student-schedules";
import { getBrandColorMeta } from "@/lib/brand-colors";

interface Student {
  id: string;
  name: string;
  whatsapp: string;
  email?: string;
  level: string;
  focus: string;
  languageStudied?: string;
  modality?: string | null;
  type: StudentType;
  status: StudentStatus;
  schedule: string; // e.g. "Tue • 7:00 PM"
  groupSize?: number; // only if type === "Group"
  packageId?: string; // linked package
  createdAt: string;
  lastActive: string;
  notes?: string;
  color_key?: string;
  scheduleDetails?: ScheduleDetails;
  courseStartDate?: string;
  courseEndDate?: string;
  schedules?: ScheduleInput[];
  linkedGroupId?: string;
  lessonsRemaining?: number;
  lessonsDelivered?: number;
  inactivationDate?: string;
  inactivationReason?: string;
  activeAgreement?: {
    id: string;
    packageId: string;
    dueDay: number | null;
    firstDueDate: string;
    paymentMethod: string;
    installmentCount: number | null;
  };
}

interface Package {
  id: string;
  name: string;
  price: number;
  frequency: string;
  duration: number;
  lessons: number;
  method: string;
  defaultInstallmentCount?: number;
  billingModel?: "monthly" | "installment_total" | "one_time";
  billingDurationType?: "fixed" | "continuous" | null;
  contractMonths?: number | null;
}

interface Transaction {
  id: string;
  studentId: string;
  studentName: string;
  packageName: string;
  amount: number;
  dueDate: string;
  status: "Paid" | "Pending" | "Overdue";
}

// Translations
const translations = {
  en: {
    langToggle: "PT",
    title: "Students & Groups",
    description: "Manage your student profiles, class groups, levels and schedules.",
    addStudent: "Add Student",
    searchPlaceholder: "Search students or groups...",
    filterLevel: "All Levels",
    filterFocus: "All Languages",
    filterStatus: "All Statuses",
    sortLabel: "Sort by",
    sortByActive: "Recently Active",
    sortByAlpha: "Alphabetical",
    sortByCreated: "Recently Created",
    studentCardClasses: "Classes:",
    active: "Active",
    paused: "Paused",
    trial: "Trial",
    lead: "Lead",
    groupBadge: "group",
    studentsCount: "students",
    emptyList: "No students or groups found matching the filters.",
    backToGrid: "Back to list",
    tabOverview: "Overview",
    tabLessons: "Lessons",
    tabAttendance: "Attendance",
    tabHomework: "Homework",
    tabNotes: "Notes",
    tabResources: "Resources",
    tabFinance: "Finance",
    tabMessages: "Messages",
    tabTimeline: "Timeline",
    tabProgress: "Progress",
    tabContracts: "Contracts",
    tabSettings: "Settings",
    hubTitle: "Student Hub",
    deleteStudent: "Delete Student",
    confirmDelete: "Are you sure you want to delete this student?",
    // Modal fields
    modalTitle: "Create Student Profile",
    fieldName: "Full Name or Group Title",
    fieldPhone: "Phone",
    fieldEmail: "Email (Optional)",
    fieldLevel: "Level",
    fieldFocus: "Focus / Goal",
    fieldModality: "Modality",
    noneOption: "None",
    selectLevel: "Select the level",
    selectFocus: "Select the focus",
    selectModality: "Select the modality",
    fieldType: "Student Type",
    fieldStatus: "Initial Status",
    fieldSchedule: "Weekly Schedule",
    fieldGroupSize: "Group Size (if Group)",
    fieldPackage: "Assigned Finance Package",
    btnCreate: "Create Student",
    btnSave: "Save Changes",
    btnCancel: "Cancel",
    placeholderName: "e.g., John Smith or Group B1",
    placeholderPhone: "e.g. +1 407 555 1234",
    placeholderSchedule: "e.g., Mon • 10:00 AM",
    // Student Hub Finance Tab
    financeCurrentPkg: "Current Active Package",
    financeNoPkg: "No active package assigned.",
    financeHistory: "Payment Ledger",
    financeUpcoming: "Upcoming / Due payments",
    financeOutstanding: "Outstanding Balance",
    financePriceCycle: "cycle",
    financePaid: "Paid",
    financePending: "Pending",
    financeOverdue: "Overdue",
    lessonsCount: "lessons",
    durationMonths: "months",
    markInactive: "Mark as inactive",
    reactivateStudent: "Reactivate student",
    detailsTitle: "Student Details",
    privateNotesTitle: "Private Student Notes",
    planLimitReached:
      "The free plan allows up to 5 active students at once. Archive or deactivate a student to add a new one, or upgrade to Pro.",
  },
  pt: {
    langToggle: "EN",
    title: "Alunos & Grupos",
    description: "Gerencie perfis de alunos, grupos de conversação, níveis e agendas.",
    addStudent: "Adicionar Aluno",
    searchPlaceholder: "Buscar alunos ou grupos...",
    filterLevel: "Todos os Níveis",
    filterFocus: "Todos os Idiomas",
    filterStatus: "Todos os Status",
    sortLabel: "Ordenar por",
    sortByActive: "Ativos Recentemente",
    sortByAlpha: "Alfabética",
    sortByCreated: "Criados Recentemente",
    studentCardClasses: "Aulas:",
    active: "Ativo",
    paused: "Pausado",
    trial: "Experimental",
    lead: "Contato",
    groupBadge: "grupo",
    studentsCount: "alunos",
    emptyList: "Nenhum aluno ou grupo encontrado com estes filtros.",
    backToGrid: "Voltar para lista",
    tabOverview: "Visão Geral",
    tabLessons: "Aulas",
    tabAttendance: "Presença",
    tabHomework: "Tarefas",
    tabNotes: "Notas",
    tabResources: "Materiais",
    tabFinance: "Financeiro",
    tabMessages: "Mensagens",
    tabTimeline: "Histórico",
    tabProgress: "Progresso",
    tabContracts: "Contratos",
    tabSettings: "Configurações",
    hubTitle: "Painel do Aluno",
    deleteStudent: "Excluir Aluno",
    confirmDelete: "Tem certeza que deseja excluir este aluno?",
    // Modal fields
    modalTitle: "Criar Perfil de Aluno",
    fieldName: "Nome Completo ou Nome do Grupo",
    fieldPhone: "Telefone",
    fieldEmail: "E-mail (Opcional)",
    fieldLevel: "Nível",
    fieldFocus: "Foco / Objetivo",
    fieldModality: "Modalidade",
    noneOption: "Nenhum",
    selectLevel: "Selecione o nível",
    selectFocus: "Selecione o foco",
    selectModality: "Selecione a modalidade",
    fieldType: "Tipo de Aluno",
    fieldStatus: "Status Inicial",
    fieldSchedule: "Horário Semanal",
    fieldGroupSize: "Tamanho do Grupo (se Grupo)",
    fieldPackage: "Plano Financeiro Vinculado",
    btnCreate: "Criar Aluno",
    btnSave: "Salvar Alterações",
    btnCancel: "Cancelar",
    placeholderName: "ex: John Smith ou Grupo B1",
    placeholderPhone: "Ex.: +55 43 99999-9999",
    placeholderSchedule: "ex: Seg • 10:00",
    // Student Hub Finance Tab
    financeCurrentPkg: "Plano Ativo Atual",
    financeNoPkg: "Nenhum plano financeiro vinculado.",
    financeHistory: "Histórico de Faturas",
    financeUpcoming: "Faturas Pendentes / Atrasadas",
    financeOutstanding: "Saldo Devedor total",
    financePriceCycle: "ciclo",
    financePaid: "Pago",
    financePending: "Pendente",
    financeOverdue: "Atrasado",
    lessonsCount: "aulas",
    durationMonths: "meses",
    markInactive: "Marcar como inativo",
    reactivateStudent: "Reativar aluno",
    detailsTitle: "Detalhes do Aluno",
    privateNotesTitle: "Notas Privadas do Aluno",
    planLimitReached:
      "O plano gratuito permite até 5 alunos ativos simultâneos. Arquive ou desative um aluno para adicionar outro, ou faça upgrade para o Pro.",
  },
};

// Default Mock Data
const defaultStudents: Student[] = [
  {
    id: "s1",
    name: "Lucas Meyer",
    whatsapp: "+55 11 98888-7777",
    email: "lucas.meyer@business.com",
    level: "C1",
    focus: "Business English",
    type: "Private",
    status: "Active",
    schedule: "Tue • 7:00 PM",
    packageId: "p1", // Premium Business
    createdAt: "2026-06-01T10:00:00Z",
    lastActive: "2026-07-12T18:00:00Z",
    lessonsRemaining: 4,
    lessonsDelivered: 8,
    scheduleDetails: {
      day: "Tuesday",
      startTime: "19:00",
      duration: 60,
      frequency: "Weekly",
      startDate: "2026-06-01",
      timezone: "America/Sao_Paulo",
      deliveryMode: "In person",
      locationLink: "Room 102 - Downtown Hub",
    },
  },
  {
    id: "s2",
    name: "Sofia Almeida",
    whatsapp: "+55 21 97777-6666",
    email: "sofia.almeida@gmail.com",
    level: "B2",
    focus: "Business English",
    type: "Private",
    status: "Active",
    schedule: "Mon • 9:00 AM",
    packageId: "p1", // Premium Business
    createdAt: "2026-05-15T09:00:00Z",
    lastActive: "2026-07-13T09:00:00Z",
    lessonsRemaining: 3,
    lessonsDelivered: 12,
    scheduleDetails: {
      day: "Monday",
      startTime: "09:00",
      duration: 60,
      frequency: "Weekly",
      startDate: "2026-05-15",
      timezone: "America/Sao_Paulo",
      deliveryMode: "Online",
      locationLink: "https://zoom.us/j/sofiaalmeida",
    },
  },
  {
    id: "s3",
    name: "Yuki Tanaka",
    whatsapp: "+81 90 1234-5678",
    email: "yuki.tanaka@yahoo.co.jp",
    level: "C1",
    focus: "IELTS",
    type: "Private",
    status: "Active",
    schedule: "Thu • 4:30 PM",
    packageId: "p1", // Premium Business
    createdAt: "2026-06-10T14:00:00Z",
    lastActive: "2026-07-12T16:30:00Z",
    lessonsRemaining: 2,
    lessonsDelivered: 5,
    scheduleDetails: {
      day: "Thursday",
      startTime: "16:30",
      duration: 60,
      frequency: "Weekly",
      startDate: "2026-06-10",
      timezone: "America/Sao_Paulo",
      deliveryMode: "Online",
      locationLink: "https://zoom.us/j/yukitanaka",
    },
  },
  {
    id: "s4",
    name: "Emily Jones",
    whatsapp: "+44 7911 123456",
    email: "emily.jones@outlook.com",
    level: "A2",
    focus: "General English",
    type: "Private",
    status: "Trial",
    schedule: "Wed • 3:00 PM",
    packageId: "p2", // General VIP
    createdAt: "2026-07-10T11:00:00Z",
    lastActive: "2026-07-11T12:00:00Z",
    lessonsRemaining: 1,
    lessonsDelivered: 1,
    scheduleDetails: {
      day: "Wednesday",
      startTime: "15:00",
      duration: 60,
      frequency: "Weekly",
      startDate: "2026-07-10",
      timezone: "America/Sao_Paulo",
      deliveryMode: "Online",
      locationLink: "https://zoom.us/j/emilyjones",
    },
  },
  {
    id: "s5",
    name: "Tuesday A2 Group",
    whatsapp: "+55 11 90000-0000",
    level: "A2",
    focus: "General English",
    type: "Group",
    status: "Active",
    schedule: "Tuesday • 6:30 PM",
    packageId: "p3", // Conversation Group
    createdAt: "2026-04-10T18:00:00Z",
    lastActive: "2026-07-13T19:30:00Z",
    lessonsRemaining: 4,
    lessonsDelivered: 20,
    scheduleDetails: {
      day: "Tuesday",
      startTime: "18:30",
      duration: 60,
      frequency: "Weekly",
      startDate: "2026-04-10",
      timezone: "America/Sao_Paulo",
      deliveryMode: "Online",
      locationLink: "https://zoom.us/j/tuesdaya2",
    },
  },
  {
    id: "s6",
    name: "Business English Advanced",
    whatsapp: "+55 11 91111-1111",
    level: "C2",
    focus: "Business English",
    type: "Group",
    status: "Paused",
    schedule: "Thursday • 8:00 PM",
    packageId: "p1", // Premium Business
    createdAt: "2026-03-01T20:00:00Z",
    lastActive: "2026-06-25T21:00:00Z",
    lessonsRemaining: 4,
    lessonsDelivered: 15,
    scheduleDetails: {
      day: "Thursday",
      startTime: "20:00",
      duration: 60,
      frequency: "Weekly",
      startDate: "2026-03-01",
      timezone: "America/Sao_Paulo",
      deliveryMode: "Online",
      locationLink: "https://zoom.us/j/beadvanced",
    },
  },
];

// Helper styles for status badges
const getStatusStyles = (status: StudentStatus) => {
  switch (status) {
    case "Active":
      return "bg-success/15 text-success border-success/20";
    case "Paused":
      return "bg-warning/15 text-warning-foreground border-warning/20";
    case "Trial":
      return "bg-accent-soft text-accent border-accent/20";
    case "Lead":
      return "bg-muted text-muted-foreground border-border";
  }
};

const getTxStatusStyles = (status: string) => {
  switch (status) {
    case "Paid":
      return "bg-success/15 text-success border-success/20";
    case "Pending":
      return "bg-warning/15 text-warning-foreground border-warning/20";
    case "Overdue":
      return "bg-destructive/15 text-destructive border-destructive/20";
    default:
      return "";
  }
};

function StudentsPage() {
  const {
    studentId: requestedStudentId,
    classId: requestedClassId,
    eventId: requestedEventId,
    tab: requestedTab,
  } = Route.useSearch();
  const navigate = useNavigate();
  const { lang, t: tr, formatStatus } = useLanguage();
  const studentSave = useSaveFeedback();
  const { user } = useAuth();
  // Wellbeing reminder for new/changed recurring slots at unusual hours (one per group).
  const unusualHourReminder = useUnusualHourReminder(user?.id);
  const {
    languages: teacherLanguages,
    hasConfiguredLanguages,
    loading: languagesLoading,
    formatLanguageLabel,
  } = useTeacherLanguages();
  const { catalogOptions } = useCatalogOptions();
  const { plan } = usePlan();
  const [students, setStudents] = useState<Student[]>([]);
  // The open student, class and hub tab live in the URL (?studentId, ?classId, ?tab), so a refresh,
  // a direct link or back/forward reopens the same view. Initial state comes from the URL (no flash
  // of the list); the effects below keep URL and state in step in both directions.
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(() => requestedStudentId ?? null);

  // Loaded packages and ledger from localStorage
  const [packages, setPackages] = useState<Package[]>([]);
  const [ledger, setLedger] = useState<Transaction[]>([]);

  // Search and Filter states
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedLevel, setSelectedLevel] = useState<string>("ALL");
  const [selectedFocus, setSelectedFocus] = useState<string>("ALL");
  const [selectedStatus, setSelectedStatus] = useState<string>("ALL");
  const [sortBy, setSortBy] = useState<string>("active");

  // Modal States
  const [isModalOpen, setIsModalOpen] = useState(false);
  // Student whose newly saved contract may have past/current-month charges to confirm as paid.
  const pendingPriorPaymentsRef = useRef<string | null>(null);
  const [priorPaymentsStudentId, setPriorPaymentsStudentId] = useState<string | null>(null);
  const openPriorPaymentsIfNeeded = () => {
    if (pendingPriorPaymentsRef.current) {
      setPriorPaymentsStudentId(pendingPriorPaymentsRef.current);
      pendingPriorPaymentsRef.current = null;
    }
  };
  const [editingStudentIdForModal, setEditingStudentIdForModal] = useState<string | null>(null);
  const [showNoPackagesPrompt, setShowNoPackagesPrompt] = useState(false);
  const pendingNewStudentOpenRef = useRef<(() => void) | null>(null);
  const [showZeroStudentsWelcome, setShowZeroStudentsWelcome] = useState(false);
  // Inactive Student Modal State
  const [isInactivateModalOpen, setIsInactivateModalOpen] = useState(false);
  const [studentToInactivate, setStudentToInactivate] = useState<Student | null>(null);

  // Classes & Groups States
  const [activeViewTab, setActiveViewTab] = useState<"all_students" | "individual_students" | "classes" | "inactive">("all_students");
  const [activeMemberStudentIds, setActiveMemberStudentIds] = useState<Set<string>>(new Set());
  const [selectedClassId, setSelectedClassId] = useState<string | null>(() => (requestedStudentId ? null : requestedClassId ?? null));
  const [previousClassId, setPreviousClassId] = useState<string | null>(null);
  const [isAddSelectionOpen, setIsAddSelectionOpen] = useState(false);
  const [isClassModalOpen, setIsClassModalOpen] = useState(false);
  const [classModalType, setClassModalType] = useState<"pair" | "group">("group");
  const [editingClass, setEditingClass] = useState<ClassWithDetails | null>(null);
  const [isAttendanceModalOpen, setIsAttendanceModalOpen] = useState(false);
  const [attendanceClass, setAttendanceClass] = useState<ClassWithDetails | null>(null);
  const [classesList, setClassesList] = useState<ClassWithDetails[]>([]);
  const [classToRemove, setClassToRemove] = useState<ClassWithDetails | null>(null);

  const handleArchivedStudentAction = (studentId: string, action: StudentNextStep, classId?: string) => {
    const student = students.find((s) => s.id === studentId);
    if (!student) return;
    if (action === "enroll") {
      const target = classesList.find((c) => c.id === classId && c.status === "active");
      if (!target) return;
      // Existing enrollment editor; preselect this student but require the teacher to save.
      setEditingClass({ ...target, members: target.members.some((m) => m.student_id === studentId && m.status === "active" && !m.left_at)
        ? target.members : [...target.members, {
          id: `pending-${studentId}`, class_id: target.id, teacher_id: target.teacher_id,
          student_id: studentId, student_name: student.name, status: "active", joined_at: "",
        }] });
      setClassModalType(target.type);
      setIsClassModalOpen(true);
    } else if (action === "inactivate") {
      setStudentToInactivate(student);
      setIsInactivateModalOpen(true);
    } else {
      setSelectedClassId(null);
      setSelectedStudentId(studentId);
      setHubTab("Finance");
      setIsStudentRenewalModalOpen(true);
    }
  };
  const [isSaving, setIsSaving] = useState(false);

  const [formName, setFormName] = useState("");
  const [formWhatsApp, setFormWhatsApp] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formLevel, setFormLevel] = useState<string>("");
  const [formFocus, setFormFocus] = useState<string>("");
  const [formLanguage, setFormLanguage] = useState<string>("");
  const [formModality, setFormModality] = useState<string>("");
  const [formType, setFormType] = useState<StudentType>("Private");
  const [formStatus, setFormStatus] = useState<StudentStatus>("Active");
  const [formSchedule, setFormSchedule] = useState("");
  const [formGroupSize, setFormGroupSize] = useState<number>(3);
  const [formPackageId, setFormPackageId] = useState<string>("");
  const [formNotes, setFormNotes] = useState("");
  const [formColorKey, setFormColorKey] = useState<string>("default");
  const [formContractStartDate, setFormContractStartDate] = useState("");
  const [formContractEndDate, setFormContractEndDate] = useState("");
  const [formContractFile, setFormContractFile] = useState<File | null>(null);

  // Enrollment Agreement Form States
  const [formInstallmentCount, setFormInstallmentCount] = useState<number>(6);
  const [formDueDay, setFormDueDay] = useState<number | null>(null);
  const [formFirstDueDate, setFormFirstDueDate] = useState<string>("");
  const [formPaymentMethod, setFormPaymentMethod] = useState<string>("Pix");

  // Edit Student Form State
  const [editColorKey, setEditColorKey] = useState<string>("default");
  // Identification color autosave (Configurações): instant UI, background save of students.color_key only.
  const [colorSaveStatus, setColorSaveStatus] = useState<ColorSaveStatus>("idle");
  const [colorSaveFailed, setColorSaveFailed] = useState<string | null>(null);
  const colorSaverRef = useRef<ReturnType<typeof createLatestWinsSaver<string>> | null>(null);
  // A color-only change of the students list must not reload the settings form (it would discard
  // name/phone/e-mail being typed); the form still reloads when another student is selected or saved.
  const colorOnlyUpdateRef = useRef(false);
  const formLoadedForRef = useRef<string | null>(null);

  // Schedule Fields States
  const [formClassFrequency, setFormClassFrequency] = useState<number>(1);
  const [formSchedulesList, setFormSchedulesList] = useState<ScheduleInput[]>([
    { weekday: "Monday", startTime: "09:00", duration: 60, deliveryMode: "Online", locationLink: "" }
  ]);
  const [editClassFrequency, setEditClassFrequency] = useState<number>(1);
  const [editSchedulesList, setEditSchedulesList] = useState<ScheduleInput[]>([
    { weekday: "Monday", startTime: "09:00", duration: 60, deliveryMode: "Online", locationLink: "" }
  ]);

  const handleFormFrequencyChange = (freq: number) => {
    setFormClassFrequency(freq);
    setFormSchedulesList((prev) => {
      const newList = [...prev];
      if (newList.length < freq) {
        for (let i = newList.length; i < freq; i++) {
          newList.push({
            weekday: "Monday",
            startTime: "09:00",
            duration: 60,
            deliveryMode: "Online",
            locationLink: "",
          });
        }
      } else if (newList.length > freq) {
        newList.splice(freq);
      }
      return newList;
    });
  };

  const handleEditFrequencyChange = (freq: number) => {
    setEditClassFrequency(freq);
    setEditSchedulesList((prev) => {
      const newList = [...prev];
      if (newList.length < freq) {
        for (let i = newList.length; i < freq; i++) {
          newList.push({
            weekday: "Monday",
            startTime: "09:00",
            duration: 60,
            deliveryMode: "Online",
            locationLink: "",
          });
        }
      } else if (newList.length > freq) {
        newList.splice(freq);
      }
      return newList;
    });
  };

  const [formClassDay, setFormClassDay] = useState("Monday");
  const [formStartTime, setFormStartTime] = useState("09:00");
  const [formDuration, setFormDuration] = useState(60);
  const [formFrequency, setFormFrequency] = useState<"Weekly" | "Bi-weekly" | "Monthly">("Weekly");
  const initialStartDateRef = useRef<string | null>(null);
  // "Início das aulas": no automatic value; the teacher states the real start (may predate the registration).
  const [formStartDate, setFormStartDate] = useState("");
  const [formEndDate, setFormEndDate] = useState("");
  const [formTimezone, setFormTimezone] = useState("America/Sao_Paulo");
  const [formDeliveryMode, setFormDeliveryMode] = useState<"Online" | "In person">("Online");
  const [formLocationLink, setFormLocationLink] = useState("");
  const [formLinkedGroupId, setFormLinkedGroupId] = useState("");

  // Edit Student Form State (for Settings tab in Student Hub)
  const [editName, setEditName] = useState("");
  const [editWhatsApp, setEditWhatsApp] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editLevel, setEditLevel] = useState<string>("");
  const [editFocus, setEditFocus] = useState<string>("");
  const [editType, setEditType] = useState<StudentType>("Private");
  const [editStatus, setEditStatus] = useState<StudentStatus>("Active");
  const [editPackageId, setEditPackageId] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editClassDay, setEditClassDay] = useState("Monday");
  const [editStartTime, setEditStartTime] = useState("09:00");
  const [editDuration, setEditDuration] = useState(60);
  const [editFrequency, setEditFrequency] = useState<"Weekly" | "Bi-weekly" | "Monthly">("Weekly");
  const [editStartDate, setEditStartDate] = useState("");
  const [editEndDate, setEditEndDate] = useState("");
  const [editTimezone, setEditTimezone] = useState("America/Sao_Paulo");
  const [editDeliveryMode, setEditDeliveryMode] = useState<"Online" | "In person">("Online");
  const [editLocationLink, setEditLocationLink] = useState("");
  const [editLinkedGroupId, setEditLinkedGroupId] = useState("");

  // Hub Active Tab State & Financial Engine States
  const [hubTab, setHubTab] = useState<string>(() => (requestedStudentId && requestedTab ? requestedTab : "Overview"));

  // URL → state: deep links (Today, Urgente, Calendar), back/forward and the menu link back to the
  // list. Runs only when the URL changes; on mount it matches the initial state (no-op).
  useEffect(() => {
    setSelectedStudentId(requestedStudentId ?? null);
    setSelectedClassId(requestedStudentId ? null : requestedClassId ?? null);
    setHubTab(requestedStudentId && requestedTab ? requestedTab : "Overview");
  }, [requestedStudentId, requestedClassId, requestedTab]);

  // State → URL: opening a student/class or switching the hub tab updates the address in place
  // (replace), so refreshing keeps the current view. Runs only when the selection changes, never
  // when the URL changes, so it cannot undo a navigation started elsewhere.
  useEffect(() => {
    const current = { studentId: requestedStudentId, classId: requestedClassId, tab: requestedTab };
    const next: { studentId?: string; classId?: string; tab?: string; eventId?: string } = selectedStudentId
      ? { studentId: selectedStudentId, ...(hubTab !== "Overview" ? { tab: hubTab } : {}) }
      : selectedClassId
        ? { classId: selectedClassId, ...(requestedEventId && requestedClassId === selectedClassId ? { eventId: requestedEventId } : {}) }
        : {};
    if (next.studentId === current.studentId && next.classId === current.classId && next.tab === current.tab) return;
    void navigate({ to: "/students", search: next, replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally state-driven only
  }, [selectedStudentId, selectedClassId, hubTab]);
  const [currentStudentLessons, setCurrentStudentLessons] = useState<StudentLesson[]>([]);
  const [financialSummary, setFinancialSummary] = useState<StudentFinancialSummary | null>(null);
  const [studentRenewalAlert, setStudentRenewalAlert] = useState<PackageRenewalAlert | null>(null);
  const [studentAgreements, setStudentAgreements] = useState<PackageAgreementRecord[]>([]);
  const [studentPaymentHistory, setStudentPaymentHistory] = useState<PaymentHistoryItem[]>([]);
  const [studentTimeline, setStudentTimeline] = useState<FinancialTimelineEvent[]>([]);
  const [isStudentRenewalModalOpen, setIsStudentRenewalModalOpen] = useState<boolean>(false);

  // Load the selected student's lesson plan (read-only). It depends only on the student id and the
  // teacher — never on the students list having loaded, so a refresh/direct link with ?studentId
  // still reads the plan. "Create a plan" is offered only after a successful read confirms there is
  // no active plan; while loading or after a failure the table shows loading / error + retry.
  const [lessonPlanLoad, setLessonPlanLoad] = useState<"loading" | "error" | "success">("loading");
  const [lessonPlanReload, setLessonPlanReload] = useState(0);
  const teacherUserId = user?.id;
  useEffect(() => {
    if (!selectedStudentId || !teacherUserId) return;
    let cancelled = false; // a newer student/attempt replaces this read
    setLessonPlanLoad("loading");
    setCurrentStudentLessons([]);
    fetchStudentLessonsOrThrow(selectedStudentId, teacherUserId)
      .then((lessons) => {
        if (cancelled) return;
        setCurrentStudentLessons(lessons);
        setLessonPlanLoad("success");
      })
      .catch((error) => {
        if (cancelled) return;
        console.error("[Students] Lesson plan read failed:", error);
        setLessonPlanLoad("error");
      });
    return () => {
      cancelled = true;
    };
  }, [selectedStudentId, teacherUserId, lessonPlanReload]);

  // Load comprehensive financial summary, alerts, package history, payment history & timeline
  const loadStudentFinancialData = async () => {
    if (!selectedStudentId || !user) return;
    try {
      const [summary, alerts, pkgs, pays, time] = await Promise.all([
        getStudentFinancialSummary(user.id, selectedStudentId),
        checkPackageExpirationAlerts(user.id, selectedStudentId),
        getStudentPackageHistory(user.id, selectedStudentId),
        getStudentPaymentHistory(user.id, selectedStudentId),
        getStudentFinancialTimeline(user.id, selectedStudentId),
      ]);
      setFinancialSummary(summary);
      setStudentRenewalAlert(alerts.length > 0 ? alerts[0] : null);
      setStudentAgreements(pkgs);
      setStudentPaymentHistory(pays);
      setStudentTimeline(time);
    } catch (err) {
      console.error("[StudentsPage] Error loading student financial data:", err);
    }
  };

  useEffect(() => {
    loadStudentFinancialData();
  }, [selectedStudentId, user, hubTab]);

  // Load selected student data into edit form states
  useEffect(() => {
    if (colorOnlyUpdateRef.current) {
      colorOnlyUpdateRef.current = false;
      if (formLoadedForRef.current === selectedStudentId) return;
    }
    formLoadedForRef.current = selectedStudentId;
    const selectedStudent = students.find((s) => s.id === selectedStudentId);
    if (selectedStudent) {
      setEditName(selectedStudent.name);
      setEditWhatsApp(selectedStudent.whatsapp);
      setEditEmail(selectedStudent.email || "");
      setEditLevel(selectedStudent.level);
      setEditFocus(selectedStudent.focus);
      setEditType(selectedStudent.type);
      setEditStatus(selectedStudent.status);
      setEditPackageId(selectedStudent.packageId || "");
      setEditNotes(selectedStudent.notes || "");
      setEditColorKey(selectedStudent.color_key || "default");
      setEditLinkedGroupId(selectedStudent.linkedGroupId || "");

      // Populate Multiple Schedules for Edit Form
      if (selectedStudent.schedules && selectedStudent.schedules.length > 0) {
        setEditClassFrequency(selectedStudent.schedules.length);
        setEditSchedulesList(selectedStudent.schedules.map(s => ({
          id: s.id,
          weekday: s.weekday,
          startTime: s.startTime,
          duration: s.duration,
          deliveryMode: s.deliveryMode,
          locationLink: s.locationLink || "",
          colorKey: s.colorKey ?? null,
        })));
      } else if (selectedStudent.scheduleDetails) {
        setEditClassFrequency(1);
        setEditSchedulesList([{
          weekday: selectedStudent.scheduleDetails.day,
          startTime: selectedStudent.scheduleDetails.startTime,
          duration: selectedStudent.scheduleDetails.duration,
          deliveryMode: selectedStudent.scheduleDetails.deliveryMode,
          locationLink: selectedStudent.scheduleDetails.locationLink || "",
        }]);
      } else {
        setEditClassFrequency(1);
        setEditSchedulesList([
          { weekday: "Monday", startTime: "09:00", duration: 60, deliveryMode: "Online", locationLink: "" }
        ]);
      }

      if (selectedStudent.scheduleDetails) {
        setEditClassDay(selectedStudent.scheduleDetails.day);
        setEditStartTime(selectedStudent.scheduleDetails.startTime);
        setEditDuration(selectedStudent.scheduleDetails.duration);
        setEditFrequency(selectedStudent.scheduleDetails.frequency);
        setEditStartDate(selectedStudent.courseStartDate || "");
        setEditEndDate(selectedStudent.courseEndDate || "");
        setEditTimezone(selectedStudent.scheduleDetails.timezone);
        setEditDeliveryMode(selectedStudent.scheduleDetails.deliveryMode);
        setEditLocationLink(selectedStudent.scheduleDetails.locationLink || "");
      } else {
        setEditClassFrequency(1);
        setEditSchedulesList([
          { weekday: "Monday", startTime: "09:00", duration: 60, deliveryMode: "Online", locationLink: "" }
        ]);
        setEditClassDay("Monday");
        setEditStartTime("09:00");
        setEditDuration(60);
        setEditFrequency("Weekly");
        setEditStartDate(selectedStudent.courseStartDate || "");
        setEditEndDate(selectedStudent.courseEndDate || "");
        setEditTimezone("America/Sao_Paulo");
        setEditDeliveryMode("Online");
        setEditLocationLink("");
      }
    }
  }, [selectedStudentId, students]);

  // Helper to save student and their multiple schedules atomically
  const saveStudentAndSchedules = async (
    studentId: string | null,
    studentData: any,
    schedules: ScheduleInput[],
    isEdit: boolean,
    // Settings tab (name, phone, e-mail, color): never touches the package or its billing
    // agreement, so the stored package_id, due day and invoices are kept exactly as they are.
    options: { preserveFinancial?: boolean } = {},
  ) => {
    pendingPriorPaymentsRef.current = null;
    let savedStudentData: any;
    if (isEdit && studentId) {
      const { data, error } = await supabase
        .from("students")
        .update({
          teacher_id: studentData.teacher_id,
          full_name: studentData.full_name,
          phone: studentData.phone,
          email: studentData.email,
          level: studentData.level,
          language_studied: studentData.language_studied,
          focus: studentData.focus,
          modality: studentData.modality,
          type: studentData.type,
          status: studentData.status,
          schedule: studentData.schedule,
          ...(options.preserveFinancial ? {} : { package_id: studentData.package_id }),
          notes: studentData.notes,
          color_key: studentData.color_key || "default",
          ...("start_date" in studentData ? { course_start_date: studentData.start_date || null } : {}),
          ...("end_date" in studentData ? { course_end_date: studentData.end_date || null } : {}),
        })
        .eq("id", studentId)
        .select()
        .single();
      if (error) {
        console.error("[Student Save Failure]", {
          step: "students_update",
          code: error?.code,
          message: error?.message,
          details: error?.details,
          hint: error?.hint,
        });
        throw error;
      }
      savedStudentData = data;
    } else {
      const { data, error } = await supabase
        .from("students")
        .insert({
          teacher_id: studentData.teacher_id,
          full_name: studentData.full_name,
          phone: studentData.phone,
          email: studentData.email,
          level: studentData.level,
          language_studied: studentData.language_studied,
          focus: studentData.focus,
          modality: studentData.modality,
          type: studentData.type,
          status: studentData.status,
          schedule: studentData.schedule,
          package_id: studentData.package_id,
          notes: studentData.notes,
          color_key: studentData.color_key || "default",
          ...("start_date" in studentData ? { course_start_date: studentData.start_date || null } : {}),
          ...("end_date" in studentData ? { course_end_date: studentData.end_date || null } : {}),
        })
        .select()
        .single();
      if (error) {
        console.error("[Student Save Failure]", {
          step: "students_insert",
          code: error?.code,
          message: error?.message,
          details: error?.details,
          hint: error?.hint,
        });
        throw error;
      }
      savedStudentData = data;
    }

    const savedStudentId = savedStudentData.id;

    let savedSchedules: StudentScheduleRow[] = [];
    try {
      // UPDATE by id / INSERT new / DELETE removed — never delete+recreate all rows.
      const result = await persistStudentSchedules(savedStudentId, schedules);
      savedSchedules = result.rows;
    } catch (scheduleError: any) {
      console.error("[Student Save Failure]", {
        step: "student_schedules_error",
        code: scheduleError?.code,
        message: scheduleError?.message,
        details: scheduleError?.details,
        hint: scheduleError?.hint,
      });
      // Atomic compensation for new creations: delete student record if schedules failed
      if (!isEdit) {
        await supabase.from("students").delete().eq("id", savedStudentId);
      }
      throw scheduleError;
    }

    // Handle Package Assignment in student_packages with Per-Enrollment Agreement Snapshots
    const selectedPackageId = studentData.package_id && studentData.package_id !== "none_value" ? studentData.package_id : null;

    try {
      if (options.preserveFinancial) {
        // Nothing financial to save: the agreement fields belong to the full edit modal.
      } else if (selectedPackageId) {
        const selectedPkg = packages.find((p) => p.id === selectedPackageId);
        if (!selectedPkg) throw new Error("Selected package not found");
        if (!formDueDay || !formFirstDueDate) throw new Error("Due date is required");
        const existingAgreement = isEdit && studentId
          ? students.find((student) => student.id === studentId)?.activeAgreement
          : undefined;
        const financialTermsUnchanged = Boolean(
          existingAgreement
          && existingAgreement.packageId === selectedPackageId
          && existingAgreement.dueDay === formDueDay
          && existingAgreement.firstDueDate === formFirstDueDate
          && existingAgreement.paymentMethod === formPaymentMethod
          && (existingAgreement.installmentCount || 1) === (formInstallmentCount || 1),
        );
        const terms = buildBillingAgreement(selectedPkg, {
          firstDueDate: formFirstDueDate,
          installmentCount: formInstallmentCount,
          billingDurationType: selectedPkg.billingDurationType,
          contractMonths: selectedPkg.contractMonths,
        });

        const samePackageScheduleChange = Boolean(
          !financialTermsUnchanged
          && existingAgreement?.id
          && existingAgreement.packageId === selectedPackageId
          && (existingAgreement.installmentCount || 1) === (formInstallmentCount || 1),
        );
        if (samePackageScheduleChange && existingAgreement?.id) {
          // Same contract, corrected base date: UPDATE contract + existing invoices (no new student_package).
          const startDateChanged = Boolean(
            initialStartDateRef.current !== null
            && studentData.start_date
            && studentData.start_date !== initialStartDateRef.current,
          );
          await updateStudentAgreementSchedule({
            teacherId: studentData.teacher_id,
            studentPackageId: existingAgreement.id,
            dueDay: formDueDay,
            firstDueDate: formFirstDueDate,
            paymentMethod: formPaymentMethod,
            startedAt: startDateChanged ? studentData.start_date : null,
          });
        }
        const ok = financialTermsUnchanged || samePackageScheduleChange || await saveStudentEnrollmentAgreement({
          teacherId: studentData.teacher_id,
          studentId: savedStudentId,
          packageId: selectedPackageId,
          totalAmountCents: terms.totalAmountCents,
          installmentCount: terms.installmentCount,
          installmentAmountCents: terms.installmentAmountCents,
          dueDay: formDueDay,
          firstDueDate: formFirstDueDate,
          paymentMethod: formPaymentMethod,
          billingModel: terms.billingModel,
          billingDurationType: terms.billingDurationType,
          contractMonths: terms.contractMonths,
          monthlyAmountCents: terms.monthlyAmountCents,
          expectedTotalCents: terms.expectedTotalCents || null,
          lastDueDate: terms.lastDueDate,
        });

        if (!ok) {
          const agreementErr = new Error("Failed to save student enrollment agreement snapshot");
          throw agreementErr;
        }
        if (!financialTermsUnchanged && !samePackageScheduleChange) pendingPriorPaymentsRef.current = savedStudentId;
      } else if (isEdit) {
        // Deactivate active package assignment if package set to none
        await supabase
          .from("student_packages")
          .update({
            status: "inactive",
            ended_at: new Date().toISOString().split("T")[0],
          })
          .eq("student_id", savedStudentId)
          .eq("teacher_id", studentData.teacher_id)
          .eq("status", "active");
      }
    } catch (packageError: any) {
      console.error("[Student Save Failure]", {
        step: "package_agreement_error",
        code: packageError?.code,
        message: packageError?.message,
        details: packageError?.details,
        hint: packageError?.hint,
      });
      if (!isEdit) {
        await supabase.from("students").delete().eq("id", savedStudentId);
      }
      throw packageError;
    }

    // Sync recurring 8-week occurrences into Supabase calendar_events table
    console.log("[Students] Executing syncStudentSchedulesToSupabaseEvents after schedule save:", {
      teacherId: studentData.teacher_id,
      savedStudentId,
      savedSchedules,
    });

    try {
      const syncResult = await syncStudentSchedulesToSupabaseEvents(
        savedStudentId,
        studentData.teacher_id,
        studentData.full_name,
        studentData.level as CEFRLevel,
        studentData.focus as CourseFocus,
        studentData.type as StudentType,
        savedSchedules,
        8
      );
      console.log("[Students] Calendar sync result:", syncResult);
    } catch (syncErr) {
      console.warn("[Students] Failed to sync recurring events to calendar_events:", syncErr);
    }

    return {
      ...savedStudentData,
      savedScheduleInputs: savedSchedules.map(rowToFormInput) as ScheduleInput[],
    };
  };

  const handleSaveStudentSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudentId || !editName.trim() || !user) return;

    if (!editWhatsApp.trim()) {
      toast.error(i18nT("classes.toastPhoneRequired", lang));
      return;
    }

    const invalidEditUrl = findInvalidMeetingUrl(editSchedulesList);
    if (invalidEditUrl >= 0) {
      toast.error(i18nT("classes.invalidMeetingUrl", lang).replace("{n}", String(invalidEditUrl + 1)));
      return;
    }

    // No due-day check here: this tab does not edit the package or its billing agreement (the
    // former check read the new-student modal's empty fields and blocked any isolated change).
    if (!editLinkedGroupId) {
      const original = students.find((s) => s.id === selectedStudentId)?.schedules || [];
      if (!(await unusualHourReminder.confirmMany(changedRecurringStartTimes(original, editSchedulesList)))) return;
    }

    const scheduleString = editLinkedGroupId 
      ? "Linked Group" 
      : editSchedulesList.map(s => `${s.weekday.substring(0, 3)} • ${s.startTime}`).join(", ");

    // Pedagogical fields are not edited here: preserve the stored values exactly.
    const settingsStudent = students.find((s) => s.id === selectedStudentId);
    const studentData = {
      teacher_id: user.id,
      full_name: editName,
      phone: editWhatsApp || null,
      email: editEmail.trim() || null,
      level: settingsStudent?.level || null,
      language_studied: settingsStudent?.languageStudied || null,
      focus: settingsStudent?.focus || null,
      modality: settingsStudent?.modality ?? null,
      type: editType || "Private",
      status: editStatus || "Active",
      schedule: scheduleString,
      notes: editNotes || null,
      color_key: editColorKey,
    };

    // Store custom fields to pass to the schedules insert query
    const studentDataWithDates = {
      ...studentData,
      timezone: editTimezone,
      frequency: editFrequency,
      start_date: editStartDate,
      end_date: editEndDate || null,
    };

    studentSave.start();
    try {
      const data = await saveStudentAndSchedules(
        selectedStudentId,
        studentDataWithDates,
        editSchedulesList,
        true,
        { preserveFinancial: true },
      );

      // Local calendar events sync
      try {
        const allEvents = getCalendarEvents();
        let updatedEvents = deleteStudentEvents(selectedStudentId, allEvents);
        if (editSchedulesList.length > 0) {
          editSchedulesList.forEach((sch) => {
            const scheduleDetailsObj: ScheduleDetails = {
              day: sch.weekday,
              startTime: sch.startTime,
              duration: sch.duration,
              frequency: editFrequency,
              startDate: editStartDate || new Date().toISOString().split("T")[0],
              endDate: editEndDate || undefined,
              timezone: editTimezone,
              deliveryMode: sch.deliveryMode,
              locationLink: sch.locationLink || undefined,
            };
            updatedEvents = syncStudentScheduleWithEvents(
              selectedStudentId,
              editName,
              editLevel as CEFRLevel,
              editFocus as any,
              editType,
              scheduleDetailsObj,
              updatedEvents
            );
          });
        }
        saveCalendarEvents(updatedEvents);
      } catch (calErr) {
        console.error("Local calendar sync error:", calErr);
      }

      openPriorPaymentsIfNeeded();

      // Update state
      setStudents((prev) =>
        prev.map((s) =>
          s.id === selectedStudentId
            ? {
                ...s,
                name: data.full_name,
                whatsapp: data.phone || "",
                email: data.email || "",
                level: data.level || "",
                focus: data.focus || "",
                languageStudied: data.language_studied || "",
                modality: data.modality ?? null,
                type: editType,
                status: editStatus,
                schedule: scheduleString,
                notes: data.notes || "",
                color_key: data.color_key || editColorKey,
                lastActive: data.updated_at,
                packageId: data.package_id || undefined,
                courseStartDate: coursePeriodFromStudent(data).startDate,
                courseEndDate: coursePeriodFromStudent(data).endDate,
                schedules: data.savedScheduleInputs,
                scheduleDetails: editSchedulesList.length > 0 ? {
                  day: editSchedulesList[0].weekday,
                  startTime: editSchedulesList[0].startTime,
                  duration: editSchedulesList[0].duration,
                  frequency: editFrequency,
                  startDate: editStartDate,
                  endDate: editEndDate || undefined,
                  timezone: editTimezone,
                  deliveryMode: editSchedulesList[0].deliveryMode,
                  locationLink: editSchedulesList[0].locationLink || undefined,
                } : undefined,
              }
            : s,
        ),
      );
      studentSave.succeed();
    } catch (error: any) {
      console.error("[Students] Error saving inline student settings:", error);
      studentSave.fail(i18nT("classes.toastSaveError", lang));
    }
  };

  const handleReactivateStudent = async (studentIdToReactivate: string) => {
    if (!user || !studentIdToReactivate) return;

    try {
      const { error } = await supabase
        .from("students")
        .update({ status: "Active" })
        .eq("id", studentIdToReactivate)
        .eq("teacher_id", user.id);

      if (error) throw error;

      setStudents((prev) =>
        prev.map((s) =>
          s.id === studentIdToReactivate
            ? { ...s, status: "Active" as StudentStatus }
            : s
        )
      );

      toast.success(i18nT("classes.toastReactivateSuccess", lang));
    } catch (err: any) {
      console.error("[Students] Error reactivating student:", err);
      toast.error(i18nT("classes.toastReactivateError", lang));
    }
  };

  // ---- Cached, teacher-scoped data loading (stale-while-revalidate) ----
  const queryClient = useQueryClient();
  const teacherId = user?.id;

  // Identification color: applies a color to one student in the local list (and the open form)
  // without reloading anything; used for the optimistic change and for the rollback.
  const applyStudentColor = (studentId: string, color: string) => {
    colorOnlyUpdateRef.current = true;
    setStudents((prev) => prev.map((s) => (s.id === studentId ? { ...s, color_key: color } : s)));
    if (studentId === selectedStudentIdRef.current) setEditColorKey(color);
  };
  const selectedStudentIdRef = useRef<string | null>(null);
  selectedStudentIdRef.current = selectedStudentId;

  // One latest-wins saver per open student: rapid clicks → one request; the last choice stays saved;
  // a failure restores the last color confirmed by the server.
  useEffect(() => {
    if (!selectedStudentId || !teacherId) return;
    const studentId = selectedStudentId;
    const initial = students.find((s) => s.id === studentId)?.color_key || "default";
    const saver = createLatestWinsSaver<string>({
      initial,
      save: (color) => updateStudentColor({ teacherId, studentId, colorKey: color as BrandColorKey }),
      onStatus: (status) => { if (selectedStudentIdRef.current === studentId) setColorSaveStatus(status); },
      onConfirmed: (color) => {
        if (selectedStudentIdRef.current === studentId) setColorSaveFailed(null);
        // Cached student lists (this page's rows and other views) get the saved color in place — no
        // refetch of the whole list and no reload of the settings form being edited.
        colorOnlyUpdateRef.current = true;
        queryClient.setQueriesData({ queryKey: ["students", teacherId] }, (data: unknown) =>
          Array.isArray(data)
            ? data.map((row) => (row && typeof row === "object" && (row as { id?: string }).id === studentId ? { ...row, color_key: color } : row))
            : data);
      },
      onFailed: (lastConfirmed, failed, error) => {
        console.error("[Students] Color autosave failed:", error);
        applyStudentColor(studentId, lastConfirmed);
        if (selectedStudentIdRef.current === studentId) setColorSaveFailed(failed);
      },
    });
    colorSaverRef.current = saver;
    setColorSaveStatus("idle");
    setColorSaveFailed(null);
    return () => { saver.dispose(); if (colorSaverRef.current === saver) colorSaverRef.current = null; };
    // The saver is created per student; the list itself changing (e.g. optimistic color) must not recreate it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStudentId, teacherId]);

  const chooseStudentColor = (color: string) => {
    if (!selectedStudentId || !colorSaverRef.current) return;
    setColorSaveFailed(null);
    applyStudentColor(selectedStudentId, color);
    colorSaverRef.current.request(color);
  };

  // Raw rows live under a child key so ["students", teacherId] always holds the normalized
  // StudentQueryItem[] from useStudentsQuery; prefix invalidation of ["students", teacherId] still refreshes this.
  const studentsQuery = useQuery({
    queryKey: ["students", teacherId, "raw-rows"],
    enabled: Boolean(teacherId),
    queryFn: async () => {
      // Attempt 1: full relations. Fallbacks only run when the relation is missing.
      let response = await supabase
        .from("students")
        .select("*, student_schedules(*), student_packages(*, packages(*))")
        .eq("teacher_id", teacherId!)
        .order("full_name", { ascending: true });

      if (response.error) {
        console.warn("[Students] Full relation query failed, falling back:", response.error.message);
        response = await supabase
          .from("students")
          .select("*, student_schedules(*)")
          .eq("teacher_id", teacherId!)
          .order("full_name", { ascending: true });
      }

      if (response.error) {
        console.warn("[Students] Secondary relation query failed, falling back:", response.error.message);
        response = await supabase
          .from("students")
          .select("*")
          .eq("teacher_id", teacherId!)
          .order("full_name", { ascending: true });
      }

      if (response.error) throw response.error;
      return response.data || [];
    },
  });

  const packagesQuery = useQuery({
    queryKey: ["packages", teacherId],
    enabled: Boolean(teacherId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("packages")
        .select("*")
        .eq("teacher_id", teacherId!)
        .order("name", { ascending: true });
      if (error) {
        console.warn("[Students] Could not fetch packages:", error.message);
        return [];
      }
      return data || [];
    },
  });

  const classesQuery = useQuery({
    queryKey: ["teacher-classes", teacherId],
    enabled: Boolean(teacherId),
    queryFn: () => fetchTeacherClasses(teacherId!),
  });

  const classMembersQuery = useQuery({
    queryKey: ["class-member-ids", teacherId],
    enabled: Boolean(teacherId),
    queryFn: () => fetchActiveClassMemberStudentIds(teacherId!),
  });

  /** Revalidate every teacher-scoped list after a write. */
  const refreshStudentData = () => {
    if (!teacherId) return;
    queryClient.invalidateQueries({ queryKey: ["students", teacherId] });
    queryClient.invalidateQueries({ queryKey: ["packages", teacherId] });
    queryClient.invalidateQueries({ queryKey: ["teacher-classes", teacherId] });
    queryClient.invalidateQueries({ queryKey: ["class-member-ids", teacherId] });
    // Contract saves create receivables; the ledger must not keep showing a cached empty list.
    queryClient.invalidateQueries({ queryKey: ["finance-invoices", teacherId] });
    queryClient.invalidateQueries({ queryKey: ["finance-expenses", teacherId] });
    queryClient.invalidateQueries({ queryKey: ["dashboard-metrics", teacherId] });
    queryClient.invalidateQueries({ queryKey: ["growth-data", teacherId] });
  };

  // Map raw rows -> UI model (re-runs on language change without refetching)
  useEffect(() => {
    const data = studentsQuery.data;
    if (!data) return;

    const dayTranslation: Record<string, string> = {
      Monday: tr("auditUi.mon"),
      Tuesday: tr("auditUi.tue"),
      Wednesday: tr("auditUi.wed"),
      Thursday: tr("auditUi.thu"),
      Friday: tr("auditUi.fri"),
      Saturday: tr("auditUi.sat"),
      Sunday: tr("auditUi.sun"),
    };

    const mappedStudents: Student[] = data.map((d: any) => {
      const schedulesList = d.student_schedules || [];

      const scheduleSummary = schedulesList.length > 0
        ? schedulesList.map((s: any) => `${dayTranslation[s.weekday] || s.weekday?.substring(0, 3) || ""}${s.start_time ? ` • ${(s.start_time || "").slice(0, 5)}` : ""}`).join(", ")
        : (d.schedule || "Custom");

      let scheduleDetailsObj: ScheduleDetails | undefined = undefined;
      if (schedulesList.length > 0) {
        const firstS = schedulesList[0];
        scheduleDetailsObj = {
          day: firstS.weekday,
          startTime: (firstS.start_time || "09:00").slice(0, 5),
          duration: rowDurationMinutes(firstS) ?? 60,
          frequency: "Weekly",
          startDate: coursePeriodFromStudent(d).startDate,
          endDate: coursePeriodFromStudent(d).endDate || undefined,
          timezone: "America/Sao_Paulo",
          deliveryMode: firstS.delivery_mode === "In person" ? "In person" : "Online",
          locationLink: firstS.meeting_url || undefined,
        };
      }

      const activePkgAssignment = (d.student_packages || []).find((sp: any) => sp.status === "active");
      const activePackageId = activePkgAssignment?.package_id || d.package_id || undefined;

      return {
        id: d.id,
        name: d.full_name,
        whatsapp: d.phone || "",
        email: d.email || "",
        level: d.level || "",
        focus: d.focus || "",
        languageStudied: d.language_studied || "",
        modality: d.modality ?? null,
        type: (d.type as StudentType) || "Private",
        status: (d.status as StudentStatus) || "Active",
        schedule: scheduleSummary,
        createdAt: d.created_at,
        lastActive: d.updated_at,
        notes: d.notes || "",
        color_key: d.color_key || "default",
        groupSize: d.group_size || undefined,
        packageId: activePackageId,
        courseStartDate: coursePeriodFromStudent(d).startDate,
        courseEndDate: coursePeriodFromStudent(d).endDate,
        activeAgreement: activePkgAssignment ? {
          id: activePkgAssignment.id,
          packageId: activePkgAssignment.package_id,
          dueDay: activePkgAssignment.due_day ?? null,
          firstDueDate: activePkgAssignment.first_due_date || "",
          paymentMethod: activePkgAssignment.payment_method || "Pix",
          installmentCount: activePkgAssignment.installment_count ?? null,
        } : undefined,
        schedules: sortScheduleRows(schedulesList).map((s: any) => rowToFormInput(s)),
        scheduleDetails: scheduleDetailsObj,
      };
    });

    setStudents(mappedStudents);

    if (mappedStudents.length === 0) {
      const dismissed = localStorage.getItem("bloom.students_welcome_dismissed");
      if (!dismissed) setShowZeroStudentsWelcome(true);
    }
  }, [studentsQuery.data, lang]);

  useEffect(() => {
    const data = packagesQuery.data;
    if (!data) return;
    setPackages(
      data.map((d: any) => ({
        id: d.id,
        name: d.name,
        price: Number(d.price) || 0,
        frequency: d.frequency || "Monthly",
        duration: Number(d.lesson_duration_minutes ?? d.duration) || 0,
        lessons: Number(d.lessons) || 4,
        method: d.method || "Pix",
        defaultInstallmentCount: d.billing_model === "installment_total" && d.default_installment_count
          ? Number(d.default_installment_count)
          : undefined,
        billingModel: d.billing_model,
        billingDurationType: d.billing_duration_type,
        contractMonths: d.contract_duration_months ?? (d.billing_model == null ? d.contract_months : null),
      })),
    );
  }, [packagesQuery.data]);

  useEffect(() => {
    if (classesQuery.data) setClassesList(classesQuery.data);
  }, [classesQuery.data]);

  // A student/class from the URL that does not exist (deleted, other account) is dropped only after
  // its list has loaded, which returns to the list legitimately; never while data is still loading.
  useEffect(() => {
    if (!selectedStudentId || !studentsQuery.isSuccess) return;
    if (!(studentsQuery.data as { id: string }[]).some((row) => row.id === selectedStudentId)) setSelectedStudentId(null);
  }, [selectedStudentId, studentsQuery.isSuccess, studentsQuery.data]);
  useEffect(() => {
    if (!selectedClassId || selectedStudentId || !classesQuery.isSuccess) return;
    if (!(classesQuery.data ?? []).some((item) => item.id === selectedClassId)) setSelectedClassId(null);
  }, [selectedClassId, selectedStudentId, classesQuery.isSuccess, classesQuery.data]);

  useEffect(() => {
    if (classMembersQuery.data) setActiveMemberStudentIds(classMembersQuery.data);
  }, [classMembersQuery.data]);

  // Local ledger (no network)
  useEffect(() => {
    const savedLedger = localStorage.getItem("bloom.ledger.transactions");
    if (savedLedger) {
      try {
        setLedger(JSON.parse(savedLedger));
      } catch (e) {
        console.error(e);
      }
    }
  }, [user?.id]);

  // Writes happen inside modals; revalidate once when they close.
  useEffect(() => {
    if (!isModalOpen) refreshStudentData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isModalOpen]);

  useEffect(() => {
    if (!isClassModalOpen) refreshStudentData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isClassModalOpen]);

  // Open modal for creating student
  // Gate: before opening a NEW student form, suggest creating packages first
  // when the teacher has none (uses the already-loaded packages query/state).
  const requestNewStudent = (open: () => void) => {
    if (packagesQuery.data && packages.length === 0) {
      pendingNewStudentOpenRef.current = open;
      setShowNoPackagesPrompt(true);
      return;
    }
    open();
  };

  const handleOpenModal = () => {
    setEditingStudentIdForModal(null);
    setFormName("");
    setFormWhatsApp("");
    setFormEmail("");
    setFormLevel("");
    setFormFocus("");
    setFormModality("");
    setFormLanguage(teacherLanguages.length === 1 ? teacherLanguages[0] : "");
    setFormType("Private");
    setFormStatus("Active");
    setFormSchedule("");
    setFormGroupSize(3);
    setFormPackageId("");
    setFormNotes("");
    setFormColorKey("default");
    setFormContractStartDate("");
    setFormContractEndDate("");
    setFormContractFile(null);
    setFormDueDay(null);
    setFormFirstDueDate("");
    initialStartDateRef.current = null;

    // Reset Schedule fields
    setFormClassFrequency(1);
    setFormSchedulesList([
      { weekday: "Monday", startTime: "09:00", duration: 60, deliveryMode: "Online", locationLink: "" }
    ]);
    setFormClassDay("Monday");
    setFormStartTime("09:00");
    setFormDuration(60);
    setFormFrequency("Weekly");
    setFormStartDate("");
    setFormEndDate("");
    setFormTimezone("America/Sao_Paulo");
    setFormDeliveryMode("Online");
    setFormLocationLink("");
    setFormLinkedGroupId("");

    setIsModalOpen(true);
  };

  // Open modal for editing student
  const handleOpenEditModal = (student: Student) => {
    setEditingStudentIdForModal(student.id);
    setFormName(student.name);
    setFormWhatsApp(student.whatsapp);
    setFormEmail(student.email || "");
    setFormLevel(student.level || "");
    setFormFocus(student.focus || "");
    setFormLanguage(student.languageStudied || "");
    setFormModality(student.modality || "");
    setFormType(student.type || "Private");
    setFormStatus(student.status || "Active");
    setFormGroupSize(student.groupSize || 3);
    setFormPackageId(student.packageId || "");
    setFormNotes(student.notes || "");
    setFormColorKey(student.color_key || "default");
    setFormContractStartDate("");
    setFormContractEndDate("");
    setFormContractFile(null);
    setFormDueDay(student.activeAgreement?.dueDay ?? null);
    setFormFirstDueDate(student.activeAgreement?.firstDueDate || "");
    initialStartDateRef.current = student.courseStartDate || "";
    setFormPaymentMethod(student.activeAgreement?.paymentMethod || "Pix");
    setFormInstallmentCount(student.activeAgreement?.installmentCount || 1);

    // Populate Multiple Schedules
    if (student.schedules && student.schedules.length > 0) {
      setFormClassFrequency(student.schedules.length);
      setFormSchedulesList(student.schedules.map(s => ({
        id: s.id,
        weekday: s.weekday,
        startTime: s.startTime,
        duration: s.duration,
        deliveryMode: s.deliveryMode,
        locationLink: s.locationLink || "",
        colorKey: s.colorKey ?? null,
      })));
    } else if (student.scheduleDetails) {
      setFormClassFrequency(1);
      setFormSchedulesList([{
        weekday: student.scheduleDetails.day,
        startTime: student.scheduleDetails.startTime,
        duration: student.scheduleDetails.duration,
        deliveryMode: student.scheduleDetails.deliveryMode,
        locationLink: student.scheduleDetails.locationLink || "",
      }]);
    } else {
      setFormClassFrequency(1);
      setFormSchedulesList([
        { weekday: "Monday", startTime: "09:00", duration: 60, deliveryMode: "Online", locationLink: "" }
      ]);
    }

    if (student.scheduleDetails) {
      setFormClassDay(student.scheduleDetails.day);
      setFormStartTime(student.scheduleDetails.startTime);
      setFormDuration(student.scheduleDetails.duration);
      setFormFrequency(student.scheduleDetails.frequency);
      setFormStartDate(student.courseStartDate || "");
      setFormEndDate(student.courseEndDate || "");
      setFormTimezone(student.scheduleDetails.timezone);
      setFormDeliveryMode(student.scheduleDetails.deliveryMode);
      setFormLocationLink(student.scheduleDetails.locationLink || "");
      setFormLinkedGroupId(student.linkedGroupId || "");
    } else {
      setFormClassDay("Monday");
      setFormStartTime("09:00");
      setFormDuration(60);
      setFormFrequency("Weekly");
      setFormStartDate(student.courseStartDate || "");
      setFormEndDate(student.courseEndDate || "");
      setFormTimezone("America/Sao_Paulo");
      setFormDeliveryMode("Online");
      setFormLocationLink("");
      setFormLinkedGroupId("");
    }

    setIsModalOpen(true);
  };

  // Check if form contains unsaved changes
  const checkIsFormDirty = () => {
    if (editingStudentIdForModal) {
      const student = students.find((s) => s.id === editingStudentIdForModal);
      if (!student) return false;

      const schedulesChanged = JSON.stringify(formSchedulesList.map(s => ({
        weekday: s.weekday,
        startTime: s.startTime,
        duration: s.duration,
        deliveryMode: s.deliveryMode,
        locationLink: s.locationLink,
        colorKey: s.colorKey ?? null
      }))) !== JSON.stringify((student.schedules || []).map(s => ({
        weekday: s.weekday,
        startTime: s.startTime,
        duration: s.duration,
        deliveryMode: s.deliveryMode,
        locationLink: s.locationLink,
        colorKey: s.colorKey ?? null
      })));

      return (
        formName !== (student.name || "") ||
        formWhatsApp !== (student.whatsapp || "") ||
        formEmail !== (student.email || "") ||
        formLevel !== (student.level || "") ||
        formFocus !== (student.focus || "") ||
        formLanguage !== (student.languageStudied || "") ||
        formModality !== (student.modality || "") ||
        formType !== (student.type || "Private") ||
        formStatus !== (student.status || "Active") ||
        formGroupSize !== (student.groupSize || 3) ||
        formPackageId !== (student.packageId || "") ||
        formNotes !== (student.notes || "") ||
        schedulesChanged ||
        formLinkedGroupId !== (student.linkedGroupId || "")
      );
    } else {
      return (
        formName !== "" ||
        formWhatsApp !== "" ||
        formEmail !== "" ||
        formLevel !== "" ||
        formFocus !== "" ||
        formModality !== "" ||
        formLanguage !== (teacherLanguages.length === 1 ? teacherLanguages[0] : "") ||
        formType !== "Private" ||
        formStatus !== "Active" ||
        formNotes !== "" ||
        formSchedulesList.length > 1 ||
        formSchedulesList[0]?.weekday !== "Monday" ||
        formSchedulesList[0]?.startTime !== "09:00" ||
        formSchedulesList[0]?.duration !== 60 ||
        formSchedulesList[0]?.deliveryMode !== "Online" ||
        formSchedulesList[0]?.locationLink !== "" ||
        formContractStartDate !== "" ||
        formContractEndDate !== "" ||
        formContractFile !== null
      );
    }
  };

  // Handle dialog open change with dirty checks
  const handleOpenChange = (open: boolean) => {
    if (!open) {
      const isDirty = checkIsFormDirty();
      if (isDirty) {
        const confirmClose = window.confirm(
          tr("auditUi.youHaveUnsavedChangesAreYouSure")
        );
        if (!confirmClose) return;
      }
    }
    if (!open) {
      setEditingStudentIdForModal(null);
    }
    setIsModalOpen(open);
  };

  const handleCancelAttempt = () => {
    handleOpenChange(false);
  };

  // Submit new student or update existing student and sync to Supabase
  const handleCreateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim() || !user) return;

    if (!formWhatsApp.trim()) {
      toast.error(i18nT("classes.toastPhoneRequired", lang));
      return;
    }

    if (!studentStartDate(formStartDate)) {
      toast.error(tr("studentStart.required"));
      return;
    }

    if (!editingStudentIdForModal) {
      if (!formContractStartDate) {
        toast.error(tr("contracts.requiredStart"));
        return;
      }
      if (!formContractEndDate) {
        toast.error(tr("contracts.requiredEnd"));
        return;
      }
      if (formContractEndDate <= formContractStartDate) {
        toast.error(tr("contracts.invalidDates"));
        return;
      }
    }

    const invalidFormUrl = findInvalidMeetingUrl(formSchedulesList);
    if (invalidFormUrl >= 0) {
      toast.error(i18nT("classes.invalidMeetingUrl", lang).replace("{n}", String(invalidFormUrl + 1)));
      return;
    }

    const isPackageSelected = formPackageId && formPackageId !== "" && formPackageId !== "none_value";
    if (isPackageSelected && (!formDueDay || !formFirstDueDate)) {
      toast.error(
        tr("auditUi.pleaseSelectADueDay")
      );
      return;
    }

    if (!formLinkedGroupId) {
      const original = editingStudentIdForModal ? students.find((s) => s.id === editingStudentIdForModal)?.schedules || [] : [];
      if (!(await unusualHourReminder.confirmMany(changedRecurringStartTimes(original, formSchedulesList)))) return;
    }

    // Free-plan pre-flight: the database trigger remains the authority; this
    // only avoids a needless round-trip when the limit is visibly reached.
    if (
      !editingStudentIdForModal &&
      !canAddActiveStudent(
        plan,
        countActiveStudents(students.map((s) => s.status)),
        formStatus || "Active",
      )
    ) {
      toast.error(translations[lang].planLimitReached);
      return;
    }

    setIsSaving(true);

    const scheduleString = formLinkedGroupId 
      ? "Linked Group" 
      : formSchedulesList.map(s => `${s.weekday.substring(0, 3)} • ${s.startTime}`).join(", ");

    const studentData = {
      teacher_id: user.id,
      full_name: formName,
      phone: formWhatsApp || null,
      email: formEmail.trim() || null,
      level: formLevel || null,
      language_studied: formLanguage || null,
      focus: formFocus || null,
      modality: formModality || null,
      type: formType || "Private",
      status: formStatus || "Active",
      schedule: scheduleString,
      group_size: formType === "Group" ? formGroupSize : null,
      package_id: formPackageId === "none_value" || formPackageId === "" ? null : formPackageId,
      notes: formNotes || null,
      color_key: formColorKey,
    };

    // Store custom fields to pass to the schedules insert query
    const studentDataWithDates = {
      ...studentData,
      timezone: formTimezone,
      frequency: formFrequency,
      start_date: formStartDate,
      end_date: formEndDate || null,
    };

    try {
      const data = await saveStudentAndSchedules(
        editingStudentIdForModal,
        studentDataWithDates,
        formSchedulesList,
        !!editingStudentIdForModal
      );

      const targetStudentId = data.id;
      let contractSaveFailed = false;
      let contractUploadFailed = false;

      if (!editingStudentIdForModal) {
        try {
          const currentContract = await createCurrentStudentContract({
            student_id: targetStudentId,
            start_date: formContractStartDate,
            end_date: formContractEndDate,
          });
          if (formContractFile) {
            try {
              await uploadContractDocument({
                contractId: currentContract.id,
                file: formContractFile,
                fileName: formContractFile.name,
                documentType: "signed",
              });
            } catch (uploadError) {
              contractUploadFailed = true;
              console.error("[Students] Initial contract document upload failed:", uploadError);
            }
          }
        } catch (contractError) {
          contractSaveFailed = true;
          console.error("[Students] Initial contract creation failed after student save:", contractError);
        }
      }

      // Local calendar events sync
      try {
        const allEvents = getCalendarEvents();
        let updatedEvents = deleteStudentEvents(targetStudentId, allEvents);
        if (formSchedulesList.length > 0) {
          formSchedulesList.forEach((sch) => {
            const scheduleDetailsObj: ScheduleDetails = {
              day: sch.weekday,
              startTime: sch.startTime,
              duration: sch.duration,
              frequency: formFrequency,
              startDate: formStartDate || new Date().toISOString().split("T")[0],
              endDate: formEndDate || undefined,
              timezone: formTimezone,
              deliveryMode: sch.deliveryMode,
              locationLink: sch.locationLink || undefined,
            };
            updatedEvents = syncStudentScheduleWithEvents(
              targetStudentId,
              formName,
              formLevel as CEFRLevel,
              formFocus as any,
              formType,
              scheduleDetailsObj,
              updatedEvents
            );
          });
        }
        saveCalendarEvents(updatedEvents);
      } catch (calErr) {
        console.error("Local calendar sync error:", calErr);
      }

      const mappedStudent: Student = {
        id: data.id,
        name: data.full_name,
        whatsapp: data.phone || "",
        email: data.email || "",
        level: data.level || "",
        focus: data.focus || "",
        languageStudied: data.language_studied || "",
        modality: data.modality ?? null,
        type: formType,
        status: formStatus,
        schedule: scheduleString,
        createdAt: data.created_at,
        lastActive: data.updated_at,
        notes: data.notes || "",
        color_key: data.color_key || formColorKey,
        schedules: data.savedScheduleInputs,
        scheduleDetails: formSchedulesList.length > 0 ? {
          day: formSchedulesList[0].weekday,
          startTime: formSchedulesList[0].startTime,
          duration: formSchedulesList[0].duration,
          frequency: formFrequency,
          startDate: formStartDate,
          endDate: formEndDate || undefined,
          timezone: formTimezone,
          deliveryMode: formSchedulesList[0].deliveryMode,
          locationLink: formSchedulesList[0].locationLink || undefined,
        } : undefined,
        linkedGroupId: formLinkedGroupId || undefined,
        groupSize: formType === "Group" ? formGroupSize : undefined,
        packageId: formPackageId || undefined,
        courseStartDate: coursePeriodFromStudent(data).startDate,
        courseEndDate: coursePeriodFromStudent(data).endDate,
      };

      if (editingStudentIdForModal) {
        setStudents((prev) =>
          prev.map((s) => (s.id === editingStudentIdForModal ? mappedStudent : s)),
        );

        // Update inline settings fields too if selected student is edited
        if (selectedStudentId === editingStudentIdForModal) {
          setEditName(data.full_name);
          setEditWhatsApp(data.phone || "");
          setEditEmail(data.email || "");
          setEditLevel(data.level || "");
          setEditFocus(data.focus || "");
          setEditNotes(data.notes || "");
          setEditClassFrequency(formSchedulesList.length);
          setEditSchedulesList(formSchedulesList);
        }
      } else {
        setStudents((prev) => [...prev, mappedStudent]);
      }

      setIsModalOpen(false);
      if (contractSaveFailed) toast.error(tr("contracts.studentSavedContractError"));
      if (contractUploadFailed) toast.error(tr("contracts.studentSavedUploadError"));
      void queryClient.invalidateQueries({ queryKey: ["students", user?.id] });
      openPriorPaymentsIfNeeded();
    } catch (error: any) {
      console.error("[Students] Error saving student via modal:", error);
      if (isFreePlanLimitError(error)) {
        toast.error(translations[lang].planLimitReached);
      } else {
        toast.error(reportUserError(error, i18nT("classes.toastSaveError", lang)));
      }
    } finally {
      setIsSaving(false);
    }
  };

  // Delete Student & Events Sync
  const handleDeleteStudent = async (id: string) => {
    if (!id) return;

    const confirmMessage =
      tr("auditUi.areYouSureYouWantToDelete2");

    if (!window.confirm(confirmMessage)) return;

    try {
      const { error } = await supabase.from("students").delete().eq("id", id);

      if (error) throw error;

      toast.success(i18nT("classes.toastDeleteSuccess", lang));

      setStudents((prev) => prev.filter((s) => s.id !== id));
      setSelectedStudentId(null);
    } catch (error: any) {
      console.error("[Students] Error deleting student:", error);
      toast.error(i18nT("classes.toastDeleteError", lang));
    }
  };

  // Filtering Logic: Partition Active vs Inactive
  const activeStudents = students.filter((s) => s.status?.toLowerCase() !== "inactive");
  const inactiveStudents = students.filter((s) => s.status?.toLowerCase() === "inactive");
  const individualActiveStudents = activeStudents.filter((s) => !activeMemberStudentIds.has(s.id));

  let targetStudentPool: Student[] = activeStudents;
  if (activeViewTab === "individual_students") {
    targetStudentPool = individualActiveStudents;
  } else if (activeViewTab === "inactive") {
    targetStudentPool = inactiveStudents;
  }

  const filteredStudents = targetStudentPool
    .filter((s) => {
      const matchSearch =
        (s.name || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
        (s.focus || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
        (s.languageStudied || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
        (s.email && s.email.toLowerCase().includes(searchQuery.toLowerCase()));
      const matchLevel = selectedLevel === "ALL" || s.level === selectedLevel;
      const matchFocus = selectedFocus === "ALL" || s.languageStudied === selectedFocus;
      const matchStatus = selectedStatus === "ALL" || s.status === selectedStatus;
      return matchSearch && matchLevel && matchFocus && matchStatus;
    })
    .sort((a, b) => {
      if (sortBy === "alpha") {
        return (a.name || "").localeCompare(b.name || "");
      }
      if (sortBy === "created") {
        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      }
      return new Date(b.lastActive || 0).getTime() - new Date(a.lastActive || 0).getTime();
    });

  const filteredClasses = classesList.filter((cls) => {
    const matchSearch =
      cls.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      cls.language.toLowerCase().includes(searchQuery.toLowerCase()) ||
      cls.level.toLowerCase().includes(searchQuery.toLowerCase());
    const matchLevel = selectedLevel === "ALL" || cls.level === selectedLevel;
    const matchStatus = selectedStatus === "ALL" || cls.status === selectedStatus;
    return matchSearch && matchLevel && matchStatus;
  });

  const t = translations[lang];

  // Display-only label resolution: historical/archived values keep their stored ID.
  const catalogLabel = (category: CatalogCategory, value: string | null | undefined): string => {
    if (!value) return "";
    if (!catalogOptions) return value;
    return resolveCatalogLabel(catalogOptions, category, value) ?? value;
  };

  // Level filter: active catalog levels plus any historical level still in use.
  const levelFilterOptions = (() => {
    const seen = new Set<string>();
    const options: { id: string; label: string }[] = [];
    if (catalogOptions) {
      for (const option of getActiveCatalogOptions(catalogOptions, "levels")) {
        seen.add(option.id);
        options.push({ id: option.id, label: option.label });
      }
    }
    for (const s of students) {
      if (s.level && !seen.has(s.level)) {
        seen.add(s.level);
        options.push({ id: s.level, label: catalogLabel("levels", s.level) });
      }
    }
    return options;
  })();

  useEffect(() => {
    if (typeof window !== "undefined") {
      console.log("[BLOOM DIAGNOSTIC - StudentsPage]", {
        lang,
        fieldPhone: t?.fieldPhone,
        placeholderPhone: t?.placeholderPhone,
      });
    }
  }, [lang, t]);
  const selectedStudent = students.find((s) => s.id === selectedStudentId);
  const selectedClass = classesList.find((c) => c.id === selectedClassId);

  // Student specific Finance variables
  const studentPkg = selectedStudent
    ? packages.find((p) => p.id === selectedStudent.packageId)
    : null;
  const studentTxs = selectedStudent
    ? ledger.filter((tx) => tx.studentId === selectedStudent.id)
    : [];
  const outstandingBalance = studentTxs
    .filter((tx) => tx.status === "Pending" || tx.status === "Overdue")
    .reduce((sum, curr) => sum + curr.amount, 0);

  return (
    <div className="space-y-6">
      {/* VIEW SELECTOR: Student Hub vs Class Details vs Directory Grid */}
      {selectedStudentId && selectedStudent ? (
        /* 1. INDIVIDUAL STUDENT HUB PANEL VIEW */
        <div className="space-y-6">
          {/* HUB HEADER */}
          <div data-testid="student-hub-header" className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <button
                onClick={() => {
                  setSelectedStudentId(null);
                  if (previousClassId) {
                    setSelectedClassId(previousClassId);
                    setPreviousClassId(null);
                  }
                }}
                className="grid h-9 w-9 place-items-center rounded-xl border border-border bg-card text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                title={t.backToGrid}
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-2xl font-bold text-foreground">
                    {selectedStudent.name}
                  </h2>
                  <Badge
                    variant="outline"
                    className={`text-[10px] uppercase font-semibold py-0.5 px-2 tracking-wide ${getStatusStyles(
                      selectedStudent.status,
                    )}`}
                  >
                    {selectedStudent.status?.toLowerCase() === "inactive" ? "Inativo" : (
                      <>
                        {selectedStudent.status === "Active" && t.active}
                        {selectedStudent.status === "Paused" && t.paused}
                        {selectedStudent.status === "Trial" && t.trial}
                        {selectedStudent.status === "Lead" && t.lead}
                      </>
                    )}
                  </Badge>
                  {selectedStudent.type === "Group" && (
                    <Badge className="bg-lilac text-lilac-foreground text-[10px] uppercase font-bold px-2 py-0">
                      {t.groupBadge}
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground font-medium">
                  {[
                    selectedStudent.languageStudied
                      ? formatLanguageLabel(selectedStudent.languageStudied, lang)
                      : "",
                    selectedStudent.level
                      ? `${t.fieldLevel} ${catalogLabel("levels", selectedStudent.level)}`
                      : "",
                    catalogLabel("focuses", selectedStudent.focus),
                    catalogLabel("modalities", selectedStudent.modality),
                  ]
                    .filter(Boolean)
                    .join(" • ") || "\u00A0"}
                </p>
              </div>
            </div>

            {/* One "Configurações" button; its menu reuses the existing edit, (in)activation and delete flows. */}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="student-actions-trigger"
                  aria-label={`${t.tabSettings} — ${tr("students.studentActionsLabel")}`}
                  className="self-start rounded-xl text-xs h-9 cursor-pointer gap-1.5 hover:bg-muted hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground sm:self-auto"
                >
                  <Settings className="h-3.5 w-3.5" />
                  {t.tabSettings}
                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52" data-testid="student-actions-menu">
                <DropdownMenuItem className="cursor-pointer gap-2 text-xs" onSelect={() => handleOpenEditModal(selectedStudent)}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  {tr("students.editStudentAction")}
                </DropdownMenuItem>
                {selectedStudent.status?.toLowerCase() === "inactive" ? (
                  <DropdownMenuItem className="cursor-pointer gap-2 text-xs" onSelect={() => handleReactivateStudent(selectedStudent.id)}>
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    {tr("students.markActiveAction")}
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    className="cursor-pointer gap-2 text-xs"
                    onSelect={() => {
                      setStudentToInactivate(selectedStudent);
                      setIsInactivateModalOpen(true);
                    }}
                  >
                    <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                    {t.markInactive}
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="cursor-pointer gap-2 text-xs text-destructive focus:bg-destructive/10 focus:text-destructive"
                  onSelect={() => void handleDeleteStudent(selectedStudent.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {tr("students.deleteStudentAction")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* HUB TABS */}
          <div className="flex gap-2 border-b border-border pb-1 overflow-x-auto">
            {["Overview", "Lessons", "Progress", "Finance", "Contracts", "Settings"].map((tab) => (
              <button
                key={tab}
                onClick={() => setHubTab(tab)}
                className={`px-4 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all cursor-pointer whitespace-nowrap ${
                  hubTab === tab
                    ? "bg-[#163020] text-[#F4EBE1] shadow-sm"
                    : "text-muted-foreground hover:bg-secondary/40"
                }`}
              >
                {tab === "Overview" && t.tabOverview}
                {tab === "Lessons" && t.tabLessons}
                {tab === "Progress" && tr("progress.tab")}
                {tab === "Finance" && t.tabFinance}
                {tab === "Contracts" && tr("contracts.tab")}
                {tab === "Settings" && t.tabSettings}
              </button>
            ))}
          </div>

          {/* HUB TAB CONTENTS */}
          {hubTab === "Overview" && (
            <div className="grid gap-6 md:grid-cols-3">
              {/* Student Details Card */}
              <div className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-sm)]">
                <h3 className="font-display text-sm font-bold text-foreground flex items-center gap-2">
                  <User className="h-4 w-4 text-primary" />
                  {t.detailsTitle}
                </h3>
                <div className="space-y-3 text-xs">
                  <div>
                    <span className="text-muted-foreground font-medium block">{t.fieldPhone}:</span>
                    <a
                      href={`tel:${selectedStudent.whatsapp.trim()}`}
                      className="text-foreground hover:underline font-medium flex items-center gap-1 mt-0.5"
                    >
                      <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                      {selectedStudent.whatsapp}
                    </a>
                  </div>
                  {selectedStudent.email && (
                    <div>
                      <span className="text-muted-foreground font-medium block">{t.fieldEmail}:</span>
                      <a
                        href={`mailto:${selectedStudent.email}`}
                        className="text-foreground hover:underline font-medium flex items-center gap-1 mt-0.5"
                      >
                        <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                        {selectedStudent.email}
                      </a>
                    </div>
                  )}
                  <div>
                    <span className="text-muted-foreground font-medium block">{t.fieldSchedule}:</span>
                    <span className="font-bold text-foreground flex items-center gap-1 mt-0.5">
                      <Clock className="h-3.5 w-3.5 text-primary" />
                      {selectedStudent.schedule}
                    </span>
                  </div>
                  {studentPkg && (
                    <div>
                      <span className="text-muted-foreground font-medium block">{t.fieldPackage}:</span>
                      <Badge variant="secondary" className="mt-1 font-bold">
                        {studentPkg.name}
                      </Badge>
                    </div>
                  )}
                </div>
              </div>

              {/* Quick Private Notes */}
              <div className="md:col-span-2 space-y-4 rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-sm)]">
                <h3 className="font-display text-sm font-bold text-foreground flex items-center gap-2">
                  <FileText className="h-4 w-4 text-primary" />
                  {t.privateNotesTitle}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {tr("auditUi.theseNotesAreStrictlyPrivateToThis")}
                </p>
                <textarea
                  value={selectedStudent.notes || ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    setStudents((prev) =>
                      prev.map((s) => (s.id === selectedStudent.id ? { ...s, notes: val } : s)),
                    );
                  }}
                  onBlur={async () => {
                    if (selectedStudent) {
                      await supabase
                        .from("students")
                        .update({ notes: selectedStudent.notes || null })
                        .eq("id", selectedStudent.id);
                    }
                  }}
                  rows={4}
                  placeholder={tr("auditUi.writePrivateNotesAboutThisStudent")}
                  className="w-full rounded-xl border border-border bg-background p-3 text-xs focus:outline-none focus:ring-2 focus:ring-primary font-medium"
                />
              </div>
            </div>
          )}

          {hubTab === "Lessons" && (
            <div className="space-y-6">
            <StudentLessonPlanTable
              studentId={selectedStudent.id}
              studentName={selectedStudent.name}
              teacherId={user?.id || ""}
              lessons={currentStudentLessons}
              loadState={lessonPlanLoad}
              onRetryLoad={() => setLessonPlanReload((n) => n + 1)}
              startDateStr={selectedStudent.courseStartDate || ""}
              endDateStr={selectedStudent.courseEndDate || ""}
              onLessonsChange={(updated) => setCurrentStudentLessons(updated)}
            />
            <StudentClassLessonsHistory studentId={selectedStudent.id} isPt={lang === "pt"} />
            </div>
          )}

          {hubTab === "Finance" && (
            <div className="space-y-6">
              {/* Expiration Renewal Alert Banner */}
              {studentRenewalAlert && (
                <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5">
                    <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
                    <div>
                      <h4 className="font-bold text-amber-900 dark:text-amber-200">
                        {studentRenewalAlert.alertMessage}
                      </h4>
                      <p className="text-amber-800/80 dark:text-amber-300/80">
                        Término do contrato previsto para {studentRenewalAlert.endDate.split("-").reverse().join("/")}.
                      </p>
                    </div>
                  </div>

                  <Button
                    size="sm"
                    onClick={() => setIsStudentRenewalModalOpen(true)}
                    className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs gap-1.5 self-start sm:self-auto cursor-pointer shadow-sm"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Renovar pacote
                  </Button>
                </div>
              )}

              {/* PACOTE ATUAL & PACOTES ANTERIORES — one bordered block; packages sit on its background,
                  separated by subtle dividers. The remaining balance (same value and calculation as the
                  former summary card) sits at the top right of the header. */}
              <div data-testid="student-agreements" className="rounded-2xl border border-border bg-card p-6 shadow-[var(--shadow-sm)]">
                <div className="flex items-start justify-between gap-4 border-b border-border/60 pb-4">
                  <h4 className="min-w-0 font-display text-sm font-bold text-foreground flex items-center gap-2">
                    <Tag className="w-4 h-4 shrink-0 text-emerald-600" />
                    {tr("auditUi.packageAgreementsHistory")}
                  </h4>
                  <div data-testid="student-remaining-balance" className="shrink-0 text-right leading-tight">
                    <span className="block text-[11px] font-semibold text-muted-foreground">{tr("auditUi.remainingBalance")}</span>
                    <span className="text-base font-bold tabular-nums text-foreground">
                      {financialSummary?.remainingBalanceFormatted || "R$ 0,00"}
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-border/60">
                  {studentAgreements.map((sp) => (
                    <div key={sp.id} data-agreement-current={sp.isCurrent || undefined} className="space-y-3 py-4 text-xs last:pb-0">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <span className="text-[11px] font-extrabold text-muted-foreground uppercase tracking-wider block">
                            {sp.isCurrent ? tr("auditUi.currentPackage") : tr("auditUi.previousPackage")}
                          </span>
                          <strong className="text-sm font-bold text-foreground">{sp.packageName}</strong>
                          <span className="text-muted-foreground block text-[11px]">
                            {tr("auditUi.term")}: {sp.startedAt ? sp.startedAt.split("-").reverse().join("/") : "—"} – {sp.endedAt ? sp.endedAt.split("-").reverse().join("/") : tr("auditUi.active")}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <Badge
                            variant={sp.isCurrent ? "outline" : "secondary"}
                            className={sp.isCurrent ? "bg-emerald-100 text-emerald-800 border-emerald-300 font-bold" : "font-bold"}
                          >
                            {sp.statusLabel}
                          </Badge>
                          <Badge variant="outline" className="font-bold">
                            {sp.changeTypeLabel}
                          </Badge>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4 text-[11px]">
                        <div>
                          <span className="text-muted-foreground block">{tr("auditUi.agreementTotalValue")}</span>
                          <strong>{sp.totalAmountFormatted}</strong>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">{tr("auditUi.agreementInstallments")}</span>
                          <strong>{sp.installmentCount}x de {sp.installmentAmountFormatted}</strong>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">{tr("auditUi.progress")}</span>
                          <strong className="text-emerald-700 dark:text-emerald-400">{sp.progressLabel}</strong>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">{tr("auditUi.agreementPaymentMethod")}</span>
                          <strong>{formatStatus(sp.paymentMethod)}</strong>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* HISTÓRICO DE PAGAMENTOS PER STUDENT */}
              <div className="rounded-2xl border border-border bg-card p-6 shadow-[var(--shadow-sm)] space-y-4">
                <h4 className="font-display text-sm font-bold text-foreground flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-emerald-600" />
                  {tr("auditUi.paymentHistory")}
                </h4>

                {studentPaymentHistory.length === 0 ? (
                  <p className="text-xs text-muted-foreground font-medium py-4 text-center">
                    {tr("auditUi.noPaymentHistoryRecordedYet")}
                  </p>
                ) : (
                  <div className="divide-y divide-border/60">
                    {studentPaymentHistory.map((pay) => (
                      <div key={pay.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <strong className="text-foreground text-sm">
                              {pay.paymentDate.split("-").reverse().join("/")}
                            </strong>
                            <Badge variant="outline" className="text-[10px] font-bold">
                              {pay.packageName}
                            </Badge>
                            {pay.installmentLabel && (
                              <Badge variant="secondary" className="text-[10px] font-bold">
                                {pay.installmentLabel}
                              </Badge>
                            )}
                          </div>
                          <p className="text-muted-foreground text-[11px]">
                            {tr("auditUi.reference")}: <strong>{pay.invoiceReference}</strong> • {tr("auditUi.agreementPaymentMethod")}: <strong>{formatStatus(pay.paymentMethod)}</strong> • {tr("auditUi.period")}: {pay.billingPeriod}
                          </p>
                        </div>

                        <div className="flex items-center gap-3">
                          <span className="font-extrabold text-sm text-foreground">{pay.amountFormatted}</span>
                          <Badge className="bg-emerald-600 text-white font-bold text-[10px]">{formatStatus(pay.status)}</Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* LINHA DO TEMPO FINANCEIRA */}
              <div className="rounded-2xl border border-border bg-card p-6 shadow-[var(--shadow-sm)] space-y-4">
                <h4 className="font-display text-sm font-bold text-foreground flex items-center gap-2">
                  <Clock className="w-4 h-4 text-emerald-600" />
                  {tr("auditUi.financialTimeline")}
                </h4>

                {studentTimeline.length === 0 ? (
                  <p className="text-xs text-muted-foreground italic text-center py-4">
                    {tr("auditUi.noTimelineEvents")}
                  </p>
                ) : (
                  <div className="relative pl-6 space-y-4 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-border">
                    {studentTimeline.map((evt) => (
                      <div key={evt.id} className="relative group text-xs">
                        <div className="absolute -left-6 top-1 w-3 h-3 rounded-full border-2 border-emerald-600 bg-background group-hover:bg-emerald-600 transition-colors" />
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-bold text-muted-foreground">
                              {evt.date.split("-").reverse().join("/")}
                            </span>
                            <span className="font-bold text-foreground">{evt.title}</span>
                            {evt.badgeText && (
                              <Badge variant={evt.badgeVariant || "outline"} className="text-[9px] font-bold">
                                {evt.badgeText}
                              </Badge>
                            )}
                          </div>
                          <p className="text-muted-foreground text-[11px]">{evt.description}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {hubTab === "Progress" && <StudentProgressSection studentId={selectedStudent.id} studentName={selectedStudent.name} />}

          {hubTab === "Contracts" && <StudentContractsSection studentId={selectedStudent.id} />}

          {hubTab === "Settings" && (
            <div className="rounded-2xl border border-border bg-card p-6 shadow-[var(--shadow-sm)] max-w-2xl space-y-5">
              <h3 className="font-display text-base font-bold text-foreground">{t.tabSettings}</h3>
              <form onSubmit={handleSaveStudentSettings} className="space-y-4">
                <div className="space-y-1">
                  <Label className="text-xs font-bold">{t.fieldName}</Label>
                  <Input value={editName} onChange={(e) => setEditName(e.target.value)} required />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">{t.fieldPhone}</Label>
                    <Input type="tel" value={editWhatsApp} onChange={(e) => setEditWhatsApp(e.target.value)} placeholder={t.placeholderPhone} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">{t.fieldEmail}</Label>
                    <Input value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
                  </div>
                </div>

                {/* Saved automatically on click (only students.color_key); the button below is for name, phone and e-mail. */}
                <div data-testid="student-color-autosave">
                  <ColorSelector
                    value={editColorKey}
                    onChange={chooseStudentColor}
                    label={tr("auditUi.studentBrandColor")}
                  />
                  <div aria-live="polite" className="mt-1.5 min-h-[18px] text-[11px]">
                    {colorSaveStatus === "saving" && (
                      <span data-testid="student-color-saving" className="inline-flex items-center gap-1 text-muted-foreground">
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> {tr("auditUi.studentColorSaving")}
                      </span>
                    )}
                    {colorSaveFailed && colorSaveStatus !== "saving" && (
                      <span data-testid="student-color-error" className="inline-flex flex-wrap items-center gap-1.5 text-destructive">
                        {tr("auditUi.studentColorSaveError")}
                        <button type="button" className="font-semibold underline underline-offset-2 cursor-pointer" onClick={() => chooseStudentColor(colorSaveFailed)}>
                          {tr("auditUi.studentColorRetry")}
                        </button>
                      </span>
                    )}
                  </div>
                </div>

                <SaveErrorMessage message={studentSave.errorMessage} />
                <Button type="submit" disabled={studentSave.isSaving} className="w-full font-bold cursor-pointer gap-2">
                  <SaveButtonLabel status={studentSave.status} label={t.btnSave} />
                </Button>
              </form>
            </div>
          )}
        </div>
      ) : (selectedStudentId && !selectedStudent) || (selectedClassId && !selectedClass) ? (
        /* The record from the URL is still loading: wait here instead of showing the list. */
        <div role="status" aria-busy="true" aria-label={tr("common.loading")} data-testid="students-record-loading" className="space-y-4">
          <Skeleton className="h-10 w-64 rounded-xl" />
          <Skeleton className="h-9 w-full max-w-lg rounded-xl" />
          <Skeleton className="h-48 w-full rounded-2xl" />
        </div>
      ) : selectedClassId && selectedClass ? (
        /* 2. DEDICATED CLASS DETAILS VIEW */
        <ClassDetailsView
          cls={selectedClass}
          requestedEventId={requestedEventId}
          onBack={() => setSelectedClassId(null)}
          onDeleteClass={() => setClassToRemove(selectedClass)}
          onEditClass={() => {
            setEditingClass(selectedClass);
            setClassModalType(selectedClass.type);
            setIsClassModalOpen(true);
          }}
          onSelectStudent={(targetStudentId) => {
            setPreviousClassId(selectedClassId);
            setSelectedStudentId(targetStudentId);
          }}
          onOpenAttendance={(cls) => {
            setAttendanceClass(cls);
            setIsAttendanceModalOpen(true);
          }}
          isPt={lang === "pt"}
        />
      ) : (
        /* 3. DIRECTORY GRID VIEW */
        <>
          <PageHeader
            title={t.title}
            titleAddon={<InfoTooltip label={`${tr("globalUi.aboutPage")} ${t.title}`} text={t.description} className="text-muted-foreground" />}
            actions={
              <button
                onClick={() => setIsAddSelectionOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-[var(--shadow-sm)] hover:bg-primary/95 transition-transform hover:-translate-y-0.5 cursor-pointer"
              >
                <Plus className="h-4 w-4" /> {t.addStudent}
              </button>
            }
          />

          {/* VIEW TAB SELECTOR */}
          <div className="flex items-center gap-2 border-b border-border pb-3 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveViewTab("all_students")}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeViewTab === "all_students"
                  ? "bg-[#163020] text-[#F4EBE1] shadow-sm"
                  : "bg-card text-muted-foreground hover:bg-secondary/40 border border-border/60"
              }`}
            >
              <Users className="h-4 w-4" />
              <span>{tr("auditUi.allStudents")} ({activeStudents.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveViewTab("individual_students")}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeViewTab === "individual_students"
                  ? "bg-[#163020] text-[#F4EBE1] shadow-sm"
                  : "bg-card text-muted-foreground hover:bg-secondary/40 border border-border/60"
              }`}
            >
              <User className="h-4 w-4" />
              <span>
                {tr("auditUi.individualStudents")} ({individualActiveStudents.length})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveViewTab("classes")}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeViewTab === "classes"
                  ? "bg-[#163020] text-[#F4EBE1] shadow-sm"
                  : "bg-card text-muted-foreground hover:bg-secondary/40 border border-border/60"
              }`}
            >
              <Users className="h-4 w-4" />
              <span>{tr("auditUi.classesPairs")} ({classesList.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveViewTab("inactive")}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeViewTab === "inactive"
                  ? "bg-[#163020] text-[#F4EBE1] shadow-sm"
                  : "bg-card text-muted-foreground hover:bg-secondary/40 border border-border/60"
              }`}
            >
              <UserX className="h-4 w-4" />
              <span>Inativos ({inactiveStudents.length})</span>
            </button>
          </div>

          {/* SEARCH & FILTERS BAR */}
          <div className="flex flex-col gap-3 rounded-2xl border border-[#163020] bg-[#163020] p-4 text-[#F4EBE1] shadow-[var(--shadow-sm)] md:flex-row md:items-center">
            {/* Search Input */}
            <div className="relative flex-1">
              <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="pl-10 h-10 rounded-xl bg-white text-stone-900 border-stone-200 placeholder:text-stone-400"
              />
            </div>

            {/* Level Filter */}
            <Select value={selectedLevel} onValueChange={setSelectedLevel}>
              <SelectTrigger className="h-10 rounded-xl md:w-36 bg-white text-stone-900 border-stone-200">
                <SelectValue placeholder={t.filterLevel} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">{t.filterLevel}</SelectItem>
                {levelFilterOptions.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Focus Filter */}
            <Select
              value={selectedFocus}
              onValueChange={(val) => {
                if (val === "CONFIGURE_LANGUAGES") {
                  navigate({ to: "/settings" });
                } else {
                  setSelectedFocus(val);
                }
              }}
            >
              <SelectTrigger className="h-10 rounded-xl md:w-44 bg-white text-stone-900 border-stone-200">
                <SelectValue placeholder={t.filterFocus} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">{t.filterFocus}</SelectItem>
                {hasConfiguredLanguages ? (
                  teacherLanguages.map((langItem) => (
                    <SelectItem key={langItem} value={langItem}>
                      {formatLanguageLabel(langItem, lang)}
                    </SelectItem>
                  ))
                ) : languagesLoading ? null : (
                  <SelectItem value="CONFIGURE_LANGUAGES" className="text-amber-700 font-semibold">
                    {tr("auditUi.configureLanguages")}
                  </SelectItem>
                )}
              </SelectContent>
            </Select>

            {/* Status Filter */}
            <Select value={selectedStatus} onValueChange={setSelectedStatus}>
              <SelectTrigger className="h-10 rounded-xl md:w-40 bg-white text-stone-900 border-stone-200">
                <SelectValue placeholder={t.filterStatus} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">{t.filterStatus}</SelectItem>
                <SelectItem value="Active">{t.active}</SelectItem>
                <SelectItem value="Paused">{t.paused}</SelectItem>
                <SelectItem value="Trial">{t.trial}</SelectItem>
                <SelectItem value="Lead">{t.lead}</SelectItem>
              </SelectContent>
            </Select>

            {/* Sorting */}
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs font-semibold text-[#F4EBE1] whitespace-nowrap">
                {t.sortLabel}:
              </span>
              <Select value={sortBy} onValueChange={setSortBy}>
                <SelectTrigger className="h-10 rounded-xl w-44 bg-white text-stone-900 border-stone-200">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">{t.sortByActive}</SelectItem>
                  <SelectItem value="alpha">{t.sortByAlpha}</SelectItem>
                  <SelectItem value="created">{t.sortByCreated}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* GRID OF CLASSES & GROUPS OR INDIVIDUAL STUDENTS */}
          {activeViewTab === "classes" ? (
            <div className="space-y-4">
              {classesQuery.isPending && !classesQuery.data ? (
                <CardsGridSkeleton label={tr("auditUi.loading")} />
              ) : filteredClasses.length === 0 ? (
                <div className="p-12 text-center bg-card rounded-2xl border border-border/80 space-y-4">
                  <Users className="h-12 w-12 text-muted-foreground mx-auto" />
                  <h3 className="text-lg font-bold font-outfit">
                    {tr("auditUi.noClassesOrPairsFound")}
                  </h3>
                  <p className="text-sm text-muted-foreground max-w-md mx-auto">
                    {tr("auditUi.createGroupClassesOrPairLessonsWhile")}
                  </p>
                  <button
                    onClick={() => {
                      setEditingClass(null);
                      setClassModalType("group");
                      setIsClassModalOpen(true);
                    }}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#163020] text-[#F4EBE1] px-5 text-sm font-bold hover:bg-[#1a3825] cursor-pointer shadow-md"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{tr("auditUi.createFirstClass")}</span>
                  </button>
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredClasses.map((cls) => (
                    <ClassCard
                      key={cls.id}
                      cls={cls}
                      isPt={lang === "pt"}
                      onSelectClass={() => setSelectedClassId(cls.id)}
                      onEdit={() => {
                        setEditingClass(cls);
                        setClassModalType(cls.type);
                        setIsClassModalOpen(true);
                      }}
                      onOpenAttendance={() => {
                        setAttendanceClass(cls);
                        setIsAttendanceModalOpen(true);
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : studentsQuery.isPending && !studentsQuery.data ? (
            <CardsGridSkeleton label={tr("auditUi.loading")} />
          ) : filteredStudents.length === 0 ? (
            <div className="py-16 text-center text-sm text-muted-foreground bg-card rounded-2xl border border-border/80">
              {t.emptyList}
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredStudents.map((student) => {
                const colorMeta = getBrandColorMeta(student.color_key);
                return (
                  <div
                    key={student.id}
                    onClick={() => {
                      setSelectedStudentId(student.id);
                      setHubTab("Overview");
                    }}
                    className={`group flex flex-col justify-between rounded-2xl border p-5 shadow-[var(--shadow-sm)] hover:shadow-[var(--shadow-md)] transition-all cursor-pointer hover:-translate-y-0.5 ${
                      student.status?.toLowerCase() === "inactive"
                        ? "bg-muted/30 border-border/70 text-muted-foreground opacity-90"
                        : colorMeta.cardTintClass
                    } ${
                      student.color_key && student.color_key !== "default" && student.status?.toLowerCase() !== "inactive"
                        ? `border-l-4 ${colorMeta.borderClass}`
                        : "border-border"
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-display text-lg font-bold text-foreground group-hover:text-primary transition-colors">
                          {student.name}
                        </h3>
                        <Badge
                          variant="outline"
                          className={`text-[10px] uppercase font-semibold py-0.5 px-2 tracking-wide shrink-0 ${
                            student.status?.toLowerCase() === "inactive"
                              ? "bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/30 font-bold"
                              : getStatusStyles(student.status)
                          }`}
                        >
                          {student.status?.toLowerCase() === "inactive" ? "Inativo" : (
                            <>
                              {student.status === "Active" && t.active}
                              {student.status === "Paused" && t.paused}
                              {student.status === "Trial" && t.trial}
                              {student.status === "Lead" && t.lead}
                            </>
                          )}
                        </Badge>
                      </div>

                      <p className="mt-1 text-xs font-medium text-muted-foreground">
                        <span className="font-bold text-foreground/80">{catalogLabel("levels", student.level)}</span>
                        {student.languageStudied ? ` • ${formatLanguageLabel(student.languageStudied, lang)}` : ""}
                        {student.focus ? ` • ${catalogLabel("focuses", student.focus)}` : ""}
                      </p>

                      {student.status?.toLowerCase() === "inactive" && (student.inactivationDate || student.inactivationReason) && (
                        <p className="mt-2 text-[11px] font-medium text-amber-800/80 dark:text-amber-300/80 bg-amber-500/10 p-1.5 rounded-lg">
                          {student.inactivationDate ? `Inativado em ${student.inactivationDate.split("-").reverse().join("/")}` : "Inativo"}
                          {student.inactivationReason ? ` • ${student.inactivationReason}` : ""}
                        </p>
                      )}
                    </div>

                    <div className="mt-6 flex items-center justify-between border-t border-border/60 pt-3 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1 font-medium">
                        <Calendar className="h-3.5 w-3.5" />
                        {t.studentCardClasses} {student.schedule}
                      </span>

                      {/* Group Badge */}
                      {student.type === "Group" && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-lilac-soft px-2 py-0.5 text-[10px] font-bold text-lilac">
                          {student.groupSize} {t.studentsCount}
                        </span>
                      )}
                    </div>
                  </div>
              );
            })}
            </div>
          )}
        </>
      )}

      {/* CREATE/EDIT STUDENT MODAL DIALOG */}
      <Dialog open={isModalOpen} onOpenChange={handleOpenChange}>
        <DialogContent className="max-w-lg rounded-2xl p-0 flex flex-col max-h-[90vh] bg-[#FAF8F5] overflow-hidden">
          <DialogHeader className="p-6 pb-4 border-b border-border bg-[#FAF8F5] shrink-0">
            <DialogTitle className="font-outfit text-xl font-bold text-[#33411B]">
              {editingStudentIdForModal
                ? tr("auditUi.editStudentProfile")
                : t.modalTitle}
            </DialogTitle>
            <p className="text-xs text-muted-foreground mt-1 select-none">
              {lang === "pt"
                ? "Preencha as informações do aluno organizadas nos blocos abaixo."
                : "Fill out the student's details organized in the sections below."}
            </p>
          </DialogHeader>

          <form onSubmit={handleCreateStudent} className="flex flex-col flex-1 overflow-hidden">
            {/* Scrollable Body Container */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6 scroll-smooth bg-[#FAF8F5]">
              {/* BLOCK 1: Informações do Aluno */}
              <div className="bg-white border border-border/80 p-5 rounded-2xl shadow-sm space-y-4">
                <div className="flex items-center gap-2 font-outfit text-sm font-bold text-[#33411B] border-b border-border/40 pb-2 select-none">
                  <User className="h-4 w-4 text-[#33411B]" />
                  {tr("auditUi.studentInformation")}
                </div>
                <div className="space-y-4">
                  {/* Name */}
                  <div className="space-y-1">
                    <Label htmlFor="std-name" className="text-xs font-semibold text-foreground flex items-center gap-1 select-none">
                      {t.fieldName} <span className="text-[#ED7034] font-bold">*</span>
                    </Label>
                    <Input
                      id="std-name"
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      placeholder={t.placeholderName}
                      required
                      className="h-11 rounded-xl border-border bg-white focus-visible:ring-primary/20 focus-visible:border-primary"
                    />
                  </div>
                  {/* Telefone & Email */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <Label htmlFor="std-phone" className="text-xs font-semibold text-foreground flex items-center gap-1 select-none">
                        {t.fieldPhone} <span className="text-[#ED7034] font-bold">*</span>
                      </Label>
                      <Input
                        id="std-phone"
                        type="tel"
                        value={formWhatsApp}
                        onChange={(e) => setFormWhatsApp(e.target.value)}
                        placeholder={t.placeholderPhone}
                        required
                        className="h-11 rounded-xl border-border bg-white focus-visible:ring-primary/20 focus-visible:border-primary"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="std-email" className="text-xs font-semibold text-foreground select-none">
                        {t.fieldEmail}
                      </Label>
                      <Input
                        id="std-email"
                        type="email"
                        value={formEmail}
                        onChange={(e) => setFormEmail(e.target.value)}
                        placeholder={tr("auditUi.emailPlaceholder")}
                        className="h-11 rounded-xl border-border bg-white focus-visible:ring-primary/20 focus-visible:border-primary"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* BLOCK 2: Curso e Nível */}
              <div className="bg-white border border-border/80 p-5 rounded-2xl shadow-sm space-y-4">
                <div className="flex items-center gap-2 font-outfit text-sm font-bold text-[#33411B] border-b border-border/40 pb-2 select-none">
                  <BookOpen className="h-4 w-4 text-[#33411B]" />
                  {tr("auditUi.courseLevel")}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <Label htmlFor="std-level" className="text-xs font-semibold text-foreground select-none">
                      {t.fieldLevel}
                    </Label>
                    <CatalogOptionSelect
                      id="std-level"
                      catalog={catalogOptions}
                      category="levels"
                      value={formLevel}
                      onChange={setFormLevel}
                      placeholder={t.selectLevel}
                      noneLabel={t.noneOption}
                      className="h-11 rounded-xl border-border bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="std-focus" className="text-xs font-semibold text-foreground select-none">
                      {tr("auditUi.languageStudied")}
                    </Label>
                    <Select value={formLanguage} onValueChange={(val) => setFormLanguage(val)}>
                      <SelectTrigger id="std-focus" className="h-11 rounded-xl border-border bg-white">
                        <SelectValue
                          placeholder={
                            languagesLoading
                              ? tr("auditUi.loading")
                              : tr("auditUi.selectTheLanguage")
                          }
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {hasConfiguredLanguages ? (
                          teacherLanguages.map((langItem) => (
                            <SelectItem key={langItem} value={langItem}>
                              {formatLanguageLabel(langItem, lang)}
                            </SelectItem>
                          ))
                        ) : formLanguage ? (
                          <SelectItem value={formLanguage}>
                            {formatLanguageLabel(formLanguage, lang)}
                          </SelectItem>
                        ) : null}
                      </SelectContent>
                    </Select>
                    {!hasConfiguredLanguages && !languagesLoading && (
                      <p className="text-[11px] text-amber-700 font-medium pt-1">
                        {lang === "pt"
                          ? "Você ainda não informou quais idiomas ensina. "
                          : "You haven't specified your teaching languages yet. "}
                        <button
                          type="button"
                          onClick={() => navigate({ to: "/settings" })}
                          className="underline font-bold cursor-pointer hover:text-amber-900"
                        >
                          {tr("auditUi.configureLanguages2")}
                        </button>
                      </p>
                    )}
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="std-focus-goal" className="text-xs font-semibold text-foreground select-none">
                      {t.fieldFocus}
                    </Label>
                    <CatalogOptionSelect
                      id="std-focus-goal"
                      catalog={catalogOptions}
                      category="focuses"
                      value={formFocus}
                      onChange={setFormFocus}
                      placeholder={t.selectFocus}
                      noneLabel={t.noneOption}
                      className="h-11 rounded-xl border-border bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="std-modality" className="text-xs font-semibold text-foreground select-none">
                      {t.fieldModality}
                    </Label>
                    <CatalogOptionSelect
                      id="std-modality"
                      catalog={catalogOptions}
                      category="modalities"
                      value={formModality}
                      onChange={setFormModality}
                      placeholder={t.selectModality}
                      noneLabel={t.noneOption}
                      className="h-11 rounded-xl border-border bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="std-type" className="text-xs font-semibold text-foreground select-none">
                      {t.fieldType}
                    </Label>
                    <Select value={formType} onValueChange={(val) => setFormType(val as StudentType)}>
                      <SelectTrigger id="std-type" className="h-11 rounded-xl border-border bg-white">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Private">{formatStatus("Private")}</SelectItem>
                        <SelectItem value="Group">{formatStatus("Group")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {formType === "Group" && !formLinkedGroupId && (
                    <div className="space-y-1">
                      <Label htmlFor="std-groupsize" className="text-xs font-semibold text-foreground select-none">
                        {t.fieldGroupSize}
                      </Label>
                      <Input
                        id="std-groupsize"
                        type="number"
                        min={2}
                        max={50}
                        value={formGroupSize}
                        onChange={(e) => setFormGroupSize(parseInt(e.target.value) || 3)}
                        className="h-11 rounded-xl border-border bg-white"
                      />
                    </div>
                  )}
                </div>

                <ColorSelector
                  value={formColorKey}
                  onChange={(val) => setFormColorKey(val)}
                  label={tr("auditUi.studentBrandColor")}
                />
              </div>

              {/* BLOCK 3: Plano Financeiro */}
              <div className="bg-white border border-border/80 p-5 rounded-2xl shadow-sm space-y-4">
                <div className="flex items-center gap-2 font-outfit text-sm font-bold text-[#33411B] border-b border-border/40 pb-2 select-none">
                  <DollarSign className="h-4 w-4 text-[#33411B]" />
                  {tr("auditUi.financialPlan")}
                </div>
                <div className="space-y-1">
                  <Label htmlFor="std-package" className="text-xs font-semibold text-foreground select-none">
                    {t.fieldPackage}
                  </Label>
                  {packages.length === 0 ? (
                    <div className="p-4 rounded-xl border border-dashed border-border bg-secondary/10 text-center space-y-2">
                      <p className="text-xs text-muted-foreground font-medium">
                        {lang === "pt"
                          ? "Você ainda não cadastrou nenhum pacote."
                          : "You haven't created any packages yet."}
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs font-semibold rounded-lg gap-1.5"
                        onClick={() => navigate({ to: "/finance" })}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {tr("auditUi.createPackage")}
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <Select
                        value={formPackageId}
                        onValueChange={(val) => {
                          setFormPackageId(val);
                          const selectedPkg = packages.find((p) => p.id === val);
                          if (selectedPkg) {
                            const defaultInst = billingModelFromPackage(selectedPkg) === "installment_total"
                              ? selectedPkg.defaultInstallmentCount
                              : undefined;
                            setFormInstallmentCount(defaultInst ?? 0);
                          }
                        }}
                      >
                        <SelectTrigger id="std-package" className="h-11 rounded-xl border-border bg-white">
                          <SelectValue placeholder={tr("auditUi.selectAPackage")} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none_value">{tr("auditUi.none")}</SelectItem>
                          {packages.map((pkg) => (
                            <SelectItem key={pkg.id} value={pkg.id}>
                              {pkg.name} — {formatReaisToBRL(pkg.price)} ({pkg.lessons} {tr("auditUi.lessons")})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      {/* Enrollment Agreement Details for Selected Package */}
                      {(() => {
                        const selectedPkg = packages.find((p) => p.id === formPackageId);
                        if (!selectedPkg || formPackageId === "none_value") return null;

                        const model = billingModelFromPackage(selectedPkg);
                        const isMonthly = model === "monthly";
                        const totalPriceCents = (Number(selectedPkg.price) || 0) * 100;
                        const installmentCount = model === "installment_total"
                          ? Math.max(1, Math.min(24, Math.round(formInstallmentCount || 1)))
                          : 1;
                        const scheduleInfo = calculateInstallmentSchedule(totalPriceCents, installmentCount);
                        const lastDueDate = formFirstDueDate && formDueDay
                          ? calculateLastDueDate(formFirstDueDate, installmentCount, formDueDay)
                          : "";

                        return (
                          <div className="space-y-4 pt-2 border-t border-border/50 animate-in fade-in duration-150">
                            {model === "installment_total" ? (
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <div className="space-y-1">
                                  <Label className="text-xs font-semibold text-foreground select-none">
                                    {tr("auditUi.installments")}
                                  </Label>
                                  <Select
                                    value={installmentCount.toString()}
                                    onValueChange={(val) => setFormInstallmentCount(parseInt(val, 10) || 1)}
                                  >
                                    <SelectTrigger className="h-10 rounded-xl border-border bg-white text-sm font-semibold">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {Array.from({ length: 12 }, (_, i) => i + 1).map((num) => (
                                        <SelectItem key={num} value={num.toString()} className="font-medium">
                                          {num}x
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </div>

                                <div className="space-y-1">
                                  <Label className="text-xs font-semibold text-foreground select-none">
                                    {tr("auditUi.dueDate")}
                                  </Label>
                                  <Select
                                    value={formDueDay ? formDueDay.toString() : ""}
                                    onValueChange={(val) => {
                                      const day = parseInt(val, 10);
                                      if (day) {
                                        setFormDueDay(day);
                                        setFormFirstDueDate(getFirstDueDateFromDay(day));
                                      }
                                    }}
                                  >
                                    <SelectTrigger className="h-10 rounded-xl border-border bg-white text-sm font-semibold">
                                      <SelectValue placeholder={tr("auditUi.selectADay")} />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
                                        <SelectItem key={day} value={day.toString()} className="font-medium">
                                          {lang === "pt" ? `Dia ${day}` : `Day ${day}`}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </div>

                                <div className="space-y-1">
                                  <Label className="text-xs font-semibold text-foreground select-none">
                                    {tr("auditUi.firstDueDate")}
                                  </Label>
                                  <Input
                                    type="date"
                                    value={formFirstDueDate}
                                    onChange={(e) => {
                                      const value = e.target.value;
                                      setFormFirstDueDate(value);
                                      const day = Number(value.split("-")[2]);
                                      if (day >= 1 && day <= 31) setFormDueDay(day);
                                    }}
                                    className="h-10 rounded-xl border-border bg-white text-sm font-semibold"
                                  />
                                  <p className="text-[10px] text-muted-foreground leading-tight">
                                    {tr("auditUi.contractAlreadyRunningEnterThe1stCharge")}
                                  </p>
                                </div>

                                <div className="space-y-1">
                                  <Label className="text-xs font-semibold text-foreground select-none">
                                    {tr("auditUi.paymentMethod")}
                                  </Label>
                                  <Select value={formPaymentMethod} onValueChange={setFormPaymentMethod}>
                                    <SelectTrigger className="h-10 rounded-xl border-border bg-white">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="Pix">Pix</SelectItem>
                                      <SelectItem value="Bank Transfer">{formatStatus("Bank Transfer")}</SelectItem>
                                      <SelectItem value="Credit Card">{formatStatus("Credit Card")}</SelectItem>
                                      <SelectItem value="Cash">{formatStatus("Cash")}</SelectItem>
                                    </SelectContent>
                                  </Select>
                                </div>
                              </div>
                            ) : (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div className="space-y-1">
                                  <Label className="text-xs font-semibold text-foreground select-none">
                                    {tr("auditUi.dueDate")}
                                  </Label>
                                  <Select
                                    value={formDueDay ? formDueDay.toString() : ""}
                                    onValueChange={(val) => {
                                      const day = parseInt(val, 10);
                                      if (day) {
                                        setFormDueDay(day);
                                        setFormFirstDueDate(getFirstDueDateFromDay(day));
                                      }
                                    }}
                                  >
                                    <SelectTrigger className="h-10 rounded-xl border-border bg-white text-sm font-semibold">
                                      <SelectValue placeholder={tr("auditUi.selectADay")} />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
                                        <SelectItem key={day} value={day.toString()} className="font-medium">
                                          {lang === "pt" ? `Dia ${day}` : `Day ${day}`}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </div>

                                <div className="space-y-1">
                                  <Label className="text-xs font-semibold text-foreground select-none">
                                    {tr("auditUi.firstDueDate")}
                                  </Label>
                                  <Input
                                    type="date"
                                    value={formFirstDueDate}
                                    onChange={(e) => {
                                      const value = e.target.value;
                                      setFormFirstDueDate(value);
                                      const day = Number(value.split("-")[2]);
                                      if (day >= 1 && day <= 31) setFormDueDay(day);
                                    }}
                                    className="h-10 rounded-xl border-border bg-white text-sm font-semibold"
                                  />
                                  <p className="text-[10px] text-muted-foreground leading-tight">
                                    {tr("auditUi.contractAlreadyRunningEnterThe1stCharge")}
                                  </p>
                                </div>

                                <div className="space-y-1">
                                  <Label className="text-xs font-semibold text-foreground select-none">
                                    {tr("auditUi.paymentMethod")}
                                  </Label>
                                  <Select value={formPaymentMethod} onValueChange={setFormPaymentMethod}>
                                    <SelectTrigger className="h-10 rounded-xl border-border bg-white">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="Pix">Pix</SelectItem>
                                      <SelectItem value="Bank Transfer">{formatStatus("Bank Transfer")}</SelectItem>
                                      <SelectItem value="Credit Card">{formatStatus("Credit Card")}</SelectItem>
                                      <SelectItem value="Cash">{formatStatus("Cash")}</SelectItem>
                                    </SelectContent>
                                  </Select>
                                </div>
                              </div>
                            )}

                            {/* Live Agreement Summary Card */}
                            <div className="p-4 rounded-xl border border-emerald-300/80 bg-emerald-50/70 space-y-2 text-xs font-figtree">
                              <div className="flex items-center gap-1.5 font-extrabold text-[#163020]">
                                <Receipt className="h-4 w-4 text-[#163020]" />
                                <span>{tr("auditUi.financialAgreementSummary")}</span>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 pt-1 text-stone-700">
                                <div>
                                  <span className="text-stone-500 font-medium">{tr("auditUi.package")}</span>{" "}
                                  <strong className="text-stone-900 font-bold">{selectedPkg.name}</strong>
                                </div>
                                <div>
                                  <span className="text-stone-500 font-medium">
                                    {isMonthly ? (tr("auditUi.monthlyPrice2")) : (tr("auditUi.price2"))}
                                  </span>{" "}
                                  <strong className="text-stone-900 font-bold">{formatCentsToBRL(totalPriceCents)}</strong>
                                </div>
                                {model === "installment_total" ? (
                                  <>
                                    <div>
                                      <span className="text-stone-500 font-medium">{tr("auditUi.paymentTerms")}</span>{" "}
                                      <strong className="text-stone-900 font-bold">
                                        {scheduleInfo.isUneven
                                          ? `${installmentCount - 1}x de ${formatCentsToBRL(scheduleInfo.baseAmountCents)} + 1x de ${formatCentsToBRL(scheduleInfo.lastAmountCents)}`
                                          : `${installmentCount}x de ${formatCentsToBRL(scheduleInfo.baseAmountCents)}`}
                                      </strong>
                                    </div>
                                    <div>
                                      <span className="text-stone-500 font-medium">{tr("auditUi.dueDate2")}</span>{" "}
                                      <strong className="text-stone-900 font-bold">
                                        {formDueDay
                                          ? (lang === "pt" ? `dia ${formDueDay}` : `day ${formDueDay}`)
                                          : (tr("auditUi.selectADay"))}
                                      </strong>
                                    </div>
                                    <div className="sm:col-span-2">
                                      <span className="text-stone-500 font-medium">{tr("auditUi.lastInstallment")}</span>{" "}
                                      <strong className="text-stone-900 font-bold">
                                        {formDueDay && formFirstDueDate ? lastDueDate : "-"}
                                      </strong>
                                    </div>
                                  </>
                                ) : model === "one_time" ? (
                                  <div>
                                    <span className="text-stone-500 font-medium">{tr("auditUi.terms")}</span>{" "}
                                    <strong className="text-stone-900 font-bold">{tr("auditUi.oneTimeCharge")}</strong>
                                  </div>
                                ) : (
                                  <div>
                                    <span className="text-stone-500 font-medium">{tr("auditUi.dueDate2")}</span>{" "}
                                    <strong className="text-stone-900 font-bold">
                                      {formDueDay
                                        ? (lang === "pt" ? `dia ${formDueDay}` : `day ${formDueDay}`)
                                        : (tr("auditUi.selectADay"))}
                                    </strong>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              </div>

              {/* BLOCK 4: Agenda das Aulas */}
              <div className="bg-sidebar border border-sidebar-border/60 p-5 rounded-2xl shadow-sm space-y-4">
                <div className="flex items-center gap-2 font-outfit text-sm font-bold text-sidebar-foreground border-b border-sidebar-border/60 pb-2 select-none">
                  <Calendar className="h-4 w-4 text-sidebar-foreground" />
                  {tr("auditUi.classSchedule")}
                </div>

                {formType === "Group" && (
                  <div className="space-y-3 rounded-xl border border-border bg-white p-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-semibold text-foreground select-none">
                        {tr("auditUi.groupScheduleOption")}
                      </Label>
                      <Select
                        value={formLinkedGroupId ? "link" : "new"}
                        onValueChange={(val) => {
                          if (val === "link") {
                            const firstGroup = students.find((s) => s.type === "Group" && s.id !== editingStudentIdForModal);
                            setFormLinkedGroupId(firstGroup ? firstGroup.id : "");
                          } else {
                            setFormLinkedGroupId("");
                          }
                        }}
                      >
                        <SelectTrigger className="h-11 rounded-xl border-border bg-white">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="new">
                            {tr("auditUi.createNewCustomScheduleForThisGroup")}
                          </SelectItem>
                          {students.some((s) => s.type === "Group" && s.id !== editingStudentIdForModal) && (
                            <SelectItem value="link">
                              {tr("auditUi.linkToAnExistingGroup")}
                            </SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                    </div>

                    {formLinkedGroupId !== "" && (
                      <div className="space-y-1">
                        <Label
                          htmlFor="std-group-link"
                          className="text-xs font-semibold text-foreground select-none"
                        >
                          {tr("auditUi.selectExistingGroup")}
                        </Label>
                        <Select value={formLinkedGroupId} onValueChange={setFormLinkedGroupId}>
                          <SelectTrigger id="std-group-link" className="h-11 rounded-xl border-border bg-white">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {students
                              .filter((s) => s.type === "Group" && s.id !== editingStudentIdForModal)
                              .map((g) => (
                                <SelectItem key={g.id} value={g.id}>
                                  {g.name} ({g.schedule})
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                )}

                {/* Linked-group students skip the schedule block below; they still state the real start. */}
                {!(!formLinkedGroupId || formType === "Private") && (
                  <StudentStartDateField
                    id="std-startdate"
                    value={formStartDate}
                    onChange={setFormStartDate}
                    labelClassName="text-xs font-semibold text-sidebar-foreground"
                    inputClassName="h-11 rounded-xl border-border bg-white text-sm"
                    todayClassName="text-sidebar-foreground"
                  />
                )}

                {(!formLinkedGroupId || formType === "Private") && (
                  <div className="space-y-4">

                    {/* Frequency selector */}
                    <div className="space-y-1">
                      <Label className="text-xs font-semibold text-sidebar-foreground select-none">
                        {tr("auditUi.classesPerWeek")}
                      </Label>
                      <div className="flex gap-2 flex-wrap">
                        {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => handleFormFrequencyChange(n)}
                            className={`w-9 h-9 rounded-full text-sm font-semibold border transition-colors
                              ${formClassFrequency === n
                                ? "bg-[#33411B] text-white border-[#33411B]"
                                : "bg-white text-foreground border-border hover:border-[#33411B]"
                              }`}
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Global fields: frequency, start date, end date, timezone */}
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <Label htmlFor="std-frequency" className="text-xs font-semibold text-sidebar-foreground select-none">
                          {tr("auditUi.recurrence")}
                        </Label>
                        <Select value={formFrequency} onValueChange={(val) => setFormFrequency(val as any)}>
                          <SelectTrigger id="std-frequency" className="h-11 rounded-xl border-border bg-white">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="Weekly">{tr("auditUi.weekly")}</SelectItem>
                            <SelectItem value="Bi-weekly">{tr("auditUi.biWeekly")}</SelectItem>
                            <SelectItem value="Monthly">{tr("auditUi.monthly")}</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor="std-tz" className="text-xs font-semibold text-sidebar-foreground flex items-center gap-1 select-none">
                          {tr("auditUi.timeZone")}
                        </Label>
                        <Input
                          id="std-tz"
                          value={formTimezone}
                          onChange={(e) => setFormTimezone(e.target.value)}
                          placeholder="America/Sao_Paulo"
                          className="h-11 rounded-xl border-border bg-white text-sm"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <StudentStartDateField
                        id="std-startdate"
                        value={formStartDate}
                        onChange={setFormStartDate}
                        labelClassName="text-xs font-semibold text-sidebar-foreground"
                        inputClassName="h-11 rounded-xl border-border bg-white text-sm"
                        todayClassName="text-sidebar-foreground"
                      />

                      <div className="space-y-1">
                        <Label htmlFor="std-enddate" className="text-xs font-semibold text-sidebar-foreground select-none">
                          {tr("auditUi.endDateOpcional")}
                        </Label>
                        <Input
                          id="std-enddate"
                          type="date"
                          value={formEndDate}
                          onChange={(e) => setFormEndDate(e.target.value)}
                          className="h-11 rounded-xl border-border bg-white text-sm"
                        />
                      </div>
                    </div>

                    {/* Per-class dynamic inputs */}
                    {formSchedulesList.map((sch, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl border border-border/60 bg-white p-4 space-y-3"
                      >
                        <p className="text-xs font-bold text-[#33411B] select-none">
                          {lang === "pt" ? `Aula ${idx + 1}` : `Class ${idx + 1}`}
                        </p>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs font-semibold text-foreground select-none">
                              {tr("auditUi.weekday")}
                            </Label>
                            <Select
                              value={sch.weekday}
                              onValueChange={(val) => {
                                const updated = [...formSchedulesList];
                                updated[idx] = { ...updated[idx], weekday: val };
                                setFormSchedulesList(updated);
                              }}
                            >
                              <SelectTrigger className="h-10 rounded-xl border-border bg-white">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="Monday">{tr("auditUi.monday")}</SelectItem>
                                <SelectItem value="Tuesday">{tr("auditUi.tuesday")}</SelectItem>
                                <SelectItem value="Wednesday">{tr("auditUi.wednesday")}</SelectItem>
                                <SelectItem value="Thursday">{tr("auditUi.thursday")}</SelectItem>
                                <SelectItem value="Friday">{tr("auditUi.friday")}</SelectItem>
                                <SelectItem value="Saturday">{tr("auditUi.saturday")}</SelectItem>
                                <SelectItem value="Sunday">{tr("auditUi.sunday")}</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="space-y-1">
                            <Label className="text-xs font-semibold text-foreground flex items-center gap-1 select-none">
                              {tr("auditUi.startTime")} <span className="text-[#ED7034] font-bold">*</span>
                            </Label>
                            <Input
                              type="time"
                              value={sch.startTime}
                              onChange={(e) => {
                                const updated = [...formSchedulesList];
                                updated[idx] = { ...updated[idx], startTime: e.target.value };
                                setFormSchedulesList(updated);
                              }}
                              required
                              className="h-10 rounded-xl border-border bg-white"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs font-semibold text-foreground select-none">
                              {tr("auditUi.duration")}
                            </Label>
                            <Select
                              value={String(sch.duration)}
                              onValueChange={(val) => {
                                const updated = [...formSchedulesList];
                                updated[idx] = { ...updated[idx], duration: parseInt(val, 10) };
                                setFormSchedulesList(updated);
                              }}
                            >
                              <SelectTrigger className="h-10 rounded-xl border-border bg-white">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="30">30 min</SelectItem>
                                <SelectItem value="45">45 min</SelectItem>
                                <SelectItem value="60">60 min (1h)</SelectItem>
                                <SelectItem value="90">90 min</SelectItem>
                                <SelectItem value="120">120 min (2h)</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="space-y-1">
                            <Label className="text-xs font-semibold text-foreground select-none">
                              {tr("auditUi.format")}
                            </Label>
                            <Select
                              value={sch.deliveryMode}
                              onValueChange={(val) => {
                                const updated = [...formSchedulesList];
                                updated[idx] = { ...updated[idx], deliveryMode: val as "Online" | "In person" };
                                setFormSchedulesList(updated);
                              }}
                            >
                              <SelectTrigger className="h-10 rounded-xl border-border bg-white">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="Online">Online</SelectItem>
                                <SelectItem value="In person">{tr("auditUi.inPerson")}</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <Label className="text-xs font-semibold text-foreground select-none">
                            {sch.deliveryMode === "Online"
                              ? (tr("auditUi.meetingLink"))
                              : (tr("auditUi.location"))}
                          </Label>
                          <Input
                            value={sch.locationLink}
                            onChange={(e) => {
                              const updated = [...formSchedulesList];
                              updated[idx] = { ...updated[idx], locationLink: e.target.value };
                              setFormSchedulesList(updated);
                            }}
                            placeholder={sch.deliveryMode === "Online" ? "https://zoom.us/j/..." : "Ex: Av. Paulista, 1000"}
                            className="h-10 rounded-xl border-border bg-white"
                          />
                        </div>
                        <CalendarColorPicker
                          value={sch.colorKey}
                          onChange={(colorKey) => {
                            const updated = [...formSchedulesList];
                            updated[idx] = { ...updated[idx], colorKey };
                            setFormSchedulesList(updated);
                          }}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {!editingStudentIdForModal && (
                <StudentContractRegistrationFields
                  startDate={formContractStartDate}
                  endDate={formContractEndDate}
                  file={formContractFile}
                  onStartDateChange={setFormContractStartDate}
                  onEndDateChange={setFormContractEndDate}
                  onFileChange={setFormContractFile}
                  disabled={isSaving}
                />
              )}

              {/* BLOCK 5: Observações */}
              <div className="bg-white border border-border/80 p-5 rounded-2xl shadow-sm space-y-4 animate-in fade-in duration-200">
                <div className="flex items-center gap-2 font-outfit text-sm font-bold text-[#33411B] border-b border-border/40 pb-2 select-none">
                  <FileText className="h-4 w-4 text-[#33411B]" />
                  {tr("auditUi.notes2")}
                </div>
                <div className="space-y-1">
                  <Label htmlFor="std-notes" className="text-xs font-semibold text-foreground select-none">
                    {tr("auditUi.additionalNotes")}
                  </Label>
                  <textarea
                    id="std-notes"
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    placeholder={
                      tr("auditUi.eGFocusOnConversationPreferred")
                    }
                    className="w-full min-h-[100px] rounded-xl border border-border bg-white p-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
                  />
                </div>
              </div>
            </div>

            {/* Fixed Footer Container */}
            <div className="p-6 pt-4 border-t border-border bg-[#FAF8F5] flex items-center justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={handleCancelAttempt}
                className="inline-flex h-11 items-center justify-center rounded-xl border border-[#33411B] bg-white px-5 text-sm font-bold text-[#33411B] hover:bg-[#33411B]/5 transition-all cursor-pointer shadow-sm"
              >
                {t.btnCancel}
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex h-11 items-center justify-center rounded-xl bg-[#33411B] px-5 text-sm font-bold text-white hover:bg-[#33411B]/90 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-md"
              >
                {isSaving ? (
                  <span>{tr("auditUi.saving")}</span>
                ) : editingStudentIdForModal ? (
                  t.btnSave
                ) : (
                  t.btnCreate
                )}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* ZERO STUDENTS WELCOME DIALOG */}
      <Dialog
        open={showZeroStudentsWelcome}
        onOpenChange={(open) => {
          setShowZeroStudentsWelcome(open);
          if (!open) {
            localStorage.setItem("bloom.students_welcome_dismissed", "true");
          }
        }}
      >
        <DialogContent className="max-w-md rounded-3xl p-6 bg-[#FAF7F2] border border-stone-200 shadow-2xl text-center space-y-6 select-none font-figtree">
          <div className="h-16 w-16 rounded-2xl bg-[#163020] text-[#F4EBE1] mx-auto flex items-center justify-center shadow-md animate-bounce duration-1000">
            <Users className="h-8 w-8 text-[#F4EBE1]" />
          </div>

          <div className="space-y-2">
            <DialogTitle className="font-outfit text-2xl font-extrabold text-[#163020] tracking-tight">
              {tr("auditUi.welcomeToYourStudentsHub")}
            </DialogTitle>
            <p className="text-sm text-stone-600 leading-relaxed font-medium">
              {tr("auditUi.studentsHubInitialSetupReady")}
            </p>
          </div>

          <div className="flex flex-col gap-3 pt-2">
            <button
              onClick={() => {
                setShowZeroStudentsWelcome(false);
                localStorage.setItem("bloom.students_welcome_dismissed", "true");
                requestNewStudent(() => {
                  setEditingStudentIdForModal(null);
                  setIsModalOpen(true);
                });
              }}
              className="w-full h-12 flex items-center justify-center gap-2 rounded-2xl bg-[#163020] text-[#F4EBE1] hover:bg-[#1a3825] font-extrabold text-sm shadow-md transition-all cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>{tr("auditUi.registerFirstStudent")}</span>
            </button>

            <button
              onClick={() => {
                setShowZeroStudentsWelcome(false);
                localStorage.setItem("bloom.students_welcome_dismissed", "true");
              }}
              className="text-xs font-semibold text-stone-400 hover:text-stone-600 transition-colors cursor-pointer pt-1"
            >
              {tr("auditUi.exploreDashboardFirst")}
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* NO PACKAGES PROMPT (shown before opening a new student form) */}
      <Dialog
        open={showNoPackagesPrompt}
        onOpenChange={(open) => {
          if (!open) {
            setShowNoPackagesPrompt(false);
            pendingNewStudentOpenRef.current = null;
          }
        }}
      >
        <DialogContent className="sm:max-w-md rounded-3xl p-6 space-y-4">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold font-outfit">
              {tr("auditUi.createYourPackagesFirst")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm text-muted-foreground leading-relaxed">
            <p className="font-semibold text-foreground">
              {lang === "pt"
                ? "Você ainda não possui nenhum pacote cadastrado."
                : "You don't have any packages yet."}
            </p>
            <p>
              {lang === "pt"
                ? "Cadastrar seus pacotes antes dos alunos facilita o processo: durante o cadastro, você poderá selecionar o pacote correspondente e manter aulas e informações financeiras organizadas desde o início."
                : "Creating your packages before adding students makes the process easier. During registration, you'll be able to select the appropriate package and keep lessons and financial information organized from the start."}
            </p>
          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              className="rounded-xl"
              onClick={() => {
                const open = pendingNewStudentOpenRef.current;
                pendingNewStudentOpenRef.current = null;
                setShowNoPackagesPrompt(false);
                open?.();
              }}
            >
              {tr("auditUi.continueWithoutAPackage")}
            </Button>
            <Button
              type="button"
              className="rounded-xl"
              onClick={() => {
                pendingNewStudentOpenRef.current = null;
                setShowNoPackagesPrompt(false);
                navigate({ to: "/finance" });
              }}
            >
              <Plus className="h-4 w-4" />
              {tr("auditUi.createPackage")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ADD TYPE SELECTION MODAL */}
      <AddTypeSelectionModal
        open={isAddSelectionOpen}
        onClose={() => setIsAddSelectionOpen(false)}
        onSelectIndividual={() => requestNewStudent(handleOpenModal)}
        onSelectPair={() => {
          setEditingClass(null);
          setClassModalType("pair");
          setIsClassModalOpen(true);
        }}
        onSelectGroup={() => {
          setEditingClass(null);
          setClassModalType("group");
          setIsClassModalOpen(true);
        }}
      />

      {classToRemove && (
        <ClassRemovalModal
          cls={classToRemove}
          hidden={isClassModalOpen || isInactivateModalOpen || isStudentRenewalModalOpen}
          classes={classesList}
          onClose={() => setClassToRemove(null)}
          onChanged={() => {
            refreshStudentData();
            if (user?.id) fetchTeacherClasses(user.id).then((list) => {
              setClassesList(list);
              if (!list.some((c) => c.id === classToRemove.id)) setSelectedClassId(null);
            });
          }}
          onStudentAction={handleArchivedStudentAction}
        />
      )}
      {/* CLASS FORM MODAL */}
      <ClassFormModal
        open={isClassModalOpen}
        onClose={() => {
          setIsClassModalOpen(false);
          setEditingClass(null);
        }}
        initialType={classModalType}
        existingClass={editingClass}
        availableStudents={students.map((s) => ({ id: s.id, name: s.name }))}
        onSuccess={() => {
          if (user) {
            fetchTeacherClasses(user.id).then(setClassesList);
          }
        }}
      />

      {/* CLASS SESSION ATTENDANCE MODAL */}
      {attendanceClass && (
        <ClassSessionAttendanceModal
          open={isAttendanceModalOpen}
          onClose={() => {
            setIsAttendanceModalOpen(false);
            setAttendanceClass(null);
          }}
          classEntity={attendanceClass}
        />
      )}

      {/* PACKAGE RENEWAL MODAL FOR STUDENT PROFILE */}
      {priorPaymentsStudentId && teacherId && (
        <PriorPaymentsDialog
          teacherId={teacherId}
          studentId={priorPaymentsStudentId}
          lang={lang}
          onClose={() => setPriorPaymentsStudentId(null)}
          onChanged={() => {
            refreshStudentData();
            queryClient.invalidateQueries({ queryKey: ["dashboard-metrics", teacherId] });
            queryClient.invalidateQueries({ queryKey: ["growth-data", teacherId] });
          }}
        />
      )}
      {user && selectedStudentId && (
        <PackageRenewalModal
          isOpen={isStudentRenewalModalOpen}
          onClose={() => setIsStudentRenewalModalOpen(false)}
          teacherId={user.id}
          studentId={selectedStudentId}
          studentName={selectedStudent?.name || "Aluno"}
          currentSummary={financialSummary}
          onRenewalCompleted={async () => {
            loadStudentFinancialData();
          }}
        />
      )}
      {unusualHourReminder.dialog}
      {/* INACTIVATE STUDENT MODAL */}
      {user && studentToInactivate && (
        <InactivateStudentModal
          isOpen={isInactivateModalOpen}
          onClose={() => {
            setIsInactivateModalOpen(false);
            setStudentToInactivate(null);
          }}
          studentId={studentToInactivate.id}
          teacherId={user.id}
          studentName={studentToInactivate.name}
          packageName={packages.find((p) => p.id === studentToInactivate.packageId)?.name}
          activeClassCount={classesList.filter((c) => (c.members || []).some((m: any) => m.student_id === studentToInactivate.id)).length}
          onSuccess={({ inactivationDate, inactivationReason }) => {
            setStudents((prev) =>
              prev.map((s) =>
                s.id === studentToInactivate.id
                  ? {
                      ...s,
                      status: "Inactive" as StudentStatus,
                      inactivationDate,
                      inactivationReason,
                    }
                  : s
              )
            );
          }}
        />
      )}
    </div>
  );
}

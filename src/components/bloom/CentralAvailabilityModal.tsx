import { currentLanguage, reportUserError, toUserMessage } from "@/lib/user-error";
import { t as i18nT } from "@/lib/i18n";
import React, { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Clock,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  CalendarOff,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  Search,
  Check,
  Save,
} from "lucide-react";
import {
  WorkingAvailability,
  WEEKDAYS_MAP,
  RestBlock,
  fetchTeacherWorkingAvailability,
  saveTeacherWorkingAvailability,
  checkWorkingAvailabilityConflicts,
  fetchTeacherRestBlocks,
  saveTeacherRestBlocks,
  validateRestBlock,
  checkRestBlockConflicts,
} from "@/lib/availability-engine";
import {
  fetchTeacherTimeOff,
  createTeacherTimeOffBatch,
  deleteTeacherTimeOffBatch,
  updateTeacherTimeOff,
  TeacherTimeOff,
  TimeOffType,
  TimeOffInput,
  formatLocalDateStr,
} from "@/lib/time-off-engine";
import { toast } from "sonner";
import { useSaveFeedback } from "@/hooks/use-save-feedback";
import { SaveButtonLabel, SaveErrorMessage } from "@/components/bloom/SaveFeedback";
import { useLanguage } from "@/hooks/use-language";

interface CentralAvailabilityModalProps {
  isOpen: boolean;
  onClose: () => void;
  teacherId: string;
  initialTab?: "working_hours" | "rest_blocks" | "days_off";
  onSaved?: () => void;
}

export function CentralAvailabilityModal({
  isOpen,
  onClose,
  teacherId,
  initialTab = "working_hours",
  onSaved,
}: CentralAvailabilityModalProps) {
  const { t, formatWeekday } = useLanguage();
  const [activeTab, setActiveTab] = useState<"working_hours" | "rest_blocks" | "days_off">(initialTab);

  // Tab 1: Horários de trabalho state
  const [selectedWeekdays, setSelectedWeekdays] = useState<Set<string>>(new Set(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]));
  const [sameHours, setSameHours] = useState<boolean>(true);
  const [sharedStartTime, setSharedStartTime] = useState<string>("08:00");
  const [sharedEndTime, setSharedEndTime] = useState<string>("18:00");
  const [differentHoursMap, setDifferentHoursMap] = useState<Record<string, { startTime: string; endTime: string }>>({
    Monday: { startTime: "08:00", endTime: "18:00" },
    Tuesday: { startTime: "08:00", endTime: "18:00" },
    Wednesday: { startTime: "08:00", endTime: "18:00" },
    Thursday: { startTime: "08:00", endTime: "18:00" },
    Friday: { startTime: "08:00", endTime: "18:00" },
    Saturday: { startTime: "09:00", endTime: "13:00" },
    Sunday: { startTime: "09:00", endTime: "13:00" },
  });
  const [isSavingHours, setIsSavingHours] = useState(false);
  const hoursSave = useSaveFeedback();
  const restSave = useSaveFeedback();
  const [conflictsList, setConflictsList] = useState<Array<{ studentName: string; weekday: string; startTime: string }>>([]);

  // Tab 2: Horários de descanso state
  const [restBlocksList, setRestBlocksList] = useState<RestBlock[]>([]);
  const [restSelectedWeekdays, setRestSelectedWeekdays] = useState<Set<string>>(
    new Set(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"])
  );
  const [restStartTime, setRestStartTime] = useState<string>("12:00");
  const [restEndTime, setRestEndTime] = useState<string>("13:30");
  const [restLabel, setRestLabel] = useState<string>("Almoço");
  const [isSavingRestBlocks, setIsSavingRestBlocks] = useState<boolean>(false);
  const [restConflictsList, setRestConflictsList] = useState<
    Array<{ targetName: string; weekday: string; timeRange: string; restLabel: string }>
  >([]);

  // Tab 3: Dias sem aula state
  const [timeOffList, setTimeOffList] = useState<TeacherTimeOff[]>([]);
  const [rangeStart, setRangeStart] = useState<string>("");
  const [rangeEnd, setRangeEnd] = useState<string>("");
  const [hoverDate, setHoverDate] = useState<string>("");
  const [pickerYear, setPickerYear] = useState<number>(new Date().getFullYear());
  const [pickerMonth, setPickerMonth] = useState<number>(new Date().getMonth());
  const [timeOffCategory, setTimeOffCategory] = useState<TimeOffType | "Nenhuma">("Férias");
  const [timeOffTitle, setTimeOffTitle] = useState<string>("");
  const [isSavingDaysOff, setIsSavingDaysOff] = useState(false);
  const [daysOffSearchTerm, setDaysOffSearchTerm] = useState<string>("");
  const [selectedRecordIds, setSelectedRecordIds] = useState<Set<string>>(new Set());
  const [editingRecordId, setEditingRecordId] = useState<string | null>(null);

  // Initialize data when modal opens
  useEffect(() => {
    if (isOpen && teacherId) {
      setActiveTab(initialTab);
      loadWorkingHoursData();
      loadRestBlocksData();
      loadDaysOffData();
    }
  }, [isOpen, teacherId, initialTab]);

  const loadRestBlocksData = async () => {
    const serverBlocks = await fetchTeacherRestBlocks(teacherId);
    setRestBlocksList(serverBlocks || []);
  };

  const loadWorkingHoursData = async () => {
    const serverAvail = await fetchTeacherWorkingAvailability(teacherId);
    if (serverAvail && serverAvail.length > 0) {
      const enabledSet = new Set<string>();
      const diffMap: Record<string, { startTime: string; endTime: string }> = { ...differentHoursMap };
      let isUniform = true;
      let firstStart = "";
      let firstEnd = "";

      serverAvail.forEach((a) => {
        if (a.enabled) {
          enabledSet.add(a.day);
          diffMap[a.day] = { startTime: a.startTime, endTime: a.endTime };

          if (!firstStart) {
            firstStart = a.startTime;
            firstEnd = a.endTime;
          } else if (a.startTime !== firstStart || a.endTime !== firstEnd) {
            isUniform = false;
          }
        }
      });

      setSelectedWeekdays(enabledSet);
      setSameHours(isUniform);
      if (firstStart) setSharedStartTime(firstStart);
      if (firstEnd) setSharedEndTime(firstEnd);
      setDifferentHoursMap(diffMap);
    }
  };

  const loadDaysOffData = async () => {
    try {
      const list = await fetchTeacherTimeOff(teacherId);
      setTimeOffList(list);
    } catch (error) {
      toast.error(toUserMessage(error, t("errors.load")));
    }
  };

  // Toggle Weekday Selection
  const toggleWeekday = (dayKey: string) => {
    setSelectedWeekdays((prev) => {
      const next = new Set(prev);
      if (next.has(dayKey)) {
        next.delete(dayKey);
      } else {
        next.add(dayKey);
      }
      return next;
    });
  };

  // Build proposed WorkingAvailability array
  const buildProposedAvailability = (): WorkingAvailability[] => {
    return WEEKDAYS_MAP.map((w) => {
      const isEnabled = selectedWeekdays.has(w.key);
      const times = sameHours
        ? { startTime: sharedStartTime, endTime: sharedEndTime }
        : differentHoursMap[w.key] || { startTime: "08:00", endTime: "18:00" };

      return {
        day: w.key,
        enabled: isEnabled,
        startTime: times.startTime,
        endTime: times.endTime,
      };
    });
  };

  // Save Working Hours
  const handleSaveWorkingHours = async () => {
    const proposed = buildProposedAvailability();

    // Check conflicts with student recurring schedules
    const conflicts = await checkWorkingAvailabilityConflicts(teacherId, proposed);
    if (conflicts.length > 0) {
      setConflictsList(conflicts);
    } else {
      setConflictsList([]);
    }

    try {
      setIsSavingHours(true);
      hoursSave.start();
      const res = await saveTeacherWorkingAvailability(teacherId, proposed);
      if (!res.success) {
        hoursSave.fail(toUserMessage(res.error, i18nT("errors.saveAvailability", currentLanguage())));
        return;
      }

      hoursSave.succeed();
      if (onSaved) onSaved();
    } catch (err: any) {
      hoursSave.fail(i18nT("errors.saveAvailability", currentLanguage()));
    } finally {
      setIsSavingHours(false);
    }
  };

  // Calendar Days Grid helper for Tab 2
  const monthDaysGrid = React.useMemo(() => {
    const firstDay = new Date(pickerYear, pickerMonth, 1);
    const startingDayOfWeek = firstDay.getDay(); // 0 = Sun
    const daysInMonth = new Date(pickerYear, pickerMonth + 1, 0).getDate();

    const days: Array<{ dateStr: string; dayNum: number; isCurrentMonth: boolean }> = [];

    for (let i = 0; i < startingDayOfWeek; i++) {
      days.push({ dateStr: "", dayNum: 0, isCurrentMonth: false });
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const dateObj = new Date(pickerYear, pickerMonth, d);
      days.push({
        dateStr: formatLocalDateStr(dateObj),
        dayNum: d,
        isCurrentMonth: true,
      });
    }

    return days;
  }, [pickerYear, pickerMonth]);

  const existingTimeOffDatesSet = React.useMemo(() => {
    const set = new Set<string>();
    timeOffList.forEach((item) => {
      let curr = new Date(item.startDate + "T00:00:00");
      const end = new Date(item.endDate + "T00:00:00");
      while (curr <= end) {
        set.add(formatLocalDateStr(curr));
        curr.setDate(curr.getDate() + 1);
      }
    });
    return set;
  }, [timeOffList]);

  /** Range selection: 1st click = start, 2nd click = end (auto-ordered), 3rd click restarts */
  const handleRangeDateClick = (dateStr: string) => {
    if (!dateStr) return;
    if (!rangeStart || (rangeStart && rangeEnd)) {
      setRangeStart(dateStr);
      setRangeEnd("");
      return;
    }
    if (dateStr < rangeStart) {
      setRangeEnd(rangeStart);
      setRangeStart(dateStr);
    } else {
      setRangeEnd(dateStr);
    }
  };

  const clearRangeSelection = () => {
    setRangeStart("");
    setRangeEnd("");
    setHoverDate("");
  };

  /** Effective (possibly hover-previewed) bounds of the current selection */
  const effectiveRange = React.useMemo(() => {
    if (!rangeStart) return { start: "", end: "" };
    if (rangeEnd) return { start: rangeStart, end: rangeEnd };
    if (hoverDate) {
      return hoverDate < rangeStart
        ? { start: hoverDate, end: rangeStart }
        : { start: rangeStart, end: hoverDate };
    }
    return { start: rangeStart, end: rangeStart };
  }, [rangeStart, rangeEnd, hoverDate]);

  const formatBr = (d: string) => (d ? d.split("-").reverse().join("/") : "");

  const rangeDayCount = React.useMemo(() => {
    if (!effectiveRange.start) return 0;
    const s = new Date(effectiveRange.start + "T00:00:00");
    const e = new Date(effectiveRange.end + "T00:00:00");
    return Math.round((e.getTime() - s.getTime()) / 86400000) + 1;
  }, [effectiveRange]);

  /** Load an already registered period back into the calendar selection */
  const loadExistingPeriod = (item: TeacherTimeOff) => {
    setRangeStart(item.startDate);
    setRangeEnd(item.endDate);
    setHoverDate("");
    setTimeOffCategory(item.type);
    setTimeOffTitle(item.title || "");
    setEditingRecordId(item.id);
    const d = new Date(item.startDate + "T00:00:00");
    setPickerYear(d.getFullYear());
    setPickerMonth(d.getMonth());
  };

  // Save Days Off
  const handleSaveDaysOff = async () => {
    const finalCategory: TimeOffType =
      !timeOffCategory || timeOffCategory === "Nenhuma" ? "Férias" : timeOffCategory;
    const finalTitle = timeOffTitle.trim() || undefined;

    if (!rangeStart) {
      toast.error("Selecione ao menos uma data no calendário.");
      return;
    }
    const startDate = rangeStart;
    const endDate = rangeEnd || rangeStart;
    const payload: TimeOffInput[] = [
      { startDate, endDate, type: finalCategory, title: finalTitle },
    ];

    try {
      setIsSavingDaysOff(true);
      const res = await createTeacherTimeOffBatch(teacherId, payload);

      if (!res.success) {
        toast.error(toUserMessage(res.error, i18nT("errors.saveTimeOff", currentLanguage())));
        return;
      }

      toast.success(
        startDate === endDate
          ? "Dia sem aula salvo com sucesso!"
          : `Período de ${formatBr(startDate)} a ${formatBr(endDate)} salvo com sucesso!`
      );
      clearRangeSelection();
      setEditingRecordId(null);
      setTimeOffTitle("");
      await loadDaysOffData();
      if (onSaved) onSaved();
    } catch (err: any) {
      toast.error(toUserMessage(err, t("errors.saveTimeOff")));
    } finally {
      setIsSavingDaysOff(false);
    }
  };

  const filteredDaysOffRecords = React.useMemo(() => {
    return timeOffList.filter((r) => {
      if (!daysOffSearchTerm) return true;
      const term = daysOffSearchTerm.toLowerCase();
      return (
        r.startDate.includes(term) ||
        r.endDate.includes(term) ||
        r.type.toLowerCase().includes(term) ||
        (r.title && r.title.toLowerCase().includes(term))
      );
    });
  }, [timeOffList, daysOffSearchTerm]);

  const handleDeleteDaysOffBatch = async () => {
    if (selectedRecordIds.size === 0) return;
    try {
      const res = await deleteTeacherTimeOffBatch(teacherId, Array.from(selectedRecordIds));
      if (res.success) {
        toast.success(`${selectedRecordIds.size} registro(s) excluído(s).`);
        setSelectedRecordIds(new Set());
        await loadDaysOffData();
        if (onSaved) onSaved();
      } else {
        toast.error(toUserMessage(res.error, i18nT("errors.deleteItems", currentLanguage())));
      }
    } catch (err) {
      toast.error("Falha ao excluir registros.");
    }
  };

  const toggleRestWeekday = (dayKey: string) => {
    setRestSelectedWeekdays((prev) => {
      const next = new Set(prev);
      if (next.has(dayKey)) next.delete(dayKey);
      else next.add(dayKey);
      return next;
    });
  };

  const handleApplyPreset = (preset: { label: string; startTime: string; endTime: string }) => {
    setRestLabel(preset.label);
    setRestStartTime(preset.startTime);
    setRestEndTime(preset.endTime);
  };

  const handleAddRestBlocks = async () => {
    if (restSelectedWeekdays.size === 0) {
      toast.error("Selecione pelo menos um dia da semana.");
      return;
    }
    if (!restStartTime || !restEndTime || restStartTime >= restEndTime) {
      toast.error("O horário de início deve ser anterior ao horário de término.");
      return;
    }

    const currentAvail = await fetchTeacherWorkingAvailability(teacherId);
    const newBlocks: RestBlock[] = [];
    let validationFailedMessage = "";

    Array.from(restSelectedWeekdays).forEach((day) => {
      const candidate: RestBlock = {
        id: `rb-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        day,
        startTime: restStartTime,
        endTime: restEndTime,
        label: restLabel.trim() || "Descanso",
      };

      const val = validateRestBlock(currentAvail, candidate);
      if (!val.valid) {
        validationFailedMessage = val.error || "Horário inválido.";
      } else {
        newBlocks.push(candidate);
      }
    });

    if (newBlocks.length === 0) {
      toast.error(validationFailedMessage || "Não foi possível adicionar o horário de descanso.");
      return;
    }

    const updatedList = [...restBlocksList, ...newBlocks];
    setRestBlocksList(updatedList);

    // Check conflicts with existing scheduled lessons
    const conflicts = await checkRestBlockConflicts(teacherId, updatedList);
    setRestConflictsList(conflicts);

    if (conflicts.length > 0) {
      toast.warning("Horário de descanso adicionado, mas entra em conflito com aulas agendadas.");
    } else {
      toast.success(`${newBlocks.length} horário(s) de descanso adicionado(s)!`);
    }
  };

  const handleDeleteRestBlock = (blockId: string) => {
    const updated = restBlocksList.filter((b) => b.id !== blockId);
    setRestBlocksList(updated);
    toast.success("Horário de descanso removido.");
  };

  const handleSaveRestBlocksSubmit = async () => {
    setIsSavingRestBlocks(true);
    restSave.start();
    try {
      const res = await saveTeacherRestBlocks(teacherId, restBlocksList);
      if (res.success) {
        restSave.succeed();
        if (onSaved) onSaved();
      } else {
        restSave.fail(toUserMessage(res.error, i18nT("errors.saveAvailability", currentLanguage())));
      }
    } catch (err) {
      restSave.fail(i18nT("errors.saveAvailability", currentLanguage()));
    } finally {
      setIsSavingRestBlocks(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-full max-w-2xl sm:max-w-3xl lg:max-w-4xl max-h-[90vh] rounded-2xl p-6 sm:p-8 bg-card border-border shadow-xl flex flex-col">
        {/* Header */}
        <DialogHeader className="pb-4 border-b border-border/60 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-xl bg-[#163020] text-[#F4EBE1]">
              <Clock className="w-6 h-6" />
            </div>
            <div>
              <DialogTitle className="text-xl sm:text-2xl font-bold text-foreground font-display">
                {t("calendar.settingsAvailability")}
              </DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">
                {t("calendar.subtitle")}
              </DialogDescription>
            </div>
          </div>

          {/* Tab Switcher */}
          <div className="flex items-center gap-2.5 pt-5 flex-wrap">
            <button
              type="button"
              onClick={() => setActiveTab("working_hours")}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold transition-all cursor-pointer ${
                activeTab === "working_hours"
                  ? "bg-[#163020] text-[#F4EBE1] shadow-xs"
                  : "bg-muted text-muted-foreground hover:bg-muted/80"
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{t("calendar.workingHours")}</span>
              {selectedWeekdays.size > 0 && (
                <Badge variant="outline" className="text-[0.625rem] bg-white/10 text-white border-white/20 px-1.5 py-0">
                  {selectedWeekdays.size}
                </Badge>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("rest_blocks")}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold transition-all cursor-pointer ${
                activeTab === "rest_blocks"
                  ? "bg-[#163020] text-[#F4EBE1] shadow-xs"
                  : "bg-muted text-muted-foreground hover:bg-muted/80"
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{t("calendar.restBlocks")}</span>
              {restBlocksList.length > 0 && (
                <Badge variant="outline" className="text-[0.625rem] bg-white/10 text-white border-white/20 px-1.5 py-0">
                  {restBlocksList.length}
                </Badge>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("days_off")}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold transition-all cursor-pointer ${
                activeTab === "days_off"
                  ? "bg-[#163020] text-[#F4EBE1] shadow-xs"
                  : "bg-muted text-muted-foreground hover:bg-muted/80"
              }`}
            >
              <CalendarOff className="w-3.5 h-3.5" />
              <span>{t("calendar.daysOff")}</span>
              {timeOffList.length > 0 && (
                <Badge variant="outline" className="text-[0.625rem] bg-white/10 text-white border-white/20 px-1.5 py-0">
                  {timeOffList.length}
                </Badge>
              )}
            </button>
          </div>
        </DialogHeader>

        {/* Scrollable Content Container */}
        <div className="flex-1 overflow-y-auto py-6 space-y-7 scrollbar-thin">
          {/* TAB 1: HORÁRIOS DE TRABALHO */}
          {activeTab === "working_hours" && (
            <div className="space-y-6">
              {/* Conflict Warning Banner */}
              {conflictsList.length > 0 && (
                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 text-sm space-y-2">
                  <div className="flex items-center gap-2 font-bold">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>{t("availabilityUi.workingConflict")}</span>
                  </div>
                  <ul className="list-disc list-inside space-y-1.5 text-xs text-amber-800 dark:text-amber-300">
                    {conflictsList.map((c, idx) => (
                      <li key={idx}>
                        <strong>{c.studentName}</strong> — {c.weekday} às {c.startTime}
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground italic">
                    {t("availabilityUi.workingConflictHelp")}
                  </p>
                </div>
              )}

              {/* 1. Weekday Buttons Selector */}
              <div className="space-y-3">
                <Label className="text-sm font-bold text-foreground block">
                  {t("availabilityUi.workingDaysQuestion")}
                </Label>
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
                  {WEEKDAYS_MAP.map((w) => {
                    const isSelected = selectedWeekdays.has(w.key);
                    return (
                      <button
                        key={w.key}
                        type="button"
                        onClick={() => toggleWeekday(w.key)}
                        className={`p-3 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-1 ${
                          isSelected
                            ? "bg-[#163020] text-[#F4EBE1] border-[#163020] font-bold shadow-xs"
                            : "bg-card text-muted-foreground hover:border-border border-border/60 font-medium"
                        }`}
                      >
                        <span className="text-sm font-bold">{formatWeekday(w.key, true)}</span>
                        {isSelected && <Check className="w-3 h-3 text-emerald-400" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Same vs Different Hours Toggle */}
              {selectedWeekdays.size > 0 && (
                <div className="space-y-4 pt-2 border-t border-border/60">
                  <Label className="text-sm font-bold text-foreground block">
                    {t("availabilityUi.sameHoursQuestion")}
                  </Label>

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setSameHours(true)}
                      className={`px-4 py-2.5 rounded-xl border text-sm font-bold transition-all cursor-pointer ${
                        sameHours
                          ? "bg-primary/10 text-primary border-primary"
                          : "bg-card text-muted-foreground border-border"
                      }`}
                    >
                      {t("availabilityUi.sameHours")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSameHours(false)}
                      className={`px-4 py-2.5 rounded-xl border text-sm font-bold transition-all cursor-pointer ${
                        !sameHours
                          ? "bg-primary/10 text-primary border-primary"
                          : "bg-card text-muted-foreground border-border"
                      }`}
                    >
                      {t("availabilityUi.differentHours")}
                    </button>
                  </div>

                  {/* Single Shared Hours */}
                  {sameHours ? (
                    <div className="p-4 rounded-xl bg-muted/30 border border-border/60 grid grid-cols-2 gap-4 max-w-md">
                      <div className="space-y-1.5">
                        <Label className="text-sm font-semibold text-muted-foreground">{t("availabilityUi.startTime")}</Label>
                        <Input
                          type="time"
                          value={sharedStartTime}
                          onChange={(e) => setSharedStartTime(e.target.value)}
                          className="h-10 text-sm font-mono bg-background border-border"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-sm font-semibold text-muted-foreground">{t("availabilityUi.endTime")}</Label>
                        <Input
                          type="time"
                          value={sharedEndTime}
                          onChange={(e) => setSharedEndTime(e.target.value)}
                          className="h-10 text-sm font-mono bg-background border-border"
                        />
                      </div>
                    </div>
                  ) : (
                    /* Different Hours per Weekday */
                    <div className="space-y-3 pt-1">
                      {WEEKDAYS_MAP.filter((w) => selectedWeekdays.has(w.key)).map((w) => {
                        const currentTimes = differentHoursMap[w.key] || { startTime: "08:00", endTime: "18:00" };
                        return (
                          <div
                            key={w.key}
                            className="p-3 rounded-xl bg-muted/30 border border-border/60 flex items-center justify-between gap-4 text-sm"
                          >
                            <span className="font-bold text-foreground w-28">{formatWeekday(w.key)}</span>
                            <div className="flex items-center gap-2">
                              <Input
                                type="time"
                                value={currentTimes.startTime}
                                onChange={(e) =>
                                  setDifferentHoursMap((prev) => ({
                                    ...prev,
                                    [w.key]: { ...currentTimes, startTime: e.target.value },
                                  }))
                                }
                                className="h-10 text-sm font-mono bg-background border-border w-28"
                              />
                              <span className="text-muted-foreground">{t("availabilityUi.until")}</span>
                              <Input
                                type="time"
                                value={currentTimes.endTime}
                                onChange={(e) =>
                                  setDifferentHoursMap((prev) => ({
                                    ...prev,
                                    [w.key]: { ...currentTimes, endTime: e.target.value },
                                  }))
                                }
                                className="h-10 text-sm font-mono bg-background border-border w-28"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: HORÁRIOS DE DESCANSO */}
          {activeTab === "rest_blocks" && (
            <div className="space-y-6">
              {/* Conflict Warning Banner for Rest Blocks */}
              {restConflictsList.length > 0 && (
                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 text-sm space-y-2">
                  <div className="flex items-center gap-2 font-bold">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>{t("availabilityUi.restConflict")}</span>
                  </div>
                  <ul className="list-disc list-inside space-y-1.5 text-xs text-amber-800 dark:text-amber-300">
                    {restConflictsList.map((c, idx) => (
                      <li key={idx}>
                        <strong>{c.targetName}</strong> — {c.weekday} ({c.timeRange}) com descanso "{c.restLabel}"
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground italic">
                    {t("availabilityUi.restConflictHelp")}
                  </p>
                </div>
              )}

              {/* Supporting Text */}
              <div className="p-3.5 rounded-xl bg-muted/40 border border-border/60 text-sm text-muted-foreground leading-relaxed">
                <p className="font-semibold text-foreground mb-1">{t("availabilityUi.recurringRest")}</p>
                {t("availabilityUi.recurringRestHelp")}
              </div>

              {/* Quick Presets */}
              <div className="space-y-2">
                <Label className="text-sm font-bold text-foreground block">{t("availabilityUi.quickSuggestions")}</Label>
                <div className="flex items-center gap-2 flex-wrap">
                  {[
                    { label: "Almoço", startTime: "12:00", endTime: "13:30" },
                    { label: "Pausa", startTime: "15:00", endTime: "15:30" },
                    { label: "Deslocamento", startTime: "17:00", endTime: "17:30" },
                    { label: "Estudo", startTime: "08:00", endTime: "09:00" },
                    { label: "Horário pessoal", startTime: "18:00", endTime: "19:00" },
                  ].map((preset, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleApplyPreset(preset)}
                      className="px-3 py-1.5 rounded-lg border border-border/80 bg-card hover:bg-secondary text-sm font-medium text-foreground transition-colors cursor-pointer"
                    >
                      {preset.label} ({preset.startTime}–{preset.endTime})
                    </button>
                  ))}
                </div>
              </div>

              {/* Weekday Selection for Rest Block */}
              <div className="space-y-2">
                <Label className="text-sm font-bold text-foreground block">{t("availabilityUi.applyWeekdays")}</Label>
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
                  {WEEKDAYS_MAP.map((w) => {
                    const isSelected = restSelectedWeekdays.has(w.key);
                    return (
                      <button
                        key={w.key}
                        type="button"
                        onClick={() => toggleRestWeekday(w.key)}
                        className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                          isSelected
                            ? "bg-[#163020] text-[#F4EBE1] border-[#163020] font-bold shadow-xs"
                            : "bg-card text-muted-foreground hover:border-border border-border/60 font-medium"
                        }`}
                      >
                        <span className="text-sm font-bold">{formatWeekday(w.key, true)}</span>
                        {isSelected && <Check className="w-3 h-3 text-emerald-400" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Rest Block Form Inputs */}
              <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                  <div className="space-y-1">
                    <Label className="text-sm font-semibold text-foreground block">{t("availabilityUi.startTime")}</Label>
                    <Input
                      type="time"
                      value={restStartTime}
                      onChange={(e) => setRestStartTime(e.target.value)}
                      className="h-10 text-sm font-mono bg-background border-border"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-sm font-semibold text-foreground block">{t("availabilityUi.endTime")}</Label>
                    <Input
                      type="time"
                      value={restEndTime}
                      onChange={(e) => setRestEndTime(e.target.value)}
                      className="h-10 text-sm font-mono bg-background border-border"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-sm font-semibold text-foreground block">{t("availabilityUi.reason")}</Label>
                    <Input
                      type="text"
                      placeholder={t("availabilityUi.reasonPlaceholder")}
                      value={restLabel}
                      onChange={(e) => setRestLabel(e.target.value)}
                      className="h-10 text-sm bg-background border-border"
                    />
                  </div>
                </div>

                <Button
                  type="button"
                  onClick={handleAddRestBlocks}
                  className="w-full h-10 rounded-xl bg-secondary text-secondary-foreground hover:bg-secondary/80 font-bold text-sm cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  {t("availabilityUi.addRest")}
                </Button>
              </div>

              {/* Configured Rest Blocks List */}
              <div className="space-y-3 pt-2 border-t border-border/60">
                <div className="flex items-center justify-between">
                  <Label className="text-sm font-bold text-foreground">
                    {t("availabilityUi.configuredRest")} ({restBlocksList.length}):
                  </Label>
                </div>

                {restBlocksList.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-border/70 text-center text-sm text-muted-foreground">
                    {t("availabilityUi.noRest")}
                  </div>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {WEEKDAYS_MAP.map((w) => {
                      const dayBlocks = restBlocksList.filter((b) => b.day.toLowerCase() === w.key.toLowerCase());
                      if (dayBlocks.length === 0) return null;
                      return (
                        <div key={w.key} className="p-3 rounded-xl border border-border/60 bg-card space-y-2">
                          <span className="text-sm font-bold text-primary block">{formatWeekday(w.key)}</span>
                          <div className="space-y-1.5">
                            {dayBlocks.map((b) => (
                              <div
                                key={b.id}
                                className="flex items-center justify-between p-2 rounded-lg bg-muted/40 text-sm"
                              >
                                <div className="flex items-center gap-2">
                                  <Badge variant="outline" className="text-xs font-mono bg-background">
                                    {b.startTime}–{b.endTime}
                                  </Badge>
                                  <span className="font-medium text-foreground">{b.label || "Descanso"}</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteRestBlock(b.id)}
                                  className="text-muted-foreground hover:text-destructive transition-colors p-1 cursor-pointer"
                                  title="Remover este horário de descanso"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: DIAS SEM AULA */}
          {activeTab === "days_off" && (
            <div className="space-y-6">
              {/* Range hint + current selection */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground">
                  Clique em uma data para o <strong>início</strong> e em outra para o <strong>fim</strong> do período. Um único clique registra um dia isolado.
                </p>
                {rangeStart && (
                  <button
                    type="button"
                    onClick={() => {
                      clearRangeSelection();
                      setEditingRecordId(null);
                    }}
                    className="px-3 py-1.5 rounded-lg text-sm font-semibold border border-border bg-card text-muted-foreground hover:bg-muted transition-all cursor-pointer"
                  >
                    Limpar seleção
                  </button>
                )}
              </div>

              {rangeStart && (
                <div className="px-3 py-2 rounded-xl bg-[#163020]/5 border border-[#163020]/20 text-sm font-semibold text-foreground">
                  {rangeEnd && rangeEnd !== rangeStart
                    ? `Período selecionado: ${formatBr(rangeStart)} → ${formatBr(rangeEnd)} (${rangeDayCount} dias)`
                    : rangeEnd
                      ? `Dia selecionado: ${formatBr(rangeStart)}`
                      : `Início em ${formatBr(rangeStart)} — clique na data final ou salve para registrar apenas este dia.`}
                </div>
              )}

              {/* Range Calendar */}
              <div className="p-4 rounded-xl bg-muted/20 border border-border/60 space-y-3">
                <div className="flex items-center justify-between text-sm">
                  <button
                    type="button"
                    onClick={() => {
                      if (pickerMonth === 0) {
                        setPickerMonth(11);
                        setPickerYear((y) => y - 1);
                      } else setPickerMonth((m) => m - 1);
                    }}
                    className="p-1 rounded hover:bg-muted text-muted-foreground cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="font-bold text-foreground">
                    {new Date(pickerYear, pickerMonth).toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (pickerMonth === 11) {
                        setPickerMonth(0);
                        setPickerYear((y) => y + 1);
                      } else setPickerMonth((m) => m + 1);
                    }}
                    className="p-1 rounded hover:bg-muted text-muted-foreground cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-7 text-center text-[0.6875rem] font-bold text-muted-foreground py-1">
                  {WEEKDAYS_MAP.slice().sort((a, b) => ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"].indexOf(a.key) - ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"].indexOf(b.key)).map((weekday) => <span key={weekday.key}>{formatWeekday(weekday.key, true)}</span>)}
                </div>

                <div className="grid grid-cols-7 gap-1 text-center" onMouseLeave={() => setHoverDate("")}>
                  {monthDaysGrid.map((item, idx) => {
                    if (!item.isCurrentMonth) return <div key={idx} className="h-9" />;
                    const { start, end } = effectiveRange;
                    const inRange = !!start && item.dateStr >= start && item.dateStr <= end;
                    const isEdge = item.dateStr === start || item.dateStr === end;
                    const hasExisting = existingTimeOffDatesSet.has(item.dateStr);

                    return (
                      <button
                        key={item.dateStr}
                        type="button"
                        onClick={() => handleRangeDateClick(item.dateStr)}
                        onMouseEnter={() => setHoverDate(item.dateStr)}
                        className={`h-9 rounded-lg text-sm font-semibold transition-all relative cursor-pointer ${
                          inRange && isEdge
                            ? "bg-[#163020] text-[#F4EBE1] font-bold shadow-2xs"
                            : inRange
                              ? "bg-[#163020]/20 text-foreground border border-[#163020]/30"
                              : "bg-card hover:bg-muted/80 border border-border/40 text-foreground"
                        }`}
                      >
                        {item.dayNum}
                        {hasExisting && !inRange && (
                          <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-amber-500" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional Category and Title */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <div className="space-y-1.5">
                  <Label className="text-sm font-semibold text-muted-foreground">{t("availabilityUi.optionalCategory")}</Label>
                  <select
                    value={timeOffCategory}
                    onChange={(e) => setTimeOffCategory(e.target.value as any)}
                    className="w-full h-10 rounded-lg border border-border bg-background px-3 text-sm"
                  >
                    <option value="Férias">{t("availabilityUi.vacation")}</option>
                    <option value="Feriado">{t("availabilityUi.holiday")}</option>
                    <option value="Recesso">{t("availabilityUi.break")}</option>
                    <option value="Viagem">{t("availabilityUi.trip")}</option>
                    <option value="Compromisso Pessoal">{t("availabilityUi.personalCommitment")}</option>
                    <option value="Nenhuma">{t("availabilityUi.none")}</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-sm font-semibold text-muted-foreground">{t("availabilityUi.optionalName")}</Label>
                  <Input
                    type="text"
                    placeholder={t("availabilityUi.namePlaceholder")}
                    value={timeOffTitle}
                    onChange={(e) => setTimeOffTitle(e.target.value)}
                    className="h-10 text-sm bg-background border-border"
                  />
                </div>
              </div>

              {/* Registered Time-Off Table */}
              <div className="space-y-3 pt-4 border-t border-border/60">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-sm text-foreground">{t("availabilityUi.registeredDays")} ({timeOffList.length})</h4>
                  {selectedRecordIds.size > 0 && (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={handleDeleteDaysOffBatch}
                      className="h-8 text-sm gap-1"
                    >
                      <Trash2 className="w-3 h-3" /> {t("availabilityUi.deleteSelected")} ({selectedRecordIds.size})
                    </Button>
                  )}
                </div>

                {filteredDaysOffRecords.length === 0 ? (
                  <p className="text-sm text-muted-foreground italic text-center py-4">{t("availabilityUi.noDaysFound")}</p>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto scrollbar-thin">
                    {filteredDaysOffRecords.map((item) => (
                      <div
                        key={item.id}
                        className={`p-2.5 rounded-xl border bg-card flex items-center justify-between text-sm ${
                          editingRecordId === item.id ? "border-[#163020]/60 ring-1 ring-[#163020]/20" : "border-border/60"
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={selectedRecordIds.has(item.id)}
                            onChange={(e) => {
                              setSelectedRecordIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(item.id);
                                else next.delete(item.id);
                                return next;
                              });
                            }}
                            className="rounded border-border"
                          />
                          <span className="font-bold text-foreground">{item.startDate === item.endDate ? item.startDate.split("-").reverse().join("/") : `${item.startDate.split("-").reverse().join("/")} → ${item.endDate.split("-").reverse().join("/")}`}</span>
                          <Badge variant="outline" className="text-xs font-semibold bg-muted">
                            {item.type}
                          </Badge>
                          {item.title && <span className="text-muted-foreground">({item.title})</span>}
                        </div>
                        <button
                          type="button"
                          onClick={() => loadExistingPeriod(item)}
                          className="px-2.5 py-1 rounded-lg text-sm font-semibold border border-border text-muted-foreground hover:bg-muted transition-colors cursor-pointer"
                          title={t("availabilityUi.showOnCalendar")}
                        >
                          {t("availabilityUi.viewOnCalendar")}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <DialogFooter className="pt-4 border-t border-border/60 shrink-0 gap-2">
          <Button type="button" variant="outline" onClick={onClose} className="h-10 text-sm">
            {t("settingsUi.close")}
          </Button>

          {activeTab === "working_hours" ? (
            <SaveErrorMessage message={hoursSave.errorMessage} />
          ) : activeTab === "rest_blocks" ? (
            <SaveErrorMessage message={restSave.errorMessage} />
          ) : null}
          {activeTab === "working_hours" ? (
            <Button
              type="button"
              onClick={handleSaveWorkingHours}
              disabled={isSavingHours}
              className="h-10 text-sm font-bold gap-1.5 bg-[#163020] text-[#F4EBE1] hover:bg-[#163020]/90"
            >
              <SaveButtonLabel status={hoursSave.status} label={t("availabilityUi.saveWorkingHours")} icon={<Save className="w-3.5 h-3.5 text-emerald-400" />} />
            </Button>
          ) : activeTab === "rest_blocks" ? (
            <Button
              type="button"
              onClick={handleSaveRestBlocksSubmit}
              disabled={isSavingRestBlocks}
              className="h-10 text-sm font-bold gap-1.5 bg-[#163020] text-[#F4EBE1] hover:bg-[#163020]/90"
            >
              <SaveButtonLabel status={restSave.status} label="Salvar horários de descanso" icon={<Save className="w-3.5 h-3.5 text-emerald-400" />} />
            </Button>
          ) : (
            <Button
              type="button"
              onClick={handleSaveDaysOff}
              disabled={isSavingDaysOff}
              className="h-10 text-sm font-bold gap-1.5 bg-[#163020] text-[#F4EBE1] hover:bg-[#163020]/90"
            >
              <Plus className="w-3.5 h-3.5 text-emerald-400" />
              {isSavingDaysOff ? "Salvando..." : "Adicionar dias sem aula"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import { createFileRoute, useBlocker, useNavigate } from "@tanstack/react-router";
import { AccountSecurityCard } from "@/components/account/AccountSecurityCard";
import { useState, useEffect } from "react";
import { UnsavedChangesDialog } from "@/components/bloom/UnsavedChangesDialog";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { useTeacherLanguages, CANONICAL_LANGUAGES } from "@/hooks/use-teacher-languages";
import { customLanguages } from "@/lib/teacher-languages";
import { toast } from "sonner";
import { useSaveFeedback } from "@/hooks/use-save-feedback";
import { SaveButtonLabel, SaveErrorMessage } from "@/components/bloom/SaveFeedback";
import { TeachingOptionsSettings } from "@/components/bloom/TeachingOptionsSettings";
import {
  Settings,
  Clock,
  CheckCircle2,
  Sliders,
  Shield,
  RefreshCw,
  Save,
  Bell,
  User,
  Globe,
  Check,
  AlertCircle,
  Workflow,
  BookOpen,
} from "lucide-react";
import { PageHeader } from "@/components/bloom/PageHeader";
import { PanelCard } from "@/components/bloom/PanelCard";
import { WellbeingRemindersSettings } from "@/components/bloom/WellbeingRemindersSettings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AutomationSettings,
  getOrCreateAutomationSettings,
  saveAutomationSettings,
} from "@/lib/automation-engine";

const SETTINGS_TABS = ["automations", "profile", "teaching"] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

export const Route = createFileRoute("/_app/settings")({
  // ?tab keeps the open tab across a refresh and makes it linkable (default: automations).
  validateSearch: (search: Record<string, unknown>): { tab?: Exclude<SettingsTab, "automations"> } =>
    search.tab === "profile" || search.tab === "teaching" ? { tab: search.tab } : {},
  head: () => ({
    meta: [
      { title: "Settings · Bloom" },
      { name: "description", content: "Manage your Bloom workspace and internal automation preferences." },
      { property: "og:title", content: "Settings · Bloom" },
      { property: "og:description", content: "Manage your Bloom workspace and internal automation preferences." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const automationSave = useSaveFeedback();
  const { tab: requestedTab } = Route.useSearch();
  const navigate = useNavigate();
  const [tab, setTab] = useState<string>(() => requestedTab ?? "automations");
  // URL → tab (refresh, links, back/forward); tab → URL (in place), only when the tab itself changes.
  useEffect(() => {
    setTab(requestedTab ?? "automations");
  }, [requestedTab]);
  useEffect(() => {
    if ((requestedTab ?? "automations") === tab) return;
    void navigate({ to: "/settings", search: tab === "automations" ? {} : { tab: tab as Exclude<SettingsTab, "automations"> }, replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally tab-driven only
  }, [tab]);
  const [teachingDirty, setTeachingDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  const blocker = useBlocker({ shouldBlockFn: () => teachingDirty, enableBeforeUnload: () => teachingDirty, withResolver: true });
  const changeTab = (next: string) => {
    if (tab === "teaching" && next !== "teaching" && teachingDirty) setPendingTab(next);
    else setTab(next);
  };

  const [automationSettings, setAutomationSettings] = useState<AutomationSettings>({
    teacher_id: user?.id || "",
    lead_followup_delay_days: 1,
    proposal_followup_delay_days: 2,
    trial_confirmation_lead_hours: 24,
    inactivity_period_days: 7,
    auto_stage_transitions_enabled: true,
    auto_task_creation_enabled: true,
  });

  const loadSettings = async () => {
    if (!user?.id) return;
    setLoading(true);
    const data = await getOrCreateAutomationSettings(user.id);
    setAutomationSettings(data);
    setLoading(false);
  };

  useEffect(() => {
    loadSettings();
  }, [user?.id]);

  const handleSaveAutomationSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) return;

    setSaving(true);
    automationSave.start();
    const res = await saveAutomationSettings(user.id, automationSettings);
    setSaving(false);

    if (res.success) {
      automationSave.succeed();
    } else {
      console.error("[Settings] Save error:", res.error);
      automationSave.fail(t("settings.saveError"));
    }
  };

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        eyebrow={t("settings.title")}
        title={t("settings.title")}
        description={t("settings.subtitle")}
      />

      <Tabs value={tab} onValueChange={changeTab} className="space-y-6">
        <TabsList className="bg-card border border-border p-1 rounded-xl h-auto flex-wrap justify-start gap-1">
          <TabsTrigger value="automations" className="gap-2 text-xs font-semibold">
            <Workflow className="w-4 h-4 text-primary" /> {t("settings.tabAutomations")}
          </TabsTrigger>
          <TabsTrigger value="profile" className="gap-2 text-xs font-semibold">
            <User className="w-4 h-4" /> {t("settings.tabProfilePreferences")}
          </TabsTrigger>
          <TabsTrigger value="teaching" className="gap-2 text-xs font-semibold">
            <BookOpen className="w-4 h-4" /> {t("teachingOptions.title")}
          </TabsTrigger>
        </TabsList>

        {/* AUTOMATION SETTINGS TAB */}
        <TabsContent value="automations">
          <form onSubmit={handleSaveAutomationSettings} className="space-y-6">
            <PanelCard
              title={t("settings.automationRulesTitle")}
              description={t("settings.automationRulesSubtitle")}
            >
              {loading ? (
                <div className="py-8 text-center text-sm text-muted-foreground flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-primary" /> {t("settingsUi.loading")}
                </div>
              ) : (
                <div className="space-y-6 pt-2">
                  {/* Toggles */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pb-4 border-b border-border">
                    <div className="flex items-center justify-between p-4 rounded-xl border border-border bg-card">
                      <div className="space-y-0.5">
                        <Label className="text-sm font-semibold">{t("settings.autoStageTitle")}</Label>
                        <p className="text-xs text-muted-foreground">
                          {t("settings.autoStageSubtitle")}
                        </p>
                      </div>
                      <Switch
                        checked={automationSettings.auto_stage_transitions_enabled}
                        onCheckedChange={(val) =>
                          setAutomationSettings({ ...automationSettings, auto_stage_transitions_enabled: val })
                        }
                      />
                    </div>

                    <div className="flex items-center justify-between p-4 rounded-xl border border-border bg-card">
                      <div className="space-y-0.5">
                        <Label className="text-sm font-semibold">{t("settings.autoTaskTitle")}</Label>
                        <p className="text-xs text-muted-foreground">
                          {t("settings.autoTaskSubtitle")}
                        </p>
                      </div>
                      <Switch
                        checked={automationSettings.auto_task_creation_enabled}
                        onCheckedChange={(val) =>
                          setAutomationSettings({ ...automationSettings, auto_task_creation_enabled: val })
                        }
                      />
                    </div>
                  </div>

                  {/* Delay Configuration Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="space-y-2">
                      <Label htmlFor="lead_delay">{t("settingsUi.leadDelay")}</Label>
                      <Input
                        id="lead_delay"
                        type="number"
                        min={1}
                        max={30}
                        value={automationSettings.lead_followup_delay_days}
                        onChange={(e) =>
                          setAutomationSettings({
                            ...automationSettings,
                            lead_followup_delay_days: parseInt(e.target.value) || 1,
                          })
                        }
                      />
                      <p className="text-xs text-muted-foreground">
                        {t("settingsUi.leadDelayHelp")}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="proposal_delay">{t("settingsUi.proposalDelay")}</Label>
                      <Input
                        id="proposal_delay"
                        type="number"
                        min={1}
                        max={30}
                        value={automationSettings.proposal_followup_delay_days}
                        onChange={(e) =>
                          setAutomationSettings({
                            ...automationSettings,
                            proposal_followup_delay_days: parseInt(e.target.value) || 2,
                          })
                        }
                      />
                      <p className="text-xs text-muted-foreground">
                        {t("settingsUi.proposalDelayHelp")}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="trial_hours">{t("settingsUi.trialConfirmationLead")}</Label>
                      <Input
                        id="trial_hours"
                        type="number"
                        min={1}
                        max={72}
                        value={automationSettings.trial_confirmation_lead_hours}
                        onChange={(e) =>
                          setAutomationSettings({
                            ...automationSettings,
                            trial_confirmation_lead_hours: parseInt(e.target.value) || 24,
                          })
                        }
                      />
                      <p className="text-xs text-muted-foreground">
                        {t("settingsUi.trialConfirmationHelp")}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="inactivity_days">{t("settingsUi.inactivityPeriod")}</Label>
                      <Input
                        id="inactivity_days"
                        type="number"
                        min={1}
                        max={60}
                        value={automationSettings.inactivity_period_days}
                        onChange={(e) =>
                          setAutomationSettings({
                            ...automationSettings,
                            inactivity_period_days: parseInt(e.target.value) || 7,
                          })
                        }
                      />
                      <p className="text-xs text-muted-foreground">
                        {t("settingsUi.inactivityHelp")}
                      </p>
                    </div>
                  </div>

                  <div className="pt-4 flex items-center justify-end gap-3">
                    <SaveErrorMessage message={automationSave.errorMessage} />
                    <Button type="submit" disabled={saving} className="gap-2 shadow-sm">
                      <SaveButtonLabel status={automationSave.status} label={t("settingsUi.saveAutomation")} icon={<Save className="w-4 h-4" />} />
                    </Button>
                  </div>
                </div>
              )}
            </PanelCard>
          </form>
        </TabsContent>

        <TabsContent value="teaching">
          <TeachingOptionsSettings onDirtyChange={setTeachingDirty} />
        </TabsContent>

        {/* PROFILE TAB / TEACHING LANGUAGES MANAGER & PLATFORM LANGUAGE */}
        <TabsContent value="profile" className="space-y-6">
          <PlatformLanguageManager />
          <TeachingLanguagesManager />
          <WellbeingRemindersSettings teacherId={user?.id} />
          <AccountSecurityCard />

          <PanelCard title={t("settingsUi.teacherProfile")} description={t("settingsUi.teacherProfileDescription")}>
            <div className="space-y-4 text-sm text-muted-foreground">
              <p>{t("settingsUi.teacherId")}: <code className="text-card-foreground font-mono bg-muted px-2 py-0.5 rounded">{user?.id || t("settingsUi.connected")}</code></p>
              <p>{t("globalUi.email")}: <span className="font-semibold text-card-foreground">{user?.email || "—"}</span></p>
            </div>
          </PanelCard>
        </TabsContent>
      </Tabs>
      <UnsavedChangesDialog
        open={pendingTab !== null || blocker.status === "blocked"}
        onKeepEditing={() => {
          setPendingTab(null);
          if (blocker.status === "blocked") blocker.reset();
          revealTeachingOptionsSave();
        }}
        onLeave={() => {
          setTeachingDirty(false);
          if (blocker.status === "blocked") blocker.proceed();
          if (pendingTab) { setTab(pendingTab); setPendingTab(null); }
        }}
      />
    </div>
  );
}

function revealTeachingOptionsSave() {
  window.setTimeout(() => {
    const button = document.getElementById("teaching-options-save");
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const margin = 24;
    if (rect.top >= margin && rect.bottom <= window.innerHeight - margin) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    button.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
  }, 80);
}

function PlatformLanguageManager() {
  const { lang, setLang, t } = useLanguage();

  return (
    <PanelCard
      title={t("settingsUi.platformLanguage")}
      description={t("settingsUi.platformLanguageDescription")}
    >
      <div className="flex flex-wrap items-center gap-4 pt-1">
        <button
          type="button"
          onClick={() => setLang("pt")}
          className={`flex items-center gap-2.5 px-4 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
            lang === "pt"
              ? "bg-[#163020] text-[#F4EBE1] border-[#163020] shadow-sm"
              : "bg-card text-stone-700 hover:bg-secondary/40 border-border"
          }`}
        >
          <span className="text-base">🇧🇷</span>
          <span>{t("settingsUi.portugueseBrazil")}</span>
          {lang === "pt" && <Check className="h-4 w-4 text-emerald-400" />}
        </button>

        <button
          type="button"
          onClick={() => setLang("en")}
          className={`flex items-center gap-2.5 px-4 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
            lang === "en"
              ? "bg-[#163020] text-[#F4EBE1] border-[#163020] shadow-sm"
              : "bg-card text-stone-700 hover:bg-secondary/40 border-border"
          }`}
        >
          <span className="text-base">🇺🇸</span>
          <span>{t("settingsUi.englishUS")}</span>
          {lang === "en" && <Check className="h-4 w-4 text-emerald-400" />}
        </button>
      </div>
    </PanelCard>
  );
}

function TeachingLanguagesManager() {
  const { languages, formatLanguageLabel, updateTeacherLanguages, checkLanguageInUse } = useTeacherLanguages();
  const { lang, t } = useLanguage();
  const [selectedLangs, setSelectedLangs] = useState<string[]>([]);
  const [warningLang, setWarningLang] = useState<{ id: string; details: string[] } | null>(null);

  useEffect(() => {
    setSelectedLangs(languages);
  }, [languages]);

  const handleToggleLanguage = async (langId: string) => {
    if (selectedLangs.includes(langId)) {
      // Removing a language — check if in use
      const usage = await checkLanguageInUse(langId);
      if (usage.inUse) {
        setWarningLang({ id: langId, details: usage.details });
        return;
      }
      const updated = selectedLangs.filter((l) => l !== langId);
      setSelectedLangs(updated);
      await updateTeacherLanguages(updated);
    } else {
      // Adding a language
      const updated = [...selectedLangs, langId];
      setSelectedLangs(updated);
      await updateTeacherLanguages(updated);
    }
  };

  const handleConfirmRemoval = async () => {
    if (!warningLang) return;
    const updated = selectedLangs.filter((l) => l !== warningLang.id);
    setSelectedLangs(updated);
    setWarningLang(null);
    await updateTeacherLanguages(updated);
  };

  return (
    <div className="space-y-4">
      <PanelCard
        title={t("settingsUi.teachingLanguages")}
        description={t("settingsUi.teachingLanguagesDescription")}
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2.5 pt-1">
            {CANONICAL_LANGUAGES.map((opt) => {
              const isSelected = selectedLangs.includes(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleToggleLanguage(opt.id)}
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                    isSelected
                      ? "bg-[#163020] text-[#F4EBE1] border-[#163020] shadow-sm scale-[1.02]"
                      : "bg-card text-stone-700 hover:bg-secondary/40 border-border"
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span>{lang === "pt" ? opt.labelPt : opt.labelEn}</span>
                  {isSelected && <Check className="h-3.5 w-3.5 text-emerald-400" />}
                </button>
              );
            })}
            {/* Languages typed by the teacher (e.g. in the onboarding's "Outro"): same tags, removable here. */}
            {customLanguages(selectedLangs).map((custom) => (
              <button
                key={custom}
                type="button"
                onClick={() => handleToggleLanguage(custom)}
                className="flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border bg-[#163020] text-[#F4EBE1] border-[#163020] shadow-sm scale-[1.02]"
              >
                <Globe className="h-3.5 w-3.5" />
                <span>{custom}</span>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              </button>
            ))}
          </div>

          <p className="text-xs text-muted-foreground pt-2 border-t border-border">
            {t("settingsUi.selectedLanguagesHelp")}
          </p>
        </div>
      </PanelCard>

      {/* WARNING MODAL FOR IN-USE LANGUAGE REMOVAL */}
      {warningLang && (
        <Dialog open={true} onOpenChange={() => setWarningLang(null)}>
          <DialogContent className="max-w-md rounded-2xl p-6 text-center space-y-4">
            <DialogHeader>
              <div className="h-12 w-12 rounded-2xl bg-amber-100 text-amber-800 mx-auto flex items-center justify-center">
                <AlertCircle className="h-6 w-6 text-amber-800" />
              </div>
              <DialogTitle className="text-lg font-bold font-outfit text-stone-900 pt-2">
                {t("settingsUi.removeLanguageTitle")}
              </DialogTitle>
            </DialogHeader>

            <p className="text-sm text-stone-600 leading-relaxed font-medium">
              {t("settingsUi.removeLanguageDescription")}
            </p>

            {warningLang.details.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 font-semibold">
                {t("settingsUi.affectedRecords")}: {" "}
                {warningLang.details.join(", ")}
              </div>
            )}

            <div className="flex flex-col gap-2 pt-2">
              <Button
                type="button"
                onClick={() => setWarningLang(null)}
                className="w-full h-11 rounded-xl bg-[#163020] text-[#F4EBE1] hover:bg-[#1a3825] font-bold text-xs"
              >
                {t("settingsUi.keepLanguage")}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleConfirmRemoval}
                className="w-full h-11 rounded-xl border-stone-300 text-stone-700 hover:bg-stone-100 font-bold text-xs"
              >
                {t("settingsUi.removeAnyway")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

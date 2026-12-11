import { useState, useEffect } from "react";
import { useLanguage } from "@/hooks/use-language";
import {
  getStudentPaymentHistory,
  getStudentPackageHistory,
  getStudentFinancialTimeline,
  checkPackageExpirationAlerts,
  PaymentHistoryItem,
  PackageAgreementRecord,
  FinancialTimelineEvent,
  PackageRenewalAlert,
  StudentFinancialSummary,
  formatCentsToBRL,
} from "@/lib/finance-engine";
import { ManageChargesTable } from "@/components/bloom/ManageChargesTable";
import { useInvalidateFinanceData } from "@/hooks/use-finance-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Wallet,
  Clock,
  History,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  RefreshCw,
  Calendar,
  CreditCard,
  FileText,
  CheckCircle2,
  Package,
} from "lucide-react";

interface StudentFinancialDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  teacherId: string;
  studentId: string;
  studentName: string;
  financialSummary?: StudentFinancialSummary | null;
  onOpenRenewalModal: () => void;
}

export function StudentFinancialDrawer({
  isOpen,
  onClose,
  teacherId,
  studentId,
  studentName,
  financialSummary,
  onOpenRenewalModal,
}: StudentFinancialDrawerProps) {
  const { lang, t, formatStatus } = useLanguage();
  const [activeTab, setActiveTab] = useState<"charges" | "history" | "agreements" | "timeline">("charges");
  const [loading, setLoading] = useState<boolean>(true);
  const [payments, setPayments] = useState<PaymentHistoryItem[]>([]);
  const [agreements, setAgreements] = useState<PackageAgreementRecord[]>([]);
  const [timeline, setTimeline] = useState<FinancialTimelineEvent[]>([]);
  const [renewalAlert, setRenewalAlert] = useState<PackageRenewalAlert | null>(null);

  const invalidateFinance = useInvalidateFinanceData(teacherId);
  const handleChargesChanged = () => {
    invalidateFinance();
    loadData();
  };

  const loadData = async () => {
    if (!teacherId || !studentId) return;
    setLoading(true);
    try {
      const [payHist, pkgHist, timelineEvts, alerts] = await Promise.all([
        getStudentPaymentHistory(teacherId, studentId),
        getStudentPackageHistory(teacherId, studentId),
        getStudentFinancialTimeline(teacherId, studentId),
        checkPackageExpirationAlerts(teacherId, studentId),
      ]);

      setPayments(payHist);
      setAgreements(pkgHist);
      setTimeline(timelineEvts);
      setRenewalAlert(alerts.length > 0 ? alerts[0] : null);
    } catch (err) {
      console.error("[StudentFinancialDrawer] Error loading financial data:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadData();
    }
  }, [isOpen, teacherId, studentId]);

  const currentAgreement = agreements.find((a) => a.isCurrent) || agreements[0];
  const pastAgreements = agreements.filter((a) => !a.isCurrent);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto rounded-2xl p-0 border-border bg-card shadow-2xl">
        {/* Header */}
        <div className="bg-primary-soft text-foreground p-6 sticky top-0 z-10 border-b border-primary/10">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-card text-primary shadow-sm">
                <Wallet className="w-6 h-6" />
              </div>
              <div>
                <DialogTitle className="text-lg font-bold text-foreground">
                  {lang === "pt" ? "Histórico Financeiro" : "Financial History"} — {studentName}
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  {lang === "pt"
                    ? "Registro contínuo de pagamentos, pacotes contratados e linha do tempo financeira"
                    : "Continuous ledger of payments, package agreements, and financial timeline"}
                </DialogDescription>
              </div>
            </div>

            {renewalAlert && (
              <Button
                size="sm"
                onClick={() => {
                  onClose();
                  onOpenRenewalModal();
                }}
                className="bg-emerald-500 hover:bg-emerald-600 text-stone-950 text-xs font-bold gap-1.5 cursor-pointer shadow-md"
              >
                <RefreshCw className="w-3.5 h-3.5" /> {lang === "pt" ? "Renovar pacote" : "Renew package"}
              </Button>
            )}
          </div>

          {/* Renewal Alert Banner if applicable */}
          {renewalAlert && (
            <div className="mt-4 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>{renewalAlert.alertMessage}</span>
              </div>
              <button
                onClick={() => {
                  onClose();
                  onOpenRenewalModal();
                }}
                className="underline font-bold text-primary hover:text-primary/80 text-[0.6875rem] cursor-pointer shrink-0"
              >
                {lang === "pt" ? "Renovar agora →" : "Renew now →"}
              </button>
            </div>
          )}

          {/* Sub Navigation Tabs */}
          <div className="flex items-center gap-2 mt-5 border-t border-primary/15 pt-4 flex-wrap">
            <button
              onClick={() => setActiveTab("charges")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === "charges"
                  ? "bg-card text-primary shadow-sm"
                  : "text-foreground/70 hover:bg-card/60 hover:text-foreground"
              }`}
            >
              {lang === "pt" ? "Cobranças" : "Charges"}
            </button>

            <button
              onClick={() => setActiveTab("history")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === "history"
                  ? "bg-card text-primary shadow-sm"
                  : "text-foreground/70 hover:bg-card/60 hover:text-foreground"
              }`}
            >
              {lang === "pt" ? "Histórico de Pagamentos" : "Payment History"} ({payments.length})
            </button>

            <button
              onClick={() => setActiveTab("agreements")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === "agreements"
                  ? "bg-card text-primary shadow-sm"
                  : "text-foreground/70 hover:bg-card/60 hover:text-foreground"
              }`}
            >
              {lang === "pt" ? "Histórico de Pacotes" : "Package Agreements"} ({agreements.length})
            </button>

            <button
              onClick={() => setActiveTab("timeline")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === "timeline"
                  ? "bg-card text-primary shadow-sm"
                  : "text-foreground/70 hover:bg-card/60 hover:text-foreground"
              }`}
            >
              {lang === "pt" ? "Linha do Tempo" : "Financial Timeline"} ({timeline.length})
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-6 space-y-6">
          {activeTab === "charges" ? (
            <ManageChargesTable teacherId={teacherId} studentId={studentId} lang={lang} onChanged={handleChargesChanged} />
          ) : loading ? (
            <div className="py-12 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-primary" /> Carregando histórico financeiro...
            </div>
          ) : (
            <>
              {/* TAB 1: PAYMENT HISTORY PER STUDENT */}
              {activeTab === "history" && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="font-display text-sm font-bold text-foreground flex items-center gap-2">
                      <History className="w-4 h-4 text-emerald-600" />
                      Histórico de Pagamentos
                    </h4>
                    <span className="text-xs text-muted-foreground">
                      Dados históricos originais e preservados
                    </span>
                  </div>

                  {payments.length === 0 ? (
                    <div className="p-8 text-center border border-dashed rounded-xl text-xs text-muted-foreground">
                      Nenhum pagamento registrado para este aluno ainda.
                    </div>
                  ) : (
                    <div className="rounded-xl border border-border bg-card overflow-hidden divide-y divide-border/60">
                      {payments.map((pay) => (
                        <div
                          key={pay.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs hover:bg-muted/30 transition-colors"
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-foreground text-sm">
                                {pay.paymentDate.split("-").reverse().join("/")}
                              </span>
                              <Badge variant="outline" className="text-[0.625rem] font-bold text-stone-700 bg-stone-100 dark:bg-stone-800">
                                {pay.packageName}
                              </Badge>
                              {pay.installmentLabel && (
                                <Badge variant="secondary" className="text-[0.625rem] font-bold">
                                  {pay.installmentLabel}
                                </Badge>
                              )}
                            </div>

                            <p className="text-muted-foreground text-[0.6875rem]">
                              Ref: <strong className="text-stone-800 dark:text-stone-200">{pay.invoiceReference}</strong> • Período: {pay.billingPeriod} • Meio: <strong>{pay.paymentMethod}</strong>
                            </p>
                            {pay.notes && (
                              <p className="text-[0.625rem] italic text-stone-500">Nota: {pay.notes}</p>
                            )}
                          </div>

                          <div className="flex items-center gap-3 self-end sm:self-center">
                            <span className="font-extrabold text-sm text-foreground">
                              {pay.amountFormatted}
                            </span>
                            <Badge className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[0.625rem]">
                              {pay.status}
                            </Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: PACKAGE AGREEMENTS HISTORY */}
              {activeTab === "agreements" && (
                <div className="space-y-6">
                  {/* PACOTE ATUAL */}
                  {currentAgreement && (
                    <div className="space-y-3">
                      <h4 className="text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider flex items-center gap-2">
                        <Package className="w-4 h-4 text-emerald-600" />
                        {t("auditUi.currentPackage")}
                      </h4>

                      <div className="p-5 rounded-2xl border-2 border-emerald-600/40 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-3 shadow-sm">
                        <div className="flex items-center justify-between">
                          <div className="space-y-0.5">
                            <span className="text-base font-extrabold text-foreground">
                              {currentAgreement.packageName}
                            </span>
                            <p className="text-xs text-muted-foreground">
                              {t("auditUi.term")}: {currentAgreement.startedAt.split("-").reverse().join("/")} {t("auditUi.until")} {currentAgreement.endedAt ? currentAgreement.endedAt.split("-").reverse().join("/") : t("auditUi.ongoing")}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge variant="outline" className="bg-emerald-100 text-emerald-800 border-emerald-300 font-bold text-xs">
                              {currentAgreement.statusLabel}
                            </Badge>
                            <Badge variant="secondary" className="font-bold text-xs">
                              {currentAgreement.changeTypeLabel}
                            </Badge>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-2 border-t border-emerald-200/60 dark:border-emerald-900/40">
                          <div>
                             <span className="text-muted-foreground block">{currentAgreement.billingModel === "monthly" ? t("auditUi.monthlyFee") : t("auditUi.value")}</span>
                             <strong className="text-foreground">{currentAgreement.agreementValueLabel}</strong>
                          </div>
                          <div>
                             <span className="text-muted-foreground block">{t("auditUi.terms")}</span>
                             <strong className="text-foreground">{currentAgreement.paymentTermsLabel}</strong>
                          </div>
                          <div>
                            <span className="text-muted-foreground block">{t("auditUi.progress")}</span>
                            <strong className="text-emerald-700 dark:text-emerald-400">
                              {currentAgreement.progressLabel}
                            </strong>
                          </div>
                          <div>
                            <span className="text-muted-foreground block">{t("auditUi.payment")}</span>
                            <strong className="text-foreground">{formatStatus(currentAgreement.paymentMethod)}</strong>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* PACOTES ANTERIORES */}
                  <div className="space-y-3">
                    <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-2">
                      <History className="w-4 h-4 text-stone-500" />
                      {t("auditUi.previousPackages")}
                    </h4>

                    {pastAgreements.length === 0 ? (
                      <p className="text-xs text-muted-foreground italic py-2">
                        {t("auditUi.noPreviousAgreement")}
                      </p>
                    ) : (
                      <div className="space-y-3 divide-y divide-border/40">
                        {pastAgreements.map((past) => (
                          <div key={past.id} className="pt-3 space-y-2 text-xs">
                            <div className="flex items-center justify-between">
                              <div>
                                <span className="font-bold text-foreground text-sm">{past.packageName}</span>
                                <span className="text-muted-foreground text-[0.6875rem] block">
                                  {past.startedAt.split("-").reverse().join("/")} – {past.endedAt ? past.endedAt.split("-").reverse().join("/") : "Concluído"}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <Badge variant="outline" className="text-stone-600 bg-stone-100 dark:bg-stone-800 font-bold text-[0.625rem]">
                                  {past.statusLabel}
                                </Badge>
                                <Badge variant="secondary" className="text-[0.625rem] font-bold">
                                  {past.changeTypeLabel}
                                </Badge>
                              </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2 text-[0.6875rem] text-stone-700 dark:text-stone-300">
                              <div>
                                 Valor: <strong>{past.agreementValueLabel}</strong>
                              </div>
                              <div>
                                 Condição: <strong>{past.paymentTermsLabel}</strong>
                              </div>
                              <div>
                                Progresso: <strong>{past.progressLabel}</strong>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 3: FINANCIAL TIMELINE */}
              {activeTab === "timeline" && (
                <div className="space-y-4">
                  <h4 className="font-display text-sm font-bold text-foreground flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-emerald-600" />
                    Linha do Tempo Financeira
                  </h4>

                  {timeline.length === 0 ? (
                    <p className="text-xs text-muted-foreground italic text-center py-6">
                      Nenhum evento registrado na linha do tempo.
                    </p>
                  ) : (
                    <div className="relative pl-6 space-y-6 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-border">
                      {timeline.map((evt) => (
                        <div key={evt.id} className="relative group">
                          <div className="absolute -left-6 top-1 w-3 h-3 rounded-full border-2 border-emerald-600 bg-background group-hover:bg-emerald-600 transition-colors" />
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[0.6875rem] font-bold text-muted-foreground">
                                {evt.date.split("-").reverse().join("/")}
                              </span>
                              <span className="font-bold text-sm text-foreground">{evt.title}</span>
                              {evt.badgeText && (
                                <Badge variant={evt.badgeVariant || "outline"} className="text-[0.625rem] font-bold">
                                  {evt.badgeText}
                                </Badge>
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground">{evt.description}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

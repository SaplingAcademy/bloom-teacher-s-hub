import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useLanguage } from "@/hooks/use-language";
import { AccountSecurityCard } from "./AccountSecurityCard";
import { AccountDataSections } from "./AccountDataSections";

/**
 * /assinatura/conta: the account essentials a teacher keeps without paid access (change password,
 * export own data, delete account). It reuses the exact Meu Perfil cards, so rules and server checks
 * are the same; it shows nothing from the professional profile or other modules.
 */
export function BlockedAccountPage() {
  const { t } = useLanguage();
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 py-4">
      <Link
        to="/assinatura"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        {t("billingAccount.back")}
      </Link>
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold text-foreground">{t("billingAccount.title")}</h1>
        <p className="text-muted-foreground">{t("billingAccount.subtitle")}</p>
      </div>
      <AccountSecurityCard />
      <AccountDataSections />
    </div>
  );
}

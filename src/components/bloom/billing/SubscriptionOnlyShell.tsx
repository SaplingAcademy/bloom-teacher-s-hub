import type { ReactNode } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { LogOut, UserRound } from "lucide-react";
import { BloomMark } from "@/components/bloom/Logo";
import { useLanguage } from "@/hooks/use-language";
import { BLOCKED_ACCOUNT_PATH } from "@/lib/billing/access-gate";

/**
 * Standalone layout for teachers without a confirmed trial or subscription (my_access_gate =
 * subscription_required, or an unreadable gate). It never mounts the platform header, mega menu,
 * notifications, profile or module links: only the Bloom logo, the subscription content and the
 * account essentials (manage account = password/export/deletion, sign out).
 */
export function SubscriptionOnlyShell({ children, onSignOut }: { children: ReactNode; onSignOut: () => void }) {
  const { t } = useLanguage();
  const onAccountPage = useLocation({ select: (l) => l.pathname === BLOCKED_ACCOUNT_PATH });
  return (
    <div data-testid="subscription-only-shell" className="flex min-h-dvh w-full flex-col bg-background">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-4 sm:px-6 sm:py-5">
        <Link to="/assinatura" className="flex items-center gap-2 rounded-lg" aria-label="Bloom">
          <BloomMark className="h-7 w-7 text-sidebar-primary" />
          <span className="font-display text-lg font-bold tracking-tight text-foreground">Bloom</span>
        </Link>
        <nav aria-label={t("billingAccount.navLabel")} className="flex items-center gap-1 text-sm">
          {!onAccountPage && (
            <Link
              to={BLOCKED_ACCOUNT_PATH}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 font-medium text-muted-foreground transition-colors hover:bg-secondary/50 hover:text-foreground"
            >
              <UserRound className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline">{t("billingAccount.manage")}</span>
              <span className="sm:hidden">{t("billingAccount.manageShort")}</span>
            </Link>
          )}
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 font-medium text-muted-foreground transition-colors hover:bg-secondary/50 hover:text-foreground"
          >
            <LogOut className="h-4 w-4" aria-hidden />
            {t("billingAccount.signOut")}
          </button>
        </nav>
      </header>
      <main className="w-full flex-1 px-4 pb-10 sm:px-6">{children}</main>
    </div>
  );
}

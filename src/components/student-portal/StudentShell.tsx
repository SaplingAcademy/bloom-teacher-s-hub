import type { ReactNode } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { BookOpen, CalendarDays, Gamepad2, Home, ListChecks, LogOut, Sprout } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { usePortalText, useStudentMe, useStudentSession } from "./use-student-portal";

const NAV = [
  { to: "/aluno", key: "home", icon: Home, exact: true },
  { to: "/aluno/aulas", key: "lessons", icon: CalendarDays },
  { to: "/aluno/atividades", key: "activities", icon: ListChecks },
  { to: "/aluno/jogos", key: "games", icon: Gamepad2 },
  { to: "/aluno/biblioteca", key: "library", icon: BookOpen },
  { to: "/aluno/progresso", key: "progress", icon: Sprout },
] as const;

function isActive(pathname: string, to: string, exact?: boolean) {
  const path = pathname.replace(/\/+$/, "") || "/";
  return exact ? path === to : path === to || path.startsWith(`${to}/`);
}

/** Layout do portal do aluno: identidade Bloom com tom próprio, navegação inferior no celular. */
export function StudentShell({ children }: { children: ReactNode }) {
  const { t, tf } = usePortalText();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const me = useStudentMe();
  const { signOut } = useStudentSession();
  const navigate = useNavigate();
  const firstName = me.data?.student_name?.split(/\s+/)[0] ?? "";

  const handleSignOut = async () => {
    await signOut();
    void navigate({ to: "/aluno/entrar", replace: true });
  };

  return (
    <div className="min-h-dvh bg-[#FAF6F0] font-figtree text-foreground">
      <a
        href="#conteudo"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-white focus:px-4 focus:py-2"
      >
        {t("studentPortal.nav.main")}
      </a>
      <header className="sticky top-0 z-30 border-b border-[#163020]/10 bg-[#163020] text-[#F4EBE1]">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3 sm:px-6">
          <div
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F4EBE1]"
            aria-hidden
          >
            <span className="font-outfit text-lg font-extrabold text-[#163020]">B</span>
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-outfit text-base font-bold leading-tight">
              {t("studentPortal.brand")}
            </p>
            <p className="truncate text-xs text-[#F4EBE1]/75">
              {firstName
                ? tf("studentPortal.shell.greeting", { name: firstName })
                : t("studentPortal.shell.teacherLineNoName")}
            </p>
          </div>
          <nav
            aria-label={t("studentPortal.nav.main")}
            className="hidden items-center gap-1 md:flex"
          >
            {NAV.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  "rounded-full px-3 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F4EBE1]",
                  isActive(pathname, item.to, "exact" in item ? item.exact : false)
                    ? "bg-[#F4EBE1] text-[#163020]"
                    : "text-[#F4EBE1]/85 hover:bg-white/10",
                )}
              >
                {t(`studentPortal.nav.${item.key}`)}
              </Link>
            ))}
          </nav>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleSignOut}
            className="rounded-full text-[#F4EBE1] hover:bg-white/10 hover:text-white"
          >
            <LogOut className="h-4 w-4" aria-hidden />
            <span className="sr-only sm:not-sr-only sm:ml-1">
              {t("studentPortal.common.signOut")}
            </span>
          </Button>
        </div>
      </header>

      <main id="conteudo" className="mx-auto max-w-5xl px-4 pb-28 pt-6 sm:px-6 md:pb-12">
        {children}
      </main>

      <nav
        aria-label={t("studentPortal.nav.main")}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[#163020]/10 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        <ul className="mx-auto grid max-w-lg grid-cols-6">
          {NAV.map((item) => {
            const active = isActive(pathname, item.to, "exact" in item ? item.exact : false);
            const Icon = item.icon;
            return (
              <li key={item.to}>
                <Link
                  to={item.to}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex flex-col items-center gap-0.5 px-0.5 py-2 text-[0.625rem] font-semibold sm:text-[0.6875rem]",
                    active ? "text-[#163020]" : "text-muted-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "flex h-7 w-11 items-center justify-center rounded-full",
                      active && "bg-[#DDEBD9]",
                    )}
                  >
                    <Icon className="h-[1.125rem] w-[1.125rem]" aria-hidden />
                  </span>
                  <span className="truncate">{t(`studentPortal.nav.${item.key}`)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

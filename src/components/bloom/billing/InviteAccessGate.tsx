import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Gift, Sprout } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useAccessGate } from "@/hooks/use-access-gate";
import { useLanguage } from "@/hooks/use-language";
import { fmt } from "@/lib/i18n";
import {
  fetchMyTeacherInvite,
  MY_TEACHER_INVITE_QUERY_KEY,
  showInviteEndedScreen,
} from "@/lib/teacher-invites";

/**
 * Envolve a página de assinatura para quem usou um convite de acesso gratuito.
 * - Convite encerrado (venceu ou foi revogado) e conta sem acesso: mostra "Seu período de acesso
 *   gratuito chegou ao fim." e só abre a compra depois do clique em "Assinar a Bloom".
 * - Convite ativo: um aviso discreto acima da página (assinar é opcional).
 * Apresentação apenas: quem decide o acesso é o banco (my_access_gate / teacher_has_pro_access).
 * Uma falha ao ler o convite nunca bloqueia a página de assinatura.
 */
export function InviteAccessGate({ children }: { children: ReactNode }) {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const teacherId = user?.id;
  const accessGate = useAccessGate(teacherId);
  const invite = useQuery({
    queryKey: MY_TEACHER_INVITE_QUERY_KEY(teacherId),
    enabled: Boolean(teacherId),
    staleTime: 60_000,
    queryFn: () => fetchMyTeacherInvite(),
  });
  const [wantsToSubscribe, setWantsToSubscribe] = useState(false);
  const date = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat(lang === "en" ? "en" : "pt-BR", { dateStyle: "long" }).format(new Date(iso)) : "";

  if (!wantsToSubscribe && showInviteEndedScreen(invite.data, accessGate.data?.gate)) {
    const ended = invite.data!;
    return (
      <main className="flex min-h-[70dvh] items-center justify-center px-4 py-12" data-testid="invite-ended">
        <section className="w-full max-w-lg rounded-3xl border border-black/5 bg-white p-8 text-center shadow-sm">
          <span className="mx-auto mb-5 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E8EFD5] text-[#4E6B1D]">
            <Sprout className="h-6 w-6" aria-hidden />
          </span>
          <h1 className="font-display text-2xl font-bold text-foreground">{t("teacherInvites.ended.title")}</h1>
          <p className="mt-3 text-sm text-muted-foreground">{t("teacherInvites.ended.body")}</p>
          {ended.status === "expired" && ended.accessEndsAt ? (
            <p className="mt-2 text-xs text-muted-foreground">{fmt(t("teacherInvites.ended.endedOn"), date(ended.accessEndsAt))}</p>
          ) : null}
          <Button className="mt-6 h-11 rounded-xl px-6" onClick={() => setWantsToSubscribe(true)} data-testid="invite-ended-subscribe">
            {t("teacherInvites.ended.subscribe")}
          </Button>
        </section>
      </main>
    );
  }

  const active = invite.data?.status === "active" ? invite.data : null;
  return (
    <>
      {active ? (
        <p
          className="mx-auto mt-4 flex w-fit max-w-[calc(100%-2rem)] items-center gap-2 rounded-full bg-[#EEF3E2] px-4 py-2 text-sm text-[#2F4114]"
          role="status"
          data-testid="invite-active-banner"
        >
          <Gift className="h-4 w-4 shrink-0" aria-hidden />
          {fmt(t("teacherInvites.active.banner"), date(active.accessEndsAt))}
        </p>
      ) : null}
      {children}
    </>
  );
}

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Gift, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useLanguage } from "@/hooks/use-language";
import { usePlan } from "@/hooks/use-plan";
import { fmt } from "@/lib/i18n";
import {
  ADMIN_TEACHER_INVITES_QUERY_KEY,
  createTeacherInvite,
  canSetInviteDuration,
  DEFAULT_INVITE_DAYS,
  inviteEndsAtForDuration,
  extendTeacherInvite,
  inviteErrorMarker,
  inviteLink,
  isInviteSchemaMissing,
  isValidInviteDays,
  isValidInviteEmail,
  listTeacherInvites,
  MAX_INVITE_DAYS,
  regenerateTeacherInviteLink,
  revokeTeacherInvite,
  setTeacherInviteDuration,
  type AdminTeacherInvite,
  type IssuedInvite,
  type TeacherInviteStatus,
} from "@/lib/teacher-invites";

const STATUS_STYLE: Record<TeacherInviteStatus, string> = {
  pending: "bg-amber-50 text-amber-900 border-amber-200",
  link_expired: "bg-muted text-muted-foreground border-border",
  active: "bg-[#EEF3E2] text-[#2F4114] border-[#C9DD6A]",
  expired: "bg-muted text-muted-foreground border-border",
  revoked: "bg-red-50 text-red-800 border-red-200",
};

/**
 * Convites (somente super_admin): gerar link individual, listar, prorrogar e revogar acesso
 * gratuito. Toda regra e a conferência de super_admin ficam no banco (admin_* RPCs, auditadas);
 * esconder a seção nunca é a proteção.
 */
export function AdminTeacherInvites() {
  const { t, lang } = useLanguage();
  const { isSuperAdmin } = usePlan();
  const queryClient = useQueryClient();
  const label = (key: string) => t(`teacherInvites.admin.${key}`);
  const errorText = (error: unknown) => {
    const marker = inviteErrorMarker(error);
    if (marker) return label(`errors.${marker}`);
    if (isInviteSchemaMissing(error as { code?: string; message?: string })) return label("errors.notInstalled");
    return label("errors.generic");
  };
  const date = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat(lang === "en" ? "en" : "pt-BR", { dateStyle: "short" }).format(new Date(iso)) : "—";

  const query = useQuery({
    queryKey: ADMIN_TEACHER_INVITES_QUERY_KEY,
    queryFn: listTeacherInvites,
    enabled: isSuperAdmin,
    staleTime: 30_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ADMIN_TEACHER_INVITES_QUERY_KEY });

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [days, setDays] = useState(String(DEFAULT_INVITE_DAYS));
  const [formError, setFormError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ name: string; invite: IssuedInvite; days?: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [extending, setExtending] = useState<AdminTeacherInvite | null>(null);
  const [extendDays, setExtendDays] = useState("30");
  const [revoking, setRevoking] = useState<AdminTeacherInvite | null>(null);
  const [durationOf, setDurationOf] = useState<AdminTeacherInvite | null>(null);
  const [durationDays, setDurationDays] = useState(String(DEFAULT_INVITE_DAYS));
  const [durationError, setDurationError] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState("");

  const showLink = (who: string, invite: IssuedInvite, days?: number) => {
    setCopied(false);
    setIssued({ name: who, invite, days });
  };

  const create = useMutation({
    mutationFn: (durationDays: number) => createTeacherInvite({ email, teacherName: name, durationDays }),
    onSuccess: async (invite, durationDays) => {
      // The chosen duration is confirmed in the link dialog and kept in the field: 30 is only the
      // initial value, never restored behind the admin's back.
      showLink(name.trim(), invite, durationDays);
      setName("");
      setEmail("");
      await refresh();
    },
    onError: (error) => setFormError(errorText(error)),
  });
  const regenerate = useMutation({
    mutationFn: (invite: AdminTeacherInvite) => regenerateTeacherInviteLink(invite.id),
    onSuccess: async (issuedInvite, invite) => {
      showLink(invite.teacher_name, issuedInvite);
      await refresh();
    },
    onError: (error) => toast.error(errorText(error)),
  });
  const extend = useMutation({
    mutationFn: ({ invite, add }: { invite: AdminTeacherInvite; add: number }) => extendTeacherInvite(invite.id, add),
    onSuccess: async () => {
      toast.success(label("extended"));
      setExtending(null);
      await refresh();
    },
    onError: (error) => toast.error(errorText(error)),
  });
  const setDuration = useMutation({
    mutationFn: ({ invite, days: total }: { invite: AdminTeacherInvite; days: number }) => setTeacherInviteDuration(invite.id, total),
    onSuccess: async () => {
      toast.success(label("durationSaved"));
      setDurationOf(null);
      await refresh();
    },
    onError: (error) =>
      setDurationError(
        !inviteErrorMarker(error) && isInviteSchemaMissing(error as { code?: string; message?: string })
          ? label("errors.durationNotInstalled")
          : errorText(error),
      ),
  });
  const revoke = useMutation({
    mutationFn: ({ invite, reason }: { invite: AdminTeacherInvite; reason: string }) => revokeTeacherInvite(invite.id, reason),
    onSuccess: async () => {
      toast.success(label("revoked"));
      setRevoking(null);
      setRevokeReason("");
      await refresh();
    },
    onError: (error) => toast.error(errorText(error)),
  });

  if (!isSuperAdmin) return null;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (!name.trim()) return setFormError(label("errors.INVITE_INVALID_NAME"));
    if (!isValidInviteEmail(email)) return setFormError(label("errors.INVITE_INVALID_EMAIL"));
    if (!isValidInviteDays(Number(days))) return setFormError(label("errors.INVITE_INVALID_DURATION"));
    create.mutate(Number(days));
  };

  const link = issued ? inviteLink(window.location.origin, issued.invite.token) : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast.success(label("copied"));
    } catch {
      toast.error(label("copyFailed"));
    }
  };

  const remaining = (invite: AdminTeacherInvite) =>
    invite.days_remaining === 1 ? label("dayLeft") : fmt(label("daysLeft"), invite.days_remaining);
  const rows = query.data ?? [];

  return (
    <section className="space-y-5 border-t border-border pt-6" data-testid="admin-invites">
      <div>
        <h2 className="flex items-center gap-2 font-display text-xl font-bold">
          <Gift className="h-5 w-5 text-primary" aria-hidden />
          {label("title")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{label("subtitle")}</p>
      </div>

      <form onSubmit={submit} noValidate className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-[1fr_1fr_9rem_auto] sm:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="invite-name">{label("name")}</Label>
          <Input id="invite-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="invite-email">{label("email")}</Label>
          <Input id="invite-email" type="email" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="invite-days">{label("days")}</Label>
          <Input id="invite-days" type="number" inputMode="numeric" min={1} max={MAX_INVITE_DAYS} value={days} onChange={(e) => setDays(e.target.value)} />
        </div>
        <Button type="submit" disabled={create.isPending} data-testid="invite-create">
          {create.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {create.isPending ? label("creating") : label("create")}
        </Button>
        {formError ? <p role="alert" className="text-sm text-destructive sm:col-span-4">{formError}</p> : null}
      </form>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold">{label("list")}</h3>
        {query.isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden />
        ) : query.isError ? (
          <div role="alert" className="space-y-2 text-sm text-destructive">
            <p>{isInviteSchemaMissing(query.error as { code?: string }) ? label("errors.notInstalled") : label("loadError")}</p>
            <Button size="sm" variant="outline" onClick={() => void query.refetch()}>{label("retry")}</Button>
          </div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{label("empty")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border" data-testid="invite-list">
            {rows.map((invite) => (
              <li key={invite.id} className="flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:justify-between" data-status={invite.status}>
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium">{invite.teacher_name}</span>
                    <Badge variant="outline" className={STATUS_STYLE[invite.status]}>{label(`status.${invite.status}`)}</Badge>
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{invite.email}</p>
                  <p className="text-xs text-muted-foreground">
                    {label("created")}: {date(invite.created_at)}
                    {invite.activated_at ? (
                      <> · {label("activated")}: {date(invite.activated_at)} · {label("endsAt")}: {date(invite.access_ends_at)}</>
                    ) : invite.status === "pending" ? (
                      <> · {fmt(label("durationDays"), invite.duration_days)} · {label("linkUntil")}: {date(invite.link_expires_at)}</>
                    ) : null}
                    {invite.status === "active" ? <> · <strong className="text-foreground">{remaining(invite)}</strong></> : null}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {invite.status === "pending" || invite.status === "link_expired" ? (
                    <Button size="sm" variant="outline" title={label("newLinkHint")} disabled={regenerate.isPending} onClick={() => regenerate.mutate(invite)}>
                      {label("newLink")}
                    </Button>
                  ) : null}
                  {invite.status !== "revoked" && invite.status !== "link_expired" && !(invite.activated_at && !invite.teacher_id) ? (
                    <Button size="sm" variant="outline" onClick={() => { setExtendDays("30"); setExtending(invite); }}>{label("extend")}</Button>
                  ) : null}
                  {canSetInviteDuration(invite) ? (
                    <Button
                      size="sm"
                      variant="outline"
                      data-testid="invite-set-duration"
                      onClick={() => { setDurationDays(String(invite.duration_days)); setDurationError(null); setDurationOf(invite); }}
                    >
                      {label("setDuration")}
                    </Button>
                  ) : null}
                  {invite.status !== "revoked" ? (
                    <Button size="sm" variant="outline" className="text-destructive" onClick={() => { setRevokeReason(""); setRevoking(invite); }}>
                      {label("revoke")}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Link shown once: the database keeps only its hash. */}
      <Dialog open={issued !== null} onOpenChange={(open) => !open && setIssued(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{fmt(label("linkReady"), issued?.name ?? "")}</DialogTitle>
            <DialogDescription>{label("linkHint")}</DialogDescription>
            {issued?.days ? (
              <p className="text-sm font-medium text-foreground" data-testid="invite-issued-duration">{fmt(label("issuedDuration"), issued.days)}</p>
            ) : null}
          </DialogHeader>
          <Input readOnly value={link} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" data-testid="invite-link" aria-label={label("copy")} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setIssued(null)}>{label("close")}</Button>
            <Button onClick={() => void copy()} data-testid="invite-copy">
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {label("copy")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={extending !== null} onOpenChange={(open) => !open && setExtending(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{fmt(label("extendTitle"), extending?.teacher_name ?? "")}</DialogTitle>
            <DialogDescription>{label("extendBody")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="invite-extend-days">{label("extendDays")}</Label>
            <Input id="invite-extend-days" type="number" min={1} max={MAX_INVITE_DAYS} value={extendDays} onChange={(e) => setExtendDays(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExtending(null)}>{label("cancel")}</Button>
            <Button
              disabled={extend.isPending || !isValidInviteDays(Number(extendDays))}
              onClick={() => extending && extend.mutate({ invite: extending, add: Number(extendDays) })}
            >
              {label("extendConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={durationOf !== null} onOpenChange={(open) => !open && setDurationOf(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{fmt(label("setDurationTitle"), durationOf?.teacher_name ?? "")}</DialogTitle>
            <DialogDescription>
              {durationOf?.activated_at
                ? fmt(label("setDurationActiveBody"), date(durationOf.activated_at))
                : label("setDurationPendingBody")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="invite-duration-days">{label("setDurationDays")}</Label>
            <Input
              id="invite-duration-days"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_INVITE_DAYS}
              value={durationDays}
              onChange={(e) => { setDurationDays(e.target.value); setDurationError(null); }}
            />
            {durationOf && isValidInviteDays(Number(durationDays)) ? (
              <p className="text-xs text-muted-foreground" data-testid="invite-duration-preview">
                {durationOf.activated_at
                  ? fmt(label("setDurationPreviewActive"), date(inviteEndsAtForDuration(durationOf.activated_at, Number(durationDays))?.toISOString() ?? null))
                  : fmt(label("setDurationPreviewPending"), Number(durationDays))}
              </p>
            ) : null}
            {durationError ? <p role="alert" className="text-sm text-destructive">{durationError}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDurationOf(null)}>{label("cancel")}</Button>
            <Button
              data-testid="invite-duration-save"
              disabled={setDuration.isPending || !isValidInviteDays(Number(durationDays))}
              onClick={() => durationOf && setDuration.mutate({ invite: durationOf, days: Number(durationDays) })}
            >
              {label("setDurationConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={revoking !== null} onOpenChange={(open) => !open && setRevoking(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{fmt(label("revokeTitle"), revoking?.teacher_name ?? "")}</DialogTitle>
            <DialogDescription>{label("revokeBody")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="invite-revoke-reason">{label("revokeReason")}</Label>
            <Input id="invite-revoke-reason" maxLength={300} value={revokeReason} onChange={(e) => setRevokeReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevoking(null)}>{label("cancel")}</Button>
            <Button
              variant="destructive"
              disabled={revoke.isPending}
              onClick={() => revoking && revoke.mutate({ invite: revoking, reason: revokeReason })}
            >
              {label("revokeConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, KeyRound, Power, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { buildActivationLink } from "@/lib/student-portal/activation";
import { teacherPortalApi, type PortalAccount } from "@/lib/student-portal/api";
import { usePortalText } from "../use-student-portal";
import {
  teacherKeys,
  useInvalidatePortal,
  usePortalErrorToast,
  useRoster,
  useTeacherId,
} from "./shared";

const STATUS_VARIANT: Record<string, string> = {
  none: "bg-muted text-muted-foreground",
  invited: "bg-amber-100 text-amber-900",
  active: "bg-emerald-100 text-emerald-900",
  disabled: "bg-red-100 text-red-900",
};

export function TeacherAccessTab() {
  const { t } = usePortalText();
  const tid = useTeacherId();
  const roster = useRoster();
  const accounts = useQuery({
    queryKey: teacherKeys.accounts(tid),
    queryFn: teacherPortalApi.accounts,
    enabled: Boolean(tid),
  });
  const [search, setSearch] = useState("");
  const [link, setLink] = useState<{ url: string; expires: string } | null>(null);

  if (roster.isPending || accounts.isPending)
    return <Skeleton className="h-48 w-full rounded-2xl" />;
  const byStudent = new Map((accounts.data ?? []).map((a) => [a.student_id, a]));
  const students = (roster.data?.students ?? []).filter((s) =>
    s.full_name.toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("studentPortal.teacher.access.intro")}</p>
      <div className="relative max-w-sm">
        <Search
          className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("studentPortal.teacher.access.search")}
          aria-label={t("studentPortal.teacher.access.search")}
          className="rounded-xl pl-9"
        />
      </div>
      {students.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("studentPortal.teacher.access.empty")}</p>
      ) : (
        <ul className="divide-y rounded-2xl border bg-card">
          {students.map((s) => (
            <AccessRow
              key={s.id}
              studentId={s.id}
              name={s.full_name}
              account={byStudent.get(s.id)}
              onLink={setLink}
            />
          ))}
        </ul>
      )}
      <LinkDialog link={link} onClose={() => setLink(null)} />
    </div>
  );
}

function AccessRow({
  studentId,
  name,
  account,
  onLink,
}: {
  studentId: string;
  name: string;
  account: PortalAccount | undefined;
  onLink: (link: { url: string; expires: string }) => void;
}) {
  const { t, fmtDateTime } = usePortalText();
  const invalidate = useInvalidatePortal();
  const onError = usePortalErrorToast();
  const [email, setEmail] = useState(account?.email ?? "");
  const status = account?.status ?? "none";

  const issue = useMutation({
    mutationFn: () =>
      teacherPortalApi.issueCode(studentId, account?.status === "active" ? null : email),
    onSuccess: (result) => {
      onLink({
        url: buildActivationLink(window.location.origin, result.code),
        expires: fmtDateTime(result.expires_at),
      });
      void invalidate();
    },
    onError,
  });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => teacherPortalApi.setAccess(studentId, enabled),
    onSuccess: (_, enabled) => {
      toast.success(
        t(
          enabled
            ? "studentPortal.teacher.access.enabledToast"
            : "studentPortal.teacher.access.disabledToast",
        ),
      );
      void invalidate();
    },
    onError,
  });

  return (
    <li className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{name}</p>
        <span
          className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_VARIANT[status]}`}
        >
          {t(`studentPortal.teacher.access.status.${status}`)}
        </span>
        {account?.code_expires_at && status !== "disabled" && (
          <span className="ml-2 text-xs text-muted-foreground">
            ⏳ {fmtDateTime(account.code_expires_at)}
          </span>
        )}
      </div>
      {status === "active" ? (
        <p className="text-sm text-muted-foreground lg:w-64">{account?.email}</p>
      ) : (
        <div className="lg:w-72">
          <Input
            type="email"
            value={email}
            disabled={status === "disabled"}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={t("studentPortal.teacher.access.emailPlaceholder")}
            aria-label={`${t("studentPortal.teacher.access.email")} — ${name}`}
            className="rounded-xl"
          />
          <p className="mt-1 text-[0.6875rem] text-muted-foreground">
            {t("studentPortal.teacher.access.emailHint")}
          </p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {status !== "disabled" && (
          <Button
            size="sm"
            variant={status === "none" ? "default" : "outline"}
            className="rounded-full"
            disabled={issue.isPending || (status !== "active" && !email.trim())}
            onClick={() => issue.mutate()}
          >
            <KeyRound className="mr-1.5 h-4 w-4" aria-hidden />
            {t(
              status === "active"
                ? "studentPortal.teacher.access.resetPassword"
                : status === "invited"
                  ? "studentPortal.teacher.access.newCode"
                  : "studentPortal.teacher.access.invite",
            )}
          </Button>
        )}
        {account && (
          <Button
            size="sm"
            variant="ghost"
            className="rounded-full"
            disabled={toggle.isPending}
            onClick={() => toggle.mutate(status === "disabled")}
          >
            <Power className="mr-1.5 h-4 w-4" aria-hidden />
            {t(
              status === "disabled"
                ? "studentPortal.teacher.access.enable"
                : "studentPortal.teacher.access.disable",
            )}
          </Button>
        )}
      </div>
    </li>
  );
}

function LinkDialog({
  link,
  onClose,
}: {
  link: { url: string; expires: string } | null;
  onClose: () => void;
}) {
  const { t, tf } = usePortalText();
  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      toast.success(t("studentPortal.teacher.access.copied"));
    } catch {
      toast.error(t("studentPortal.errors.generic"));
    }
  };
  return (
    <Dialog open={Boolean(link)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("studentPortal.teacher.access.codeTitle")}</DialogTitle>
          <DialogDescription>
            {tf("studentPortal.teacher.access.codeBody", { date: link?.expires })}
          </DialogDescription>
        </DialogHeader>
        <div
          className="break-all rounded-xl border bg-muted/40 p-3 font-mono text-xs"
          aria-live="polite"
        >
          {link?.url}
        </div>
        <Button onClick={copy} className="rounded-full">
          <Copy className="mr-1.5 h-4 w-4" aria-hidden />
          {t("studentPortal.teacher.access.copy")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

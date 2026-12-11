import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ExternalLink as ExternalIcon } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { studentEcoApi } from "@/lib/student-portal/ecosystem";
import { studentKeys, usePortalText, useStudentSession } from "../use-student-portal";
import { ExternalLink } from "./shared";

/** Abre um material autorizado. O servidor confere o acesso e registra o histórico. */
export function LibraryItemDialog({ itemId, onClose }: { itemId: string; onClose: () => void }) {
  const { t, tf } = usePortalText();
  const { userId } = useStudentSession();
  const qc = useQueryClient();
  const item = useQuery({
    queryKey: [...studentKeys.all(userId), "library-open", itemId],
    queryFn: () => studentEcoApi.libraryOpen(itemId),
    enabled: Boolean(userId),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  useEffect(() => {
    if (item.isSuccess)
      void qc.invalidateQueries({ queryKey: [...studentKeys.all(userId), "library-items"] });
  }, [item.isSuccess, qc, userId]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {item.isPending ? (
          <Skeleton className="h-40 w-full rounded-2xl" />
        ) : item.isError ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("studentEco.library.unavailableTitle")}</DialogTitle>
              <DialogDescription>{t("studentEco.library.unavailable")}</DialogDescription>
            </DialogHeader>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="font-outfit text-xl">{item.data.title}</DialogTitle>
              <DialogDescription>
                {t(`studentEco.library.categories.${item.data.category}`)}
                {item.data.cefr_level ? ` · ${item.data.cefr_level}` : ""}
                {item.data.estimated_minutes
                  ? ` · ${tf("studentEco.library.minutes", { n: item.data.estimated_minutes })}`
                  : ""}
              </DialogDescription>
            </DialogHeader>
            {item.data.cover_image_url && (
              <img
                src={item.data.cover_image_url}
                alt=""
                className="max-h-56 w-full rounded-2xl object-cover"
                referrerPolicy="no-referrer"
              />
            )}
            {item.data.description && (
              <p className="whitespace-pre-line text-sm text-foreground/80">
                {item.data.description}
              </p>
            )}
            {item.data.content_type === "text" && item.data.body_text && (
              <article className="whitespace-pre-wrap rounded-2xl bg-[#FAF6F0] p-4 text-[0.9375rem] leading-relaxed">
                {item.data.body_text}
              </article>
            )}
            {item.data.url && (
              <ExternalLink
                href={item.data.url}
                className="inline-flex w-fit items-center gap-2 rounded-full bg-[#163020] px-5 py-2.5 text-sm font-semibold text-[#F4EBE1] hover:bg-[#21452f]"
              >
                <ExternalIcon className="h-4 w-4" aria-hidden />
                {t("studentEco.library.openExternal")}
              </ExternalLink>
            )}
            {item.data.url && (
              <p className="text-xs text-muted-foreground">
                {t("studentEco.library.externalNote")}
              </p>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

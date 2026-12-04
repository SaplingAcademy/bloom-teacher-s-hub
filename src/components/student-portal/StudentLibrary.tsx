import { useState } from "react";
import { BookOpen, ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  LIBRARY_CATEGORIES,
  type LibraryCategory,
  type StudentLibraryItem,
} from "@/lib/student-portal/api";
import { PageHeader, PortalEmpty, PortalError, PortalLoading } from "./PortalStates";
import { usePortalText, useStudentLibrary } from "./use-student-portal";

const CATEGORY_TONE: Record<LibraryCategory, string> = {
  reading: "bg-[#DDEBD9] text-[#163020]",
  listening: "bg-sky-100 text-sky-900",
  vocabulary: "bg-amber-100 text-amber-900",
  grammar: "bg-violet-100 text-violet-900",
  games: "bg-rose-100 text-rose-900",
  videos: "bg-orange-100 text-orange-900",
  useful_links: "bg-[#F4EBE1] text-[#163020]",
};

export function StudentLibrary() {
  const { t } = usePortalText();
  const library = useStudentLibrary();
  const [category, setCategory] = useState<LibraryCategory | "all">("all");
  const items = (library.data ?? []).filter((i) => category === "all" || i.category === category);
  const present = new Set((library.data ?? []).map((i) => i.category));

  return (
    <div>
      <PageHeader
        title={t("studentPortal.library.title")}
        subtitle={t("studentPortal.library.subtitle")}
      />
      {library.isPending ? (
        <PortalLoading />
      ) : library.isError ? (
        <PortalError onRetry={() => void library.refetch()} />
      ) : library.data.length === 0 ? (
        <PortalEmpty
          icon={<BookOpen className="h-5 w-5" />}
          title={t("studentPortal.library.empty")}
        />
      ) : (
        <>
          <div className="-mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1" role="group">
            {(["all", ...LIBRARY_CATEGORIES.filter((c) => present.has(c))] as const).map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={category === c}
                onClick={() => setCategory(c)}
                className={cn(
                  "shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-semibold",
                  category === c
                    ? "border-[#163020] bg-[#163020] text-[#F4EBE1]"
                    : "border-[#163020]/15 bg-white text-[#163020]",
                )}
              >
                {c === "all"
                  ? t("studentPortal.library.all")
                  : t(`studentPortal.library.categories.${c}`)}
              </button>
            ))}
          </div>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("studentPortal.library.emptyFilter")}
            </p>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((item) => (
                <li key={item.item_id}>
                  <LibraryCard item={item} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function LibraryCard({ item }: { item: StudentLibraryItem }) {
  const { t, tf } = usePortalText();
  const [open, setOpen] = useState(false);
  return (
    <article className="flex h-full flex-col gap-3 rounded-3xl border border-[#163020]/10 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={cn(
            "rounded-full px-2.5 py-0.5 text-xs font-semibold",
            CATEGORY_TONE[item.category],
          )}
        >
          {t(`studentPortal.library.categories.${item.category}`)}
        </span>
        {item.cefr_level && (
          <span className="rounded-full border border-[#163020]/15 px-2 py-0.5 text-xs font-semibold text-[#163020]">
            {tf("studentPortal.library.level", { level: item.cefr_level })}
          </span>
        )}
      </div>
      <h2 className="font-outfit text-base font-bold text-[#163020]">{item.title}</h2>
      {item.description && <p className="text-sm text-muted-foreground">{item.description}</p>}
      <p className="text-xs text-muted-foreground">
        {[
          item.topic,
          item.language,
          item.age_range ? t(`studentPortal.library.ages.${item.age_range}`) : null,
          ...item.skills.map((s) => t(`studentPortal.library.skills.${s}`)),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {item.content_type === "text" && open && item.body_text && (
        <div className="whitespace-pre-line rounded-2xl bg-[#FAF6F0] p-4 text-sm text-foreground/85">
          {item.body_text}
        </div>
      )}
      <div className="mt-auto">
        {item.content_type === "link" && item.url ? (
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#163020] px-4 py-2 text-sm font-semibold text-[#F4EBE1] hover:bg-[#163020]/90"
          >
            {t("studentPortal.library.open")} <ExternalLink className="h-4 w-4" aria-hidden />
          </a>
        ) : (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#163020]/20 px-4 py-2 text-sm font-semibold text-[#163020] hover:bg-[#F4EBE1]/60"
          >
            {open ? t("studentPortal.common.close") : t("studentPortal.library.read")}
          </button>
        )}
      </div>
    </article>
  );
}

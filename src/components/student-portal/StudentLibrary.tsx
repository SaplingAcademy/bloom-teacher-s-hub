import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Bookmark,
  BookmarkCheck,
  BookOpen,
  Clock3,
  Folder,
  FolderPlus,
  Gamepad2,
  Heart,
  Pencil,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { CEFR_LEVELS, SKILLS } from "@/lib/student-portal/api";
import {
  ECO_LIBRARY_CATEGORIES,
  ecoErrorKey,
  studentEcoApi,
  type StudentFolder,
  type StudentLibraryEntry,
} from "@/lib/student-portal/ecosystem";
import { cn } from "@/lib/utils";
import { LibraryItemDialog } from "./eco/LibraryItemDialog";
import { PageHeader, PortalEmpty, PortalError, PortalLoading } from "./PortalStates";
import { usePortalText } from "./use-student-portal";
import { useFolders, useLibraryItems, useStudentMutation } from "./use-student-eco";

type Area = "explore" | "mine" | "favorites" | "folders" | "recent";
const AREAS: Area[] = ["explore", "mine", "favorites", "folders", "recent"];

/**
 * BIBLIOTECA: só materiais autorizados pelo servidor. O aluno guarda REFERÊNCIAS (salvos,
 * favoritos, pastas); o material continua do professor e some quando é despublicado.
 */
export function StudentLibrary() {
  const { t } = usePortalText();
  const items = useLibraryItems();
  const folders = useFolders();
  const [area, setArea] = useState<Area>("explore");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [level, setLevel] = useState("");
  const [skill, setSkill] = useState("");
  const [folderId, setFolderId] = useState<string | null>(null);
  const [openItem, setOpenItem] = useState<string | null>(null);
  const onError = (e: unknown) => toast.error(t(`studentEco.errors.${ecoErrorKey(e)}`));
  const mark = useStudentMutation(
    (a: { id: string; saved: boolean | null; favorite: boolean | null }) =>
      studentEcoApi.libraryMark(a.id, a.saved, a.favorite),
  );
  const folderItem = useStudentMutation((a: { folder: string; item: string; add: boolean }) =>
    studentEcoApi.folderItem(a.folder, a.item, a.add),
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = items.data ?? [];
    if (area === "mine") list = list.filter((i) => i.saved || i.folders.length > 0);
    if (area === "favorites") list = list.filter((i) => i.favorite);
    if (area === "recent")
      list = list
        .filter((i) => i.last_viewed_at)
        .sort((a, b) => (b.last_viewed_at ?? "").localeCompare(a.last_viewed_at ?? ""))
        .slice(0, 20);
    if (area === "folders" && folderId) {
      const f = folders.data?.find((x) => x.folder_id === folderId);
      list = list.filter((i) => f?.items.includes(i.item_id));
    }
    return list.filter(
      (i) =>
        (!q ||
          i.title.toLowerCase().includes(q) ||
          (i.topic ?? "").toLowerCase().includes(q) ||
          t(`studentEco.library.categories.${i.category}`).toLowerCase().includes(q)) &&
        (!category || i.category === category) &&
        (!level || i.cefr_level === level) &&
        (!skill || i.skills.includes(skill)),
    );
  }, [items.data, folders.data, area, folderId, query, category, level, skill, t]);

  if (items.isPending) return <PortalLoading />;
  if (items.isError) return <PortalError onRetry={() => void items.refetch()} />;

  const select = (
    label: string,
    value: string,
    set: (v: string) => void,
    options: Array<[string, string]>,
  ) => (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => set(e.target.value)}
      className="h-10 rounded-full border border-[#163020]/15 bg-white px-3 text-sm"
    >
      <option value="">{label}</option>
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );

  return (
    <div>
      <PageHeader
        title={t("studentPortal.library.title")}
        subtitle={t("studentEco.library.subtitle")}
        action={
          <Link
            to="/aluno/jogos"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#163020]/15 bg-white px-4 py-2 text-sm font-semibold text-[#163020] hover:bg-[#F4EBE1]"
          >
            <Gamepad2 className="h-4 w-4" aria-hidden /> {t("studentEco.library.games")}
          </Link>
        }
      />
      <div
        className="mb-4 flex gap-2 overflow-x-auto pb-1"
        role="tablist"
        aria-label={t("studentPortal.library.title")}
      >
        {AREAS.map((a) => (
          <button
            key={a}
            type="button"
            role="tab"
            aria-selected={area === a}
            onClick={() => {
              setArea(a);
              setFolderId(null);
            }}
            className={cn(
              "shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition-colors",
              area === a
                ? "bg-[#163020] text-[#F4EBE1]"
                : "bg-white text-[#163020] hover:bg-[#F4EBE1]",
            )}
          >
            {t(`studentEco.library.areas.${a}`)}
          </button>
        ))}
      </div>

      {area === "folders" && !folderId ? (
        <FolderGrid folders={folders.data ?? []} onOpen={setFolderId} loading={folders.isPending} />
      ) : (
        <>
          {area === "folders" && folderId && (
            <button
              type="button"
              className="mb-3 text-sm font-semibold text-[#2F6B4F] hover:underline"
              onClick={() => setFolderId(null)}
            >
              ← {folders.data?.find((f) => f.folder_id === folderId)?.name}
            </button>
          )}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[12.5rem] flex-1">
              <Search
                className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("studentEco.library.search")}
                aria-label={t("studentEco.library.search")}
                className="h-10 rounded-full pl-9"
              />
            </div>
            {select(
              t("studentEco.library.category"),
              category,
              setCategory,
              ECO_LIBRARY_CATEGORIES.map((c) => [c, t(`studentEco.library.categories.${c}`)]),
            )}
            {select(
              t("studentEco.library.level"),
              level,
              setLevel,
              CEFR_LEVELS.map((l) => [l, l]),
            )}
            {select(
              t("studentEco.library.skill"),
              skill,
              setSkill,
              SKILLS.map((s) => [s, t(`studentPortal.library.skills.${s}`)]),
            )}
          </div>
          {filtered.length === 0 ? (
            <PortalEmpty
              icon={<BookOpen className="h-5 w-5" />}
              title={t(`studentEco.library.empty.${area}`)}
              hint={area === "explore" ? t("studentEco.library.emptyHint") : undefined}
            />
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((item) => (
                <LibraryCard
                  key={item.item_id}
                  item={item}
                  folders={folders.data ?? []}
                  onOpen={() => setOpenItem(item.item_id)}
                  onSave={() =>
                    mark.mutate(
                      { id: item.item_id, saved: !item.saved, favorite: null },
                      { onError },
                    )
                  }
                  onFavorite={() =>
                    mark.mutate(
                      { id: item.item_id, saved: null, favorite: !item.favorite },
                      { onError },
                    )
                  }
                  onFolder={(folder, add) =>
                    folderItem.mutate({ folder, item: item.item_id, add }, { onError })
                  }
                />
              ))}
            </ul>
          )}
        </>
      )}
      {openItem && <LibraryItemDialog itemId={openItem} onClose={() => setOpenItem(null)} />}
    </div>
  );
}

function LibraryCard({
  item,
  folders,
  onOpen,
  onSave,
  onFavorite,
  onFolder,
}: {
  item: StudentLibraryEntry;
  folders: StudentFolder[];
  onOpen: () => void;
  onSave: () => void;
  onFavorite: () => void;
  onFolder: (folderId: string, add: boolean) => void;
}) {
  const { t, tf } = usePortalText();
  return (
    <li className="flex flex-col overflow-hidden rounded-3xl border border-[#163020]/10 bg-white shadow-sm">
      <button
        type="button"
        onClick={onOpen}
        className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#2F6B4F]"
      >
        {item.cover_image_url ? (
          <img
            src={item.cover_image_url}
            alt=""
            className="h-32 w-full object-cover"
            loading="lazy"
            referrerPolicy="no-referrer"
          />
        ) : (
          <div
            className="flex h-20 items-center bg-gradient-to-r from-[#DDEBD9] to-[#F4EBE1] px-5"
            aria-hidden
          >
            <BookOpen className="h-6 w-6 text-[#2F6B4F]" />
          </div>
        )}
        <div className="p-4 pb-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#2F6B4F]">
            {t(`studentEco.library.categories.${item.category}`)}
            {item.cefr_level ? ` · ${item.cefr_level}` : ""}
          </p>
          <p className="mt-1 font-outfit text-base font-bold text-[#163020]">{item.title}</p>
          {item.description && (
            <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{item.description}</p>
          )}
          <p className="mt-2 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
            {item.estimated_minutes && (
              <span className="inline-flex items-center gap-1">
                <Clock3 className="h-3 w-3" aria-hidden />
                {tf("studentEco.library.minutes", { n: item.estimated_minutes })}
              </span>
            )}
            {item.topic && <span>{item.topic}</span>}
            {item.teacher_name && <span>{item.teacher_name}</span>}
          </p>
        </div>
      </button>
      <div className="mt-auto flex items-center gap-1 border-t border-[#163020]/5 px-2 py-1.5">
        <Button
          variant="ghost"
          size="sm"
          className="rounded-full"
          aria-pressed={item.saved}
          onClick={onSave}
        >
          {item.saved ? (
            <BookmarkCheck className="h-4 w-4 text-[#2F6B4F]" aria-hidden />
          ) : (
            <Bookmark className="h-4 w-4" aria-hidden />
          )}
          <span className="ml-1 text-xs">
            {t(item.saved ? "studentEco.library.saved" : "studentEco.library.save")}
          </span>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="rounded-full"
          aria-pressed={item.favorite}
          aria-label={t("studentEco.library.favorite")}
          onClick={onFavorite}
        >
          <Heart
            className={cn("h-4 w-4", item.favorite && "fill-rose-500 text-rose-500")}
            aria-hidden
          />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto rounded-full"
              aria-label={t("studentEco.library.addToFolder")}
            >
              <Folder className="h-4 w-4" aria-hidden />
              {item.folders.length > 0 && (
                <span className="ml-1 text-xs">{item.folders.length}</span>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>{t("studentEco.library.addToFolder")}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {folders.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">
                {t("studentEco.library.noFolders")}
              </p>
            ) : (
              folders.map((f) => (
                <DropdownMenuCheckboxItem
                  key={f.folder_id}
                  checked={item.folders.includes(f.folder_id)}
                  onCheckedChange={(v) => onFolder(f.folder_id, v === true)}
                >
                  {f.name}
                </DropdownMenuCheckboxItem>
              ))
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

function FolderGrid({
  folders,
  onOpen,
  loading,
}: {
  folders: StudentFolder[];
  onOpen: (id: string) => void;
  loading: boolean;
}) {
  const { t, tf } = usePortalText();
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const onError = (e: unknown) => toast.error(t(`studentEco.errors.${ecoErrorKey(e)}`));
  const save = useStudentMutation((a: { id: string | null; name: string }) =>
    studentEcoApi.folderSave(a.id, a.name),
  );
  const remove = useStudentMutation((id: string) => studentEcoApi.folderDelete(id));
  if (loading) return <PortalLoading rows={2} />;
  return (
    <div className="space-y-4">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          save.mutate({ id: null, name: name.trim() }, { onSuccess: () => setName(""), onError });
        }}
      >
        <Input
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          placeholder={t("studentEco.library.folderName")}
          aria-label={t("studentEco.library.folderName")}
          className="h-11 rounded-full"
        />
        <Button
          type="submit"
          className="h-11 rounded-full"
          disabled={save.isPending || !name.trim()}
        >
          <FolderPlus className="mr-1.5 h-4 w-4" aria-hidden /> {t("studentEco.library.newFolder")}
        </Button>
      </form>
      {folders.length === 0 ? (
        <PortalEmpty
          icon={<Folder className="h-5 w-5" />}
          title={t("studentEco.library.empty.folders")}
          hint={t("studentEco.library.foldersHint")}
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {folders.map((f) => (
            <li
              key={f.folder_id}
              className="flex items-center gap-2 rounded-3xl border border-[#163020]/10 bg-white p-3"
            >
              {renaming?.id === f.folder_id ? (
                <form
                  className="flex flex-1 gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    save.mutate(
                      { id: f.folder_id, name: renaming.name.trim() },
                      { onSuccess: () => setRenaming(null), onError },
                    );
                  }}
                >
                  <Input
                    autoFocus
                    value={renaming.name}
                    maxLength={80}
                    onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                    className="h-9"
                    aria-label={t("studentEco.library.folderName")}
                  />
                  <Button type="submit" size="sm" disabled={!renaming.name.trim()}>
                    {t("studentPortal.common.save")}
                  </Button>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onOpen(f.folder_id)}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-1 text-left hover:bg-[#FAF6F0]"
                  >
                    <span
                      className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#F4EBE1]"
                      aria-hidden
                    >
                      <Folder className="h-5 w-5 text-[#2F6B4F]" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-[#163020]">{f.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {tf("studentEco.library.folderCount", { n: f.items.length })}
                      </span>
                    </span>
                  </button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("studentEco.library.rename")}
                    onClick={() => setRenaming({ id: f.folder_id, name: f.name })}
                  >
                    <Pencil className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("studentEco.library.deleteFolder")}
                    onClick={() => {
                      if (globalThis.confirm(t("studentEco.library.deleteFolderConfirm")))
                        remove.mutate(f.folder_id, { onError });
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

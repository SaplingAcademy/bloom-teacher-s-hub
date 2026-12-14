import { useEffect, useState, type ReactNode } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Compass,
  Copy,
  Flag,
  FolderHeart,
  Globe2,
  Heart,
  Languages,
  Link2,
  Lock,
  Menu,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { usePlan } from "@/hooks/use-plan";
import {
  deleteGame,
  GAMES_QUERY_KEY,
  GameApiError,
  getGame,
  setVisibility,
} from "@/lib/games/api";
import {
  LANGUAGE_FILTERS,
  LEVELS,
  languageName,
  type LanguageFilter,
  type LibrarySearch,
  type LibrarySection,
} from "@/lib/games/blueprint";
import { KIND_META } from "@/lib/games/catalog";
import {
  copyFromLibrary,
  LIBRARY_QUERY_KEY,
  listLibrary,
  setFavorite,
  type LibraryCard,
  type LibraryPage,
} from "@/lib/games/library-api";
import { GAME_KINDS, type GameKind, type GameRecord } from "@/lib/games/types";
import { cn } from "@/lib/utils";
import { GamesHub, KindCard } from "./GamesHub";
import {
  EmptyState,
  LanguageBadge,
  LifecycleBadge,
  ModerationPanel,
  PublishDialog,
  ReportDialog,
  Sprout,
  uiLocale,
} from "./library-parts";
import { NEW_TAB } from "@/lib/games/play-route";
import { PrintActivityDialog } from "./PrintActivityDialog";
import { ShareControls } from "./ShareControls";
import { useGamesText } from "./shared";

const L = (key: string) => `library.${key}`;

const SECTION_ICONS: Record<LibrarySection, LucideIcon> = {
  explore: Compass,
  mine: FolderHeart,
  favorites: Heart,
  community: Users,
  moderation: ShieldCheck,
};

export interface GamesLibraryProps {
  search: LibrarySearch;
  /** Replaces the URL search params (section, language, kind, level, query). */
  onSearch: (next: LibrarySearch) => void;
}

/**
 * /jogos: educational games library. Sections (explore/mine/favorites/community) combine with the
 * content-language filter. Cards carry metadata only (`game_library_list`, paginated); without the
 * library migration the original hub (own games under RLS) is shown unchanged.
 */
export function GamesLibrary({ search, onSearch }: GamesLibraryProps) {
  const { g, gf } = useGamesText();
  const { user } = useAuth();
  const { isSuperAdmin } = usePlan();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const section: LibrarySection =
    search.secao === "moderation" && !isSuperAdmin ? "explore" : (search.secao ?? "explore");
  const [queryText, setQueryText] = useState(search.q ?? "");
  const [navOpen, setNavOpen] = useState(false);
  const [chooser, setChooser] = useState(false);
  const [publishing, setPublishing] = useState<string | null>(null);
  const [reporting, setReporting] = useState<LibraryCard | null>(null);
  const [deleting, setDeleting] = useState<LibraryCard | null>(null);
  const [sharing, setSharing] = useState<GameRecord | null>(null);
  const [printing, setPrinting] = useState<string | null>(null);

  useEffect(() => setQueryText(search.q ?? ""), [search.q]);
  useEffect(() => {
    const id = setTimeout(() => {
      const q = queryText.trim() || undefined;
      if (q !== search.q) onSearch({ ...search, q });
    }, 350);
    return () => clearTimeout(id);
  }, [queryText]); // eslint-disable-line react-hooks/exhaustive-deps

  const listKey = [...LIBRARY_QUERY_KEY(user?.id), section, search.idioma, search.tipo, search.nivel, search.q] as const;
  const library = useInfiniteQuery({
    queryKey: listKey,
    queryFn: ({ pageParam }) => listLibrary({ ...search, secao: section }, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last: LibraryPage) => last.nextOffset ?? undefined,
    enabled: Boolean(user?.id) && section !== "moderation",
    retry: false,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY(user?.id) });
    void queryClient.invalidateQueries({ queryKey: GAMES_QUERY_KEY(user?.id) });
  };
  const failMessage = (e: unknown) =>
    g(e instanceof GameApiError && e.code === "subscription" ? "subscription" : L("actions.failed"));

  const patchCard = (id: string, patch: Partial<LibraryCard>) =>
    queryClient.setQueryData<InfiniteData<LibraryPage>>(listKey, (data) =>
      data
        ? {
            ...data,
            pages: data.pages.map((p) => ({
              ...p,
              items: p.items.map((c) => (c.id === id ? { ...c, ...patch } : c)),
            })),
          }
        : data,
    );
  const favorite = useMutation({
    mutationFn: (c: LibraryCard) => setFavorite(c.id, !c.isFavorite),
    onMutate: (c) => patchCard(c.id, { isFavorite: !c.isFavorite }),
    onSuccess: (_r, c) => {
      toast.success(g(L(c.isFavorite ? "actions.unfavorited" : "actions.favorited")));
      if (section === "favorites") invalidate();
    },
    onError: (e, c) => (patchCard(c.id, { isFavorite: c.isFavorite }), toast.error(failMessage(e))),
  });
  const copy = useMutation({
    mutationFn: (c: LibraryCard) =>
      copyFromLibrary(c.id, c.isOwner ? `${c.title} ${g("actions.copySuffix")}`.slice(0, 120) : undefined),
    onSuccess: (id) => {
      toast.success(g(L("actions.copied")));
      invalidate();
      void navigate({ to: "/jogos/$gameId/editar", params: { gameId: id } });
    },
    onError: (e) => toast.error(failMessage(e)),
  });
  const unpublish = useMutation({
    mutationFn: (c: LibraryCard) => setVisibility(c.id, "private"),
    onSuccess: () => (toast.success(g(L("actions.unpublished"))), invalidate()),
    onError: (e) => toast.error(failMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (c: LibraryCard) => deleteGame(c.id),
    onSuccess: () => (toast.success(g("actions.deleted")), invalidate()),
    onError: (e) => toast.error(failMessage(e)),
  });
  const openShare = useMutation({
    mutationFn: (c: LibraryCard) => getGame(c.id),
    onSuccess: setSharing,
    onError: (e) => toast.error(failMessage(e)),
  });

  // Library not installed in this database (migration pending): the original hub, unchanged.
  if (library.error instanceof GameApiError && library.error.code === "unavailable") return <GamesHub />;

  const cards = library.data?.pages.flatMap((p) => p.items) ?? [];
  const total = library.data?.pages[0]?.total ?? 0;
  const go = (patch: Partial<LibrarySearch>) => (setNavOpen(false), onSearch({ ...search, ...patch }));
  const filtered = Boolean(search.tipo || search.nivel || search.q);
  const pickKind = (kind: GameKind) =>
    void navigate({
      to: "/jogos/novo/$kind",
      params: { kind },
      search: search.idioma && search.idioma !== "other" ? { idioma: search.idioma } : {},
    });

  const nav = (
    <LibraryNav
      section={section}
      language={search.idioma}
      admin={isSuperAdmin}
      onSection={(secao) => go({ secao: secao === "explore" ? undefined : secao })}
      onLanguage={(idioma) => go({ idioma })}
    />
  );

  return (
    <div className="mx-auto w-full max-w-7xl">
      <header className="relative mb-6 overflow-hidden rounded-3xl border border-[#2F4114]/10 bg-gradient-to-br from-[#F7F3EC] via-[#F4F1E6] to-[#E8F0E3] px-5 py-6 sm:px-8 sm:py-8">
        <Leaves className="pointer-events-none absolute -right-6 -top-4 h-40 w-40 text-[#4C6B2A]/15 sm:h-56 sm:w-56" />
        <div className="relative flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#4C6B2A]">Bloom Games</p>
            <h1 className="font-outfit text-3xl font-extrabold tracking-tight text-[#1F2B0E] sm:text-4xl">
              {g(L("title"))}
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-[#3E4A2C] sm:text-base">{g(L("subtitle"))}</p>
          </div>
          <div className="flex w-full flex-col gap-2 sm:flex-row lg:w-auto">
            <div className="relative sm:flex-1 lg:w-80 lg:flex-none">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                type="search"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder={g(L("search"))}
                aria-label={g(L("search"))}
                className="h-11 rounded-full bg-white/90 pl-9"
              />
            </div>
            <Button size="lg" className="h-11 rounded-full" onClick={() => setChooser(true)}>
              <Plus className="mr-1.5 h-5 w-5" aria-hidden />
              {g(L("create"))}
            </Button>
          </div>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <aside className="hidden lg:block">
          <div className="sticky top-20">{nav}</div>
        </aside>

        <main className="min-w-0 space-y-4">
          <div className="flex items-center gap-2 lg:hidden">
            <Button variant="outline" className="rounded-full" onClick={() => setNavOpen(true)}>
              <Menu className="mr-1.5 h-4 w-4" aria-hidden />
              {g(L(`nav.${section}`))}
              {search.idioma && <span className="ml-1.5 font-bold">· {search.idioma === "other" ? g(L("nav.other")) : search.idioma.toUpperCase()}</span>}
            </Button>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="font-outfit text-xl font-bold">{g(L(`nav.${section}`))}</h2>
              <p className="text-sm text-muted-foreground">{g(L(`sectionHint.${section}`))}</p>
            </div>
            {section !== "moderation" && (
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label={g(L("filters.kind"))}
                  value={search.tipo ?? ""}
                  onChange={(e) => go({ tipo: (e.target.value || undefined) as GameKind | undefined })}
                  className="h-9 rounded-full border border-input bg-background px-3 text-sm"
                >
                  <option value="">{g(L("filters.allKinds"))}</option>
                  {GAME_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {g(`kinds.${k}.name`)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={g(L("filters.level"))}
                  value={search.nivel ?? ""}
                  onChange={(e) => go({ nivel: (e.target.value || undefined) as LibrarySearch["nivel"] })}
                  className="h-9 rounded-full border border-input bg-background px-3 text-sm"
                >
                  <option value="">{g(L("filters.allLevels"))}</option>
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
                {filtered && (
                  <Button variant="ghost" size="sm" className="rounded-full" onClick={() => (setQueryText(""), go({ tipo: undefined, nivel: undefined, q: undefined }))}>
                    {g(L("filters.clear"))}
                  </Button>
                )}
              </div>
            )}
          </div>

          {section === "moderation" ? (
            <ModerationPanel />
          ) : library.isPending ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <Skeleton key={i} className="h-72 rounded-3xl" />
              ))}
            </div>
          ) : library.isError ? (
            <div className="space-y-3 rounded-2xl border border-dashed p-6 text-center text-sm" role="alert">
              <p>{failMessage(library.error)}</p>
              <Button variant="outline" onClick={() => void library.refetch()}>
                {g("retry")}
              </Button>
            </div>
          ) : cards.length === 0 ? (
            <EmptyState
              text={g(L(`empty.${section}`))}
              action={
                section !== "favorites" ? (
                  <Button className="rounded-full" onClick={() => setChooser(true)}>
                    <Plus className="mr-1.5 h-4 w-4" aria-hidden />
                    {g(L("create"))}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <p className="text-xs font-semibold text-muted-foreground" aria-live="polite">
                {total === 1 ? g(L("result1")) : gf(L("results"), { n: total })}
              </p>
              <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="library-grid">
                {cards.map((card) => (
                  <GameCard
                    key={card.id}
                    card={card}
                    onFavorite={() => favorite.mutate(card)}
                    onCopy={() => copy.mutate(card)}
                    onPublish={() => setPublishing(card.id)}
                    onUnpublish={() => unpublish.mutate(card)}
                    onShare={() => openShare.mutate(card)}
                    onReport={() => setReporting(card)}
                    onPrint={() => setPrinting(card.id)}
                    onDelete={() => setDeleting(card)}
                  />
                ))}
              </ul>
              {library.hasNextPage && (
                <div className="flex justify-center pt-2">
                  <Button variant="outline" className="rounded-full" disabled={library.isFetchingNextPage} onClick={() => void library.fetchNextPage()}>
                    {g(L(library.isFetchingNextPage ? "loading" : "loadMore"))}
                  </Button>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetContent side="left" className="w-72 overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{g(L("nav.open"))}</SheetTitle>
          </SheetHeader>
          <div className="mt-4">{nav}</div>
        </SheetContent>
      </Sheet>

      <Dialog open={chooser} onOpenChange={setChooser}>
        <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{g("chooseTitle")}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {GAME_KINDS.map((kind) => (
              <KindCard key={kind} kind={kind} onPick={pickKind} />
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <PublishDialog gameId={publishing} onClose={() => setPublishing(null)} />
      <ReportDialog game={reporting} onClose={() => setReporting(null)} />
      <PrintActivityDialog gameId={printing} onClose={() => setPrinting(null)} />

      <Dialog open={Boolean(sharing)} onOpenChange={(o) => !o && setSharing(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{sharing?.title}</DialogTitle>
          </DialogHeader>
          {sharing && <ShareControls game={sharing} onChange={setSharing} />}
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(deleting)} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{g("actions.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {gf("actions.deleteBody", { title: deleting?.title ?? "" })}
              {deleting?.visibility === "published" && <> {g(L("actions.deletePublished"))}</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{g("actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction className="bg-rose-700 hover:bg-rose-800" onClick={() => deleting && remove.mutate(deleting)}>
              {g("actions.confirmDelete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function LibraryNav({
  section,
  language,
  admin,
  onSection,
  onLanguage,
}: {
  section: LibrarySection;
  language: LanguageFilter | undefined;
  admin: boolean;
  onSection: (s: LibrarySection) => void;
  onLanguage: (l: LanguageFilter | undefined) => void;
}) {
  const { g, lang } = useGamesText();
  const sections: LibrarySection[] = ["explore", "mine", "favorites", "community", ...(admin ? (["moderation"] as const) : [])];
  const item = (active: boolean) =>
    cn(
      "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-semibold transition-colors",
      active ? "bg-[#2F4114] text-white shadow-sm" : "text-foreground/80 hover:bg-[#E8F0E3]",
    );
  return (
    <nav aria-label={g(L("nav.library"))} className="space-y-6" data-testid="library-nav">
      <div className="space-y-1">
        <p className="px-3 text-[0.7rem] font-bold uppercase tracking-[0.16em] text-muted-foreground">{g(L("nav.library"))}</p>
        {sections.map((s) => {
          const Icon = SECTION_ICONS[s];
          return (
            <button key={s} type="button" className={item(section === s)} aria-current={section === s ? "page" : undefined} onClick={() => onSection(s)}>
              <Icon className="h-4 w-4" aria-hidden />
              {g(L(`nav.${s}`))}
            </button>
          );
        })}
      </div>
      <div className="space-y-1">
        <p className="flex items-center gap-1.5 px-3 text-[0.7rem] font-bold uppercase tracking-[0.16em] text-muted-foreground">
          <Languages className="h-3.5 w-3.5" aria-hidden />
          {g(L("nav.languages"))}
        </p>
        <button type="button" className={item(!language)} aria-pressed={!language} onClick={() => onLanguage(undefined)}>
          <Globe2 className="h-4 w-4" aria-hidden />
          {g(L("nav.allLanguages"))}
        </button>
        {LANGUAGE_FILTERS.map((code) => (
          <button key={code} type="button" className={item(language === code)} aria-pressed={language === code} onClick={() => onLanguage(code)}>
            <span className={cn("inline-flex h-5 w-7 items-center justify-center rounded-md text-[0.65rem] font-extrabold", language === code ? "bg-white/20" : "bg-[#E8F0E3] text-[#2F4114]")}>
              {code === "other" ? "…" : code.toUpperCase()}
            </span>
            {code === "other" ? g(L("nav.other")) : languageName(code, uiLocale(lang))}
          </button>
        ))}
      </div>
      <Sprout className="mx-3 h-10 w-10 opacity-40" />
    </nav>
  );
}

function GameCard({
  card,
  onFavorite,
  onCopy,
  onPublish,
  onUnpublish,
  onShare,
  onReport,
  onDelete,
  onPrint,
}: {
  card: LibraryCard;
  onFavorite: () => void;
  onCopy: () => void;
  onPublish: () => void;
  onUnpublish: () => void;
  onShare: () => void;
  onReport: () => void;
  onDelete: () => void;
  onPrint: () => void;
}) {
  const { g, gf } = useGamesText();
  const meta = KIND_META[card.kind];
  const Icon = meta.icon;
  const playable = card.status === "ready" && !(card.removed && !card.isOwner);
  const details = [
    g(`kinds.${card.kind}.name`),
    gf("items", { n: card.itemCount }),
    card.meta.level,
    card.meta.audience ? g(L(`audiences.${card.meta.audience}`)) : null,
  ].filter(Boolean);
  return (
    <li className="group flex flex-col overflow-hidden rounded-3xl border border-border/70 bg-card shadow-[var(--shadow-sm)] transition-shadow hover:shadow-md" data-testid="library-card">
      <div className={cn("relative h-36 overflow-hidden px-4 pb-3 pt-4", meta.tone)}>
        <Leaves className="pointer-events-none absolute -bottom-6 -right-4 h-28 w-28 opacity-[0.12]" />
        <div className="relative flex items-start justify-between gap-2">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white/70 shadow-sm">
            <Icon className="h-5 w-5" aria-hidden />
          </span>
          <div className="flex items-center gap-1.5">
            <LanguageBadge code={card.meta.language} />
            <button
              type="button"
              onClick={onFavorite}
              aria-pressed={card.isFavorite}
              aria-label={`${g(L(card.isFavorite ? "actions.unfavorite" : "actions.favorite"))}: ${card.title}`}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white/80 shadow-sm transition hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Heart className={cn("h-4 w-4", card.isFavorite ? "fill-rose-600 text-rose-600" : "text-foreground/60")} aria-hidden />
            </button>
          </div>
        </div>
        <ul className="relative mt-3 flex flex-wrap gap-1.5" aria-hidden>
          {card.preview.slice(0, 4).map((p, i) => (
            <li key={i} className="max-w-[10rem] truncate rounded-lg bg-white/75 px-2 py-1 text-xs font-semibold shadow-sm">
              {p}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-start gap-2">
          <h3 className="line-clamp-2 flex-1 font-outfit text-base font-bold leading-snug text-foreground" title={card.title}>
            {card.title}
          </h3>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="-mr-2 -mt-1 h-8 w-8 shrink-0" aria-label={`${g(L("actions.more"))}: ${card.title}`}>
                <MoreHorizontal className="h-4 w-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {card.isOwner ? (
                <>
                  <MenuLink to={card.id} icon={Pencil} label={g(L("actions.edit"))} />
                  <DropdownMenuItem onSelect={onCopy}>
                    <Copy className="mr-2 h-4 w-4" aria-hidden />
                    {g(L("actions.duplicate"))}
                  </DropdownMenuItem>
                  {card.status === "ready" && (
                    <DropdownMenuItem onSelect={onShare}>
                      <Link2 className="mr-2 h-4 w-4" aria-hidden />
                      {g(L("actions.share"))}
                    </DropdownMenuItem>
                  )}
                  {!card.removed &&
                    (card.visibility === "published" ? (
                      <DropdownMenuItem onSelect={onUnpublish}>
                        <Lock className="mr-2 h-4 w-4" aria-hidden />
                        {g(L("actions.unpublish"))}
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onSelect={onPublish}>
                        <Globe2 className="mr-2 h-4 w-4" aria-hidden />
                        {g(L("actions.publish"))}
                      </DropdownMenuItem>
                    ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-rose-700 focus:text-rose-800" onSelect={onDelete}>
                    <Trash2 className="mr-2 h-4 w-4" aria-hidden />
                    {g(L("actions.delete"))}
                  </DropdownMenuItem>
                </>
              ) : (
                <>
                  <DropdownMenuItem onSelect={onCopy}>
                    <Copy className="mr-2 h-4 w-4" aria-hidden />
                    {g(L("actions.useTemplate"))}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={onFavorite}>
                    <Heart className="mr-2 h-4 w-4" aria-hidden />
                    {g(L(card.isFavorite ? "actions.unfavorite" : "actions.favorite"))}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-rose-700 focus:text-rose-800" onSelect={onReport}>
                    <Flag className="mr-2 h-4 w-4" aria-hidden />
                    {g(L("actions.report"))}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <p className="text-xs text-muted-foreground">{details.join(" · ")}</p>
        {card.description && <p className="line-clamp-2 text-sm text-foreground/75">{card.description}</p>}
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
          {card.isOwner ? (
            <LifecycleBadge status={card.status} visibility={card.visibility} removed={card.removed} />
          ) : (
            <span className="truncate text-xs font-semibold text-[#4C6B2A]">
              {card.authorName ? gf(L("by"), { name: card.authorName }) : g(L("byUnknown"))}
            </span>
          )}
          {card.meta.theme && <span className="truncate rounded-full bg-secondary px-2 py-0.5 text-[0.7rem] font-semibold">{card.meta.theme}</span>}
        </div>
        <div className="flex gap-2 pt-1">
          {playable && (
            <Button asChild size="sm" className="flex-1 rounded-full">
              <Link
                to="/jogos/$gameId/jogar"
                params={{ gameId: card.id }}
                {...NEW_TAB}
                aria-label={`${g(L("actions.play"))}: ${card.title} (${g("immersive.opensNewTab")})`}
              >
                <Play className="mr-1.5 h-4 w-4" aria-hidden />
                {g(L("actions.play"))}
              </Link>
            </Button>
          )}
          {card.isOwner ? (
            <Button asChild variant="outline" size="sm" className="flex-1 rounded-full">
              <Link to="/jogos/$gameId/editar" params={{ gameId: card.id }}>
                <Pencil className="mr-1.5 h-4 w-4" aria-hidden />
                {g(L("actions.edit"))}
              </Link>
            </Button>
          ) : (
            <Button variant="outline" size="sm" className="flex-1 rounded-full" onClick={onCopy}>
              <Copy className="mr-1.5 h-4 w-4" aria-hidden />
              {g(L("actions.useTemplate"))}
            </Button>
          )}
          {playable && (
            <Button
              variant="outline"
              size="icon"
              className="h-9 w-9 shrink-0 rounded-full"
              onClick={onPrint}
              aria-label={`${g("print.action")}: ${card.title}`}
              title={g("print.action")}
              data-testid="card-print"
            >
              <Printer className="h-4 w-4" aria-hidden />
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}

function MenuLink({ to, icon: Icon, label }: { to: string; icon: LucideIcon; label: ReactNode }) {
  return (
    <DropdownMenuItem asChild>
      <Link to="/jogos/$gameId/editar" params={{ gameId: to }}>
        <Icon className="mr-2 h-4 w-4" aria-hidden />
        {label}
      </Link>
    </DropdownMenuItem>
  );
}

/** Decorative botanical branch (inline SVG, inherits color). */
function Leaves({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" className={className} aria-hidden fill="currentColor">
      <path d="M20 110C40 80 60 55 100 20" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" />
      <path d="M44 78c-14-2-22-12-22-26 14 1 23 11 22 26Z" />
      <path d="M58 60c-4-14 2-26 15-31 4 14-2 26-15 31Z" />
      <path d="M62 62c14-4 26 2 31 15-14 4-26-2-31-15Z" />
      <path d="M80 40c-2-12 4-21 15-24 2 12-4 21-15 24Z" />
      <path d="M40 84c12-5 24-1 30 10-12 5-24 1-30-10Z" />
    </svg>
  );
}

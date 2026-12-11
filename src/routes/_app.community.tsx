import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Bookmark, Contact, Droplets, MessageSquare, Newspaper, Plus, Search, Send, Sprout, Trash2, Trophy } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { supabase } from "@/lib/supabase";
import { reportUserError } from "@/lib/user-error";
import {
  communityFilterCounts,
  countNeedsHelp,
  filterCommunityPosts,
  normalizeCommunityTopic,
  visibleCommunityFilters,
  type CommunityFilter,
  type CommunityTopic,
} from "@/lib/community-topics";
import { fetchCommunityPostRows } from "@/lib/community-feed";
import { CommunityFilterBar } from "@/components/community/CommunityFilterBar";
import { CommunityTopicPicker } from "@/components/community/CommunityTopicPicker";
import { CommunitySaveButton } from "@/components/community/CommunitySaveButton";
import { CommunityBlocks, CommunityLayoutToggle, type CommunityLayout } from "@/components/community/CommunityBlocks";
import { fetchSavedPostIds, savePost, unsavePost } from "@/lib/community-saved";
import { PageHeader } from "@/components/bloom/PageHeader";
import { InfoTooltip } from "@/components/bloom/InfoTooltip";
import { MyContactsPage } from "@/components/bloom/contacts/MyContactsPage";
import { parseContactsTab, type ContactsUrlTab } from "@/lib/notification-targets";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export const Route = createFileRoute("/_app/community")({
  head: () => ({
    meta: [
      { title: "Comunidade · Bloom" },
      { name: "description", content: "Professores compartilhando ideias, dúvidas e dicas na Bloom." },
      { property: "og:title", content: "Comunidade · Bloom" },
      { property: "og:description", content: "Professores compartilhando ideias, dúvidas e dicas na Bloom." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  // ?post= focuses a post; ?view=contacts opens the My Contacts tab (?tab= selects its list);
  // ?view=saved opens the teacher's saved posts (same feed, filtered by the existing saves).
  validateSearch: (search: Record<string, unknown>): { post?: string; view?: "contacts" | "saved"; tab?: ContactsUrlTab } => {
    if (search.view === "contacts") {
      const tab = parseContactsTab(search.tab);
      return { view: "contacts", ...(tab ? { tab } : {}) };
    }
    if (search.view === "saved") return { view: "saved" };
    return typeof search.post === "string" && search.post ? { post: search.post } : {};
  },
  component: CommunityPage,
});

type Author = { full_name: string | null; avatar_url: string | null } | null;

interface PublicTeacherProfile {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
}

async function fetchPublicTeacherProfiles(): Promise<Map<string, PublicTeacherProfile>> {
  const map = new Map<string, PublicTeacherProfile>();
  const { data, error } = await supabase.rpc("get_public_teacher_profiles");
  if (error) return map;
  for (const row of (Array.isArray(data) ? data : []) as any[]) {
    if (row?.id) map.set(String(row.id), { id: String(row.id), full_name: row.full_name ?? null, avatar_url: row.avatar_url ?? null });
  }
  return map;
}

interface Post {
  id: string;
  author_id: string;
  title: string;
  content: string;
  tags: string[];
  /** null for posts created before topics existed (shown without a label). */
  topic: CommunityTopic | null;
  created_at: string;
  author: Author;
  waterCount: number;
  wateredByMe: boolean;
  commentCount: number;
  /** Private: saved by the current teacher. */
  savedByMe: boolean;
}

interface Comment {
  id: string;
  post_id: string;
  author_id: string;
  content: string;
  created_at: string;
  author: Author;
}

type Period = "week" | "month" | "year" | "all";

interface LeaderRow {
  teacherId: string;
  name: string | null;
  avatar: string | null;
  points: number;
  position: number;
}

function initials(name: string | null | undefined) {
  if (!name) return "?";
  return name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
}

function Avatar({ name, url, size = 9 }: { name: string | null | undefined; url?: string | null; size?: number }) {
  const cls = size === 9 ? "h-9 w-9 text-xs" : "h-7 w-7 text-[0.625rem]";
  if (url) return <img src={url} alt={name ?? ""} className={`${cls} rounded-full object-cover shrink-0`} />;
  return (
    <div className={`${cls} rounded-full bg-lilac-soft text-foreground font-semibold flex items-center justify-center shrink-0`}>
      {initials(name)}
    </div>
  );
}

function CommunityPage() {
  const { user } = useAuth();
  const { t, lang } = useLanguage();
  const userId = user?.id;
  const locale = lang === "pt" ? "pt-BR" : "en-US";
  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });

  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [search, setSearch] = useState("");
  const [busyWater, setBusyWater] = useState<Set<string>>(new Set());

  const [openComments, setOpenComments] = useState<string | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const [sendingComment, setSendingComment] = useState(false);

  const [newOpen, setNewOpen] = useState(false);
  const [form, setForm] = useState<{ title: string; content: string; tags: string; topic: CommunityTopic | null }>({ title: "", content: "", tags: "", topic: null });
  const [topicError, setTopicError] = useState(false);
  const [filter, setFilter] = useState<CommunityFilter>("all");
  // False only while the topic column migration is not applied yet: legacy read, no topic on publish.
  const [topicsEnabled, setTopicsEnabled] = useState(true);
  // False until the saved-posts table is confirmed (hidden while the migration is not applied).
  const [savedEnabled, setSavedEnabled] = useState(false);
  const [busySave, setBusySave] = useState<Set<string>>(new Set());
  const [publishing, setPublishing] = useState(false);

  const [period, setPeriod] = useState<Period>("week");
  const [leaders, setLeaders] = useState<LeaderRow[]>([]);
  const [leadersLoading, setLeadersLoading] = useState(true);

  const loadPosts = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    // Falls back to the previous read while the topic migration is not applied.
    const { data, error, topicsEnabled: hasTopics } = await fetchCommunityPostRows();
    setTopicsEnabled(hasTopics);
    if (error) {
      reportUserError(error, t("communityV1.loadError"));
      setLoadError(true);
      setLoading(false);
      return;
    }
    const ids = (data ?? []).map((p: any) => p.id);
    const profilesMap = await fetchPublicTeacherProfiles();
    let savedIds = new Set<string>();
    let reactions: { post_id: string; user_id: string }[] = [];
    let commentRows: { post_id: string }[] = [];
    // Own saved posts: hidden (not an error) only while the table does not exist; any other failure
    // (permission, connection) is a load error like reactions/comments.
    const savedRead = userId ? fetchSavedPostIds(userId) : Promise.resolve({ ids: new Set<string>(), error: null, savedEnabled: false });
    if (ids.length) {
      const [r, c, sv] = await Promise.all([
        supabase.from("reactions").select("post_id, user_id").eq("type", "water").in("post_id", ids),
        supabase.from("comments").select("post_id").in("post_id", ids),
        savedRead,
      ]);
      if (r.error || c.error || sv.error) {
        reportUserError(r.error ?? c.error ?? sv.error, t("communityV1.loadError"));
        setLoadError(true);
        setLoading(false);
        return;
      }
      reactions = (r.data ?? []) as any;
      commentRows = (c.data ?? []) as any;
      savedIds = sv.ids;
      setSavedEnabled(sv.savedEnabled);
    } else {
      const sv = await savedRead;
      if (sv.error) {
        reportUserError(sv.error, t("communityV1.loadError"));
        setLoadError(true);
        setLoading(false);
        return;
      }
      setSavedEnabled(sv.savedEnabled);
    }
    setPosts(
      (data ?? []).map((p: any) => {
        const rs = reactions.filter((x) => x.post_id === p.id);
        return {
          id: p.id,
          author_id: p.author_id,
          title: p.title,
          content: p.content,
          tags: p.tags ?? [],
          topic: normalizeCommunityTopic(p.topic),
          created_at: p.created_at,
          author: profilesMap.get(String(p.author_id)) ?? null,
          waterCount: rs.length,
          wateredByMe: !!userId && rs.some((x) => x.user_id === userId),
          commentCount: commentRows.filter((x) => x.post_id === p.id).length,
          savedByMe: savedIds.has(p.id),
        };
      }),
    );
    setLoading(false);
  }, [userId, t]);

  const loadLeaders = useCallback(async (p: Period) => {
    setLeadersLoading(true);
    const { data, error } = await supabase.rpc("get_community_leaderboard", { period_type: p, result_limit: 10 });
    if (error) {
      reportUserError(error, t("communityV1.loadError"));
      setLeaders([]);
    } else {
      const rows = (Array.isArray(data) ? data : []) as any[];
      setLeaders(
        rows
          .map((r, i) => ({
            teacherId: r.teacher_id ?? r.user_id ?? r.id ?? String(i),
            name: r.full_name ?? r.name ?? null,
            avatar: r.avatar_url ?? null,
            points: Number(r.points ?? r.total_points ?? r.reputation_points ?? r.score ?? 0),
            position: Number(r.position ?? r.rank ?? r.ranking_position ?? i + 1),
          }))
          .filter((r) => r.points > 0)
          .slice(0, 10),
      );
    }
    setLeadersLoading(false);
  }, [t]);

  useEffect(() => {
    loadPosts();
  }, [loadPosts]);

  useEffect(() => {
    loadLeaders(period);
  }, [period, loadLeaders]);

  const toggleWater = async (post: Post) => {
    if (!userId) return toast.error(t("communityV1.loginRequired"));
    if (busyWater.has(post.id)) return;
    setBusyWater((s) => new Set(s).add(post.id));
    const { error } = post.wateredByMe
      ? await supabase.from("reactions").delete().eq("user_id", userId).eq("post_id", post.id).eq("type", "water")
      : await supabase.from("reactions").insert({ user_id: userId, post_id: post.id, type: "water" });
    if (error) {
      toast.error(reportUserError(error, t("communityV1.actionError")));
    } else {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id
            ? { ...p, wateredByMe: !post.wateredByMe, waterCount: p.waterCount + (post.wateredByMe ? -1 : 1) }
            : p,
        ),
      );
      loadLeaders(period);
    }
    setBusyWater((s) => {
      const n = new Set(s);
      n.delete(post.id);
      return n;
    });
  };

  // Private bookmark: optimistic toggle, reverted with the real error if the write fails.
  // Touches only community_saved_posts (no reactions, points or notifications).
  const toggleSave = async (post: Post) => {
    if (!userId) return toast.error(t("communityV1.loginRequired"));
    if (busySave.has(post.id)) return;
    const next = !post.savedByMe;
    const setSaved = (value: boolean) =>
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, savedByMe: value } : p)));
    setBusySave((s) => new Set(s).add(post.id));
    setSaved(next);
    const { error } = next ? await savePost(userId, post.id) : await unsavePost(userId, post.id);
    if (error) {
      setSaved(!next);
      toast.error(reportUserError(error, t("communityV1.actionError")));
    }
    setBusySave((s) => {
      const n = new Set(s);
      n.delete(post.id);
      return n;
    });
  };

  const loadComments = async (postId: string) => {
    setCommentsLoading(true);
    const { data, error } = await supabase
      .from("comments")
      .select("id, post_id, author_id, content, created_at")
      .eq("post_id", postId)
      .order("created_at", { ascending: true });
    if (error) {
      toast.error(reportUserError(error, t("communityV1.loadError")));
      setComments([]);
    } else {
      const profilesMap = await fetchPublicTeacherProfiles();
      setComments(
        (data ?? []).map((c: any) => ({ ...c, author: profilesMap.get(String(c.author_id)) ?? null })),
      );
    }
    setCommentsLoading(false);
  };

  const toggleComments = (postId: string) => {
    if (openComments === postId) {
      setOpenComments(null);
      return;
    }
    setOpenComments(postId);
    setCommentDraft("");
    setComments([]);
    loadComments(postId);
  };

  const { post: focusPost, view, tab: contactsTab } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const contactsView = view === "contacts";
  // "Salvos" is a section of the side menu: the same feed and posts, filtered by the saves already loaded.
  const savedView = view === "saved";
  const [handledFocus, setHandledFocus] = useState<string | null>(null);
  useEffect(() => {
    if (!focusPost || loading || handledFocus === focusPost) return;
    if (!posts.some((p) => p.id === focusPost)) return;
    setHandledFocus(focusPost);
    setSearch("");
    if (openComments !== focusPost) {
      setOpenComments(focusPost);
      setCommentDraft("");
      setComments([]);
      loadComments(focusPost);
    }
    requestAnimationFrame(() =>
      document.getElementById(`post-${focusPost}`)?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusPost, loading, posts]);

  const syncCommentCount = (postId: string, delta: number) =>
    setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, commentCount: Math.max(0, p.commentCount + delta) } : p)));

  const sendComment = async (postId: string) => {
    if (!userId) return toast.error(t("communityV1.loginRequired"));
    const content = commentDraft.trim();
    if (!content) return;
    setSendingComment(true);
    const { error } = await supabase.from("comments").insert({ post_id: postId, author_id: userId, content });
    setSendingComment(false);
    if (error) return toast.error(reportUserError(error, t("communityV1.actionError")));
    setCommentDraft("");
    syncCommentCount(postId, 1);
    loadComments(postId);
    loadLeaders(period);
  };

  const deleteComment = async (c: Comment) => {
    if (!userId || c.author_id !== userId) return;
    if (!window.confirm(t("communityV1.confirmDeleteComment"))) return;
    const { error } = await supabase.from("comments").delete().eq("id", c.id).eq("author_id", userId);
    if (error) return toast.error(reportUserError(error, t("communityV1.actionError")));
    setComments((prev) => prev.filter((x) => x.id !== c.id));
    syncCommentCount(c.post_id, -1);
    loadLeaders(period);
  };

  const publish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) return toast.error(t("communityV1.loginRequired"));
    const title = form.title.trim();
    const content = form.content.trim();
    if (!title || !content) return;
    if (topicsEnabled && !form.topic) {
      setTopicError(true);
      return;
    }
    const tags = form.tags.split(",").map((s) => s.trim()).filter(Boolean);
    setPublishing(true);
    const { error } = await supabase
      .from("community_posts")
      .insert({ author_id: userId, title, content, tags, ...(topicsEnabled ? { topic: form.topic } : {}) });
    setPublishing(false);
    if (error) return toast.error(reportUserError(error, t("communityV1.actionError")));
    toast.success(t("communityV1.published"));
    setForm({ title: "", content: "", tags: "", topic: null });
    setTopicError(false);
    setNewOpen(false);
    loadPosts();
  };

  const visible = useMemo(() => filterCommunityPosts(posts, savedView ? "saved" : filter, search), [posts, filter, search, savedView]);
  // "Blocos" (categories as tiles) or "Feed" (posts list); switching never reloads anything.
  const [layout, setLayout] = useState<CommunityLayout>("feed");
  const helpCount = useMemo(() => countNeedsHelp(posts), [posts]);
  // "Salvos" lives in the side menu (not in the category bar or the "Blocos" tiles).
  const filters = useMemo(() => visibleCommunityFilters({ topics: topicsEnabled, saved: false }), [topicsEnabled]);
  const blockCounts = useMemo(() => communityFilterCounts(posts, filters, search), [posts, filters, search]);
  // A filter that is no longer available falls back to "Tudo".
  useEffect(() => {
    if (!filters.includes(filter)) setFilter("all");
  }, [filters, filter]);
  // Saved posts unavailable (table not applied): the Salvos section returns to Publicações.
  useEffect(() => {
    if (savedView && !loading && !savedEnabled) void navigate({ search: {}, replace: true });
  }, [savedView, loading, savedEnabled, navigate]);
  const emptyFilterText = search.trim()
    ? t("communityV1.noResults")
    : filter === "help"
      ? t("communityV1.emptyHelp")
      : savedView || filter === "saved"
        ? t("communityV1.emptySaved")
        : t("communityV1.emptyTopic");

  const periods: Period[] = ["week", "month", "year", "all"];
  const medal = (pos: number) =>
    pos === 1
      ? "bg-accent text-accent-foreground"
      : pos === 2
        ? "bg-primary text-primary-foreground"
        : pos === 3
          ? "bg-lilac text-lilac-foreground"
          : "bg-muted text-muted-foreground";

  return (
    <div className="space-y-5 pb-12">
      <PageHeader
        // Phones: one column, so the title shows in full and the button sits below it.
        className="grid-cols-1"
        title={t("communityV1.title")}
        titleAddon={<InfoTooltip label={`${t("globalUi.aboutPage")} ${t("communityV1.title")}`} text={t("communityV1.description")} className="text-muted-foreground" />}
        actions={contactsView ? undefined : (
          <Button onClick={() => setNewOpen(true)} className="gap-1.5">
            <Plus className="w-4 h-4" /> {t("communityV1.newPost")}
          </Button>
        )}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px] items-start">
        {contactsView ? (
          <section className="min-w-0" data-testid="community-contacts">
            <MyContactsPage embedded tab={contactsTab ?? "contacts"} onTabChange={(next) => void navigate({ search: { view: "contacts", tab: next }, replace: true })} />
          </section>
        ) : (
        /* Feed */
        <section className="space-y-4 min-w-0">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder={t("communityV1.searchPlaceholder")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 bg-card"
              />
            </div>
            {!savedView && filters.length > 1 && <CommunityLayoutToggle value={layout} onChange={setLayout} t={t} />}
          </div>

          {/* Blocos: the categories as tiles (the filter bar would repeat them, so it is hidden here). */}
          {!savedView && layout === "blocks" && filters.length > 1 && !loading && !loadError ? (
            <CommunityBlocks filters={filters} counts={blockCounts} active={filter} t={t}
              onOpen={(next) => { setFilter(next); setLayout("feed"); }} />
          ) : (<>
          {!savedView && filters.length > 1 && (
            <CommunityFilterBar value={filter} onChange={setFilter} helpCount={helpCount} t={t} filters={filters} />
          )}
          {!savedView && topicsEnabled && filter === "help" && (
            <p className="text-xs text-muted-foreground">{t("communityV1.helpHint")}</p>
          )}

          {loading ? (
            <p className="text-sm text-muted-foreground text-center py-10">{t("communityV1.loading")}</p>
          ) : loadError ? (
            <div className="rounded-2xl border border-border bg-card p-8 text-center space-y-3">
              <p className="text-sm text-muted-foreground">{t("communityV1.loadError")}</p>
              <Button variant="outline" size="sm" onClick={loadPosts}>{t("communityV1.retry")}</Button>
            </div>
          ) : posts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center space-y-3">
              <Sprout className="w-8 h-8 mx-auto text-primary" />
              <h3 className="font-display font-semibold">{t("communityV1.emptyTitle")}</h3>
              <p className="text-sm text-muted-foreground">{t("communityV1.emptyBody")}</p>
              <Button onClick={() => setNewOpen(true)} className="gap-1.5">
                <Plus className="w-4 h-4" /> {t("communityV1.newPost")}
              </Button>
            </div>
          ) : visible.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-10">{emptyFilterText}</p>
          ) : (
            visible.map((post) => (
              <article
                key={post.id}
                id={`post-${post.id}`}
                data-community-post=""
                className={`rounded-xl border bg-card px-4 pt-4 pb-2 sm:px-5 sm:pt-5 scroll-mt-24 transition-shadow ${focusPost === post.id ? "border-primary ring-2 ring-primary/30" : "border-border"}`}
              >
                {/* 1–2. Author (avatar, name + date together) and the category on the right. */}
                <header className="flex items-center gap-3">
                  <Avatar name={post.author?.full_name} url={post.author?.avatar_url} />
                  <div className="min-w-0 flex-1 leading-tight">
                    <p className="text-sm font-medium truncate">{post.author?.full_name || t("communityV1.unnamed")}</p>
                    <p className="text-xs text-muted-foreground">{fmtDate(post.created_at)}</p>
                  </div>
                  {post.topic && (
                    <Badge variant="outline" className="shrink-0 font-semibold">{t(`communityV1.topics.${post.topic}`)}</Badge>
                  )}
                </header>
                {/* 3–4. Title (most prominent) close to its content. */}
                <div className="mt-3 space-y-1.5">
                  <h3 className="font-display font-semibold text-lg leading-snug">{post.title}</h3>
                  <p className="text-sm leading-relaxed text-foreground/85 whitespace-pre-line">{post.content}</p>
                </div>
                {/* 5. Tags. */}
                {post.tags.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {post.tags.map((tag) => (
                      <Badge key={tag} variant="secondary" className="font-normal">#{tag}</Badge>
                    ))}
                  </div>
                )}
                {/* 6. Actions: secondary, after a very soft divider, still easy to click. */}
                <div data-community-actions="" className="mt-3 flex flex-wrap items-center gap-x-1 gap-y-1 border-t border-border/50 pt-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    className={`gap-1.5 ${post.wateredByMe ? "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary" : "text-muted-foreground hover:text-foreground"}`}
                    disabled={busyWater.has(post.id)}
                    onClick={() => toggleWater(post)}
                    aria-pressed={post.wateredByMe}
                  >
                    <Droplets className="w-4 h-4" />
                    {post.wateredByMe ? t("communityV1.watered") : t("communityV1.water")}
                    <span className="tabular-nums">· {post.waterCount}</span>
                  </Button>
                  <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground hover:text-foreground" onClick={() => toggleComments(post.id)}>
                    <MessageSquare className="w-4 h-4" />
                    {openComments === post.id ? t("communityV1.hideComments") : t("communityV1.comments")}
                    <span className="tabular-nums">· {post.commentCount}</span>
                  </Button>
                  {savedEnabled && (
                    <span className="ml-auto">
                    <CommunitySaveButton
                      saved={post.savedByMe}
                      busy={busySave.has(post.id)}
                      onToggle={() => toggleSave(post)}
                      t={t}
                    />
                    </span>
                  )}
                </div>

                {openComments === post.id && (
                  <div className="mt-2 mb-2 border-t border-border/50 pt-3 space-y-3">
                    {commentsLoading ? (
                      <p className="text-xs text-muted-foreground">{t("communityV1.loading")}</p>
                    ) : comments.length === 0 ? (
                      <p className="text-xs text-muted-foreground">{t("communityV1.noComments")}</p>
                    ) : (
                      <ul className="space-y-3">
                        {comments.map((c) => (
                          <li key={c.id} className="flex gap-2.5">
                            <Avatar name={c.author?.full_name} url={c.author?.avatar_url} size={7} />
                            <div className="flex-1 min-w-0 rounded-xl bg-muted/60 px-3 py-2">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-xs font-medium truncate">
                                  {c.author?.full_name || t("communityV1.unnamed")}
                                  <span className="ml-2 font-normal text-muted-foreground">{fmtDate(c.created_at)}</span>
                                </p>
                                {c.author_id === userId && (
                                  <button
                                    type="button"
                                    onClick={() => deleteComment(c)}
                                    className="text-muted-foreground hover:text-destructive"
                                    aria-label={t("communityV1.delete")}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                              <p className="text-sm whitespace-pre-line mt-0.5">{c.content}</p>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                    <form
                      className="flex gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        sendComment(post.id);
                      }}
                    >
                      <Input
                        value={commentDraft}
                        onChange={(e) => setCommentDraft(e.target.value)}
                        placeholder={t("communityV1.commentPlaceholder")}
                      />
                      <Button type="submit" size="sm" disabled={sendingComment || !commentDraft.trim()} className="gap-1.5">
                        <Send className="w-4 h-4" /> {t("communityV1.send")}
                      </Button>
                    </form>
                  </div>
                )}
              </article>
            ))
          )}
          </>)}
        </section>
        )}

        {/* Right column: Top contributors, then the Posts / My Contacts switch. */}
        {/* Phones: the Posts / My Contacts switch goes first and the ranking after the content; desktop: one sticky column. */}
        <div className="contents lg:block lg:space-y-4 lg:sticky lg:top-4" data-testid="community-sidebar">
        {/* Leaderboard */}
        <aside className="rounded-xl border border-border bg-card p-4 space-y-3" data-testid="community-top-contributors">
          <div>
            <div className="flex items-center gap-2">
              <Trophy className="w-4 h-4 text-accent" />
              <h2 className="font-display font-semibold text-sm">{t("communityV1.highlights")}</h2>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("communityV1.highlightsSubtitle")}</p>
          </div>
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-muted p-1">
            {periods.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`rounded-lg py-1 text-xs font-medium transition-colors ${
                  period === p ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t(`communityV1.${p}`)}
              </button>
            ))}
          </div>
          {leadersLoading ? (
            <p className="text-xs text-muted-foreground py-4 text-center">{t("communityV1.loading")}</p>
          ) : leaders.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4 text-center">{t("communityV1.leaderboardEmpty")}</p>
          ) : (
            <ol className="space-y-1.5">
              {leaders.map((l) => {
                const me = l.teacherId === userId;
                return (
                  <li
                    key={l.teacherId}
                    className={`flex items-center gap-2.5 rounded-xl px-2 py-1.5 ${me ? "bg-primary/10 ring-1 ring-primary/30" : ""}`}
                  >
                    <span className={`h-6 w-6 rounded-full text-[0.6875rem] font-bold flex items-center justify-center shrink-0 ${medal(l.position)}`}>
                      {l.position}
                    </span>
                    <Avatar name={l.name} url={l.avatar} size={7} />
                    <span className="flex-1 truncate text-sm">
                      {l.name || t("communityV1.unnamed")}
                      {me && <span className="ml-1 text-xs text-primary font-medium">({t("communityV1.you")})</span>}
                    </span>
                    <span className="text-xs font-semibold tabular-nums">
                      {l.points} {t("communityV1.points")}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </aside>

        {/* Community sections, below the leaderboard: posts, My Contacts (?view=contacts) or Saved (?view=saved). */}
        <nav aria-label={t("communityV1.sectionsLabel")} className={`order-first grid ${savedEnabled ? "grid-cols-3" : "grid-cols-2"} gap-1 rounded-xl border border-border bg-card p-1 lg:order-none lg:grid-cols-1`} data-testid="community-tabs">
          {([
            { id: "feed", icon: Newspaper, label: t("communityV1.postsTab"), active: !contactsView && !savedView, search: {} },
            { id: "contacts", icon: Contact, label: t("contacts.title"), active: contactsView, search: { view: "contacts" as const } },
            ...(savedEnabled ? [{ id: "saved", icon: Bookmark, label: t("communityV1.filterSaved"), active: savedView, search: { view: "saved" as const } }] : []),
          ]).map((item) => (
            <button key={item.id} type="button" aria-current={item.active ? "page" : undefined} data-testid={`community-tab-${item.id}`}
              onClick={() => { if (!item.active) void navigate({ search: item.search }); }}
              className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors lg:justify-start ${
                item.active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}>
              <item.icon className="h-4 w-4 shrink-0" aria-hidden /> <span className="truncate">{item.label}</span>
            </button>
          ))}
        </nav>
        </div>

      </div>

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("communityV1.newPost")}</DialogTitle>
          </DialogHeader>
          <form onSubmit={publish} className="space-y-4">
            {topicsEnabled && (
              <CommunityTopicPicker
                value={form.topic}
                onChange={(topic) => {
                  setForm((f) => ({ ...f, topic }));
                  setTopicError(false);
                }}
                showError={topicError}
                t={t}
              />
            )}
            <div className="space-y-1.5">
              <Label htmlFor="cp-title">{t("communityV1.postTitle")}</Label>
              <Input id="cp-title" value={form.title} placeholder={t("communityV1.titlePlaceholder")}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cp-content">{t("communityV1.postContent")}</Label>
              <Textarea id="cp-content" rows={6} value={form.content} placeholder={t("communityV1.contentPlaceholder")}
                onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cp-tags">{t("communityV1.postTags")}</Label>
              <Input id="cp-tags" value={form.tags} placeholder={t("communityV1.tagsPlaceholder")}
                onChange={(e) => setForm((f) => ({ ...f, tags: e.target.value }))} />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setNewOpen(false)}>{t("communityV1.cancel")}</Button>
              <Button type="submit" disabled={publishing || !form.title.trim() || !form.content.trim()}>
                {publishing ? t("communityV1.publishing") : t("communityV1.publish")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

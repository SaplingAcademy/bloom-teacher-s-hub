/**
 * Game blueprints and library rules (pure). A blueprint is the DATA of one game instance: engine
 * (kind) + content + settings + library metadata, versioned. The engine (this folder's play/validate
 * modules and src/components/games/players) rebuilds the game deterministically from it; nothing
 * rendered, no student progress, no base64 files. Stored as rows of public.interactive_games
 * (docs/migrations/20261228120000_games_library_manual.sql); `publishIssue` mirrors the SQL
 * `game_library_publish_error` — keep both in sync.
 */
import { validateGame } from "./validate";
import { GAME_KINDS, type GameContent, type GameDraft, type GameKind, type GameSettings } from "./types";

/** Current blueprint layout version; rows written before the library are version 1 too. */
export const BLUEPRINT_SCHEMA_VERSION = 1;
/** Engine version per game kind: bump one when its content format changes (with a reader for older). */
export const ENGINE_VERSIONS: Record<GameKind, number> = Object.fromEntries(
  GAME_KINDS.map((k) => [k, 1]),
) as Record<GameKind, number>;

/** Main content languages (sidebar). Any ISO 639 code is accepted; the rest go under "other". */
export const MAIN_LANGUAGES = ["en", "es", "fr", "pt"] as const;
export type MainLanguage = (typeof MAIN_LANGUAGES)[number];
/** Extra content languages offered in the editor (the database accepts any 2–3 letter code). */
export const EXTRA_LANGUAGES = ["de", "it", "ja", "zh", "ko", "ru", "ar", "nl", "la", "eo"] as const;
export const CONTENT_LANGUAGES: readonly string[] = [...MAIN_LANGUAGES, ...EXTRA_LANGUAGES];
export const isLanguageCode = (v: unknown): v is string =>
  typeof v === "string" && /^[a-z]{2,3}$/.test(v);

export const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export type Level = (typeof LEVELS)[number];
export const AUDIENCES = ["kids", "teens", "adults", "all"] as const;
export type Audience = (typeof AUDIENCES)[number];
export const isLevel = (v: unknown): v is Level => LEVELS.includes(v as Level);
export const isAudience = (v: unknown): v is Audience => AUDIENCES.includes(v as Audience);

export const TAG_LIMITS = { count: 8, length: 30, theme: 60 } as const;

export type Visibility = "private" | "published";

/** Library metadata of a blueprint (all optional until publishing, except as noted). */
export interface LibraryMeta {
  language: string | null;
  level: Level | null;
  audience: Audience | null;
  theme: string;
  tags: string[];
}
export const emptyMeta = (language: string | null = null): LibraryMeta => ({
  language,
  level: null,
  audience: null,
  theme: "",
  tags: [],
});

/** Normalizes metadata read from the database or typed by the teacher. */
export function normalizeMeta(raw: Partial<Record<keyof LibraryMeta, unknown>> | null | undefined): LibraryMeta {
  return {
    language: isLanguageCode(raw?.language) ? raw.language : null,
    level: isLevel(raw?.level) ? raw.level : null,
    audience: isAudience(raw?.audience) ? raw.audience : null,
    theme: typeof raw?.theme === "string" ? raw.theme.trim().slice(0, TAG_LIMITS.theme) : "",
    tags: Array.isArray(raw?.tags) ? normalizeTags(raw.tags.filter((t): t is string => typeof t === "string")) : [],
  };
}

/** "farm, Animals ,farm" → ["farm", "Animals"]: trimmed, ≤30 chars, case-insensitive unique, ≤8. */
export function normalizeTags(input: string | readonly string[]): string[] {
  const parts = typeof input === "string" ? input.split(/[,;\n]/) : input;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of parts) {
    const tag = raw.replace(/\s+/g, " ").trim().slice(0, TAG_LIMITS.length).trim();
    const key = tag.toLocaleLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length === TAG_LIMITS.count) break;
  }
  return out;
}

/** Serialized blueprint (export / future import). Never contains ids of people or progress. */
export interface Blueprint<K extends GameKind = GameKind> {
  schemaVersion: number;
  engine: K;
  engineVersion: number;
  language: string | null;
  title: string;
  description: string;
  settings: GameSettings;
  content: GameContent<K>;
  meta: Omit<LibraryMeta, "language">;
}

export function toBlueprint(
  game: Pick<GameDraft, "kind" | "title" | "description" | "content" | "settings">,
  meta: LibraryMeta,
  versions: { schemaVersion?: number; engineVersion?: number } = {},
): Blueprint {
  return {
    schemaVersion: versions.schemaVersion ?? BLUEPRINT_SCHEMA_VERSION,
    engine: game.kind,
    engineVersion: versions.engineVersion ?? ENGINE_VERSIONS[game.kind],
    language: meta.language,
    title: game.title,
    description: game.description,
    settings: game.settings,
    content: game.content,
    meta: { level: meta.level, audience: meta.audience, theme: meta.theme, tags: meta.tags },
  };
}

/**
 * Whether this app can rebuild the blueprint: known engine and versions not newer than the ones it
 * implements. Older versions are read as-is (version 1 is the only format so far).
 */
export function blueprintSupport(b: { engine: unknown; schemaVersion?: unknown; engineVersion?: unknown }):
  | "ok"
  | "unknownEngine"
  | "newerVersion" {
  if (!GAME_KINDS.includes(b.engine as GameKind)) return "unknownEngine";
  const schema = Number(b.schemaVersion ?? 1);
  const engine = Number(b.engineVersion ?? 1);
  if (!(schema >= 1) || !(engine >= 1)) return "newerVersion";
  return schema > BLUEPRINT_SCHEMA_VERSION || engine > ENGINE_VERSIONS[b.engine as GameKind]
    ? "newerVersion"
    : "ok";
}

/** Private/signed files (Bloom Storage or any tokenized link) never go to the community. */
const PRIVATE_FILE = /(\/storage\/v1\/object\/(sign|authenticated)\/|[?&](token|signature|x-amz-signature)=)/i;

export type PublishIssue =
  | "removedByModeration"
  | "notReady"
  | "languageRequired"
  | "privateFile"
  | "contentInvalid";

/** First reason preventing publication (null = publishable). Same order as the SQL function. */
export function publishIssue(input: {
  status: "draft" | "ready";
  language: string | null;
  removed: boolean;
  draft: Pick<GameDraft, "kind" | "title" | "description" | "content" | "settings">;
}): PublishIssue | null {
  if (input.removed) return "removedByModeration";
  if (input.status !== "ready") return "notReady";
  if (!isLanguageCode(input.language)) return "languageRequired";
  if (PRIVATE_FILE.test(JSON.stringify(input.draft.content) + JSON.stringify(input.draft.settings)))
    return "privateFile";
  if (validateGame(input.draft as GameDraft).length) return "contentInvalid";
  return null;
}

// ---------- library navigation (URL search params of /jogos) ----------
export const LIBRARY_SECTIONS = ["explore", "mine", "favorites", "community", "moderation"] as const;
export type LibrarySection = (typeof LIBRARY_SECTIONS)[number];
export type LanguageFilter = MainLanguage | "other";
export const LANGUAGE_FILTERS: readonly LanguageFilter[] = [...MAIN_LANGUAGES, "other"];

export interface LibrarySearch {
  secao?: LibrarySection;
  idioma?: LanguageFilter;
  tipo?: GameKind;
  nivel?: Level;
  q?: string;
}

/** Tolerant parser for the /jogos search params (unknown values are dropped). */
export function parseLibrarySearch(search: Record<string, unknown>): LibrarySearch {
  const out: LibrarySearch = {};
  if (LIBRARY_SECTIONS.includes(search.secao as LibrarySection)) out.secao = search.secao as LibrarySection;
  if (LANGUAGE_FILTERS.includes(search.idioma as LanguageFilter)) out.idioma = search.idioma as LanguageFilter;
  if (GAME_KINDS.includes(search.tipo as GameKind)) out.tipo = search.tipo as GameKind;
  if (isLevel(search.nivel)) out.nivel = search.nivel;
  if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim().slice(0, 60);
  return out;
}

/** RPC scope for a section (moderation has its own RPC). */
export const sectionScope = (s: LibrarySection | undefined): "explore" | "mine" | "favorites" | "community" =>
  s === "mine" || s === "favorites" || s === "community" ? s : "explore";

/** Lifecycle shown on cards: draft → private → published. */
export function lifecycle(game: { status: "draft" | "ready"; visibility: Visibility }): "draft" | "private" | "published" {
  if (game.status === "draft") return "draft";
  return game.visibility === "published" ? "published" : "private";
}

/** Display name of a content language in the interface language (falls back to the code). */
export function languageName(code: string | null, uiLocale: string): string | null {
  if (!code) return null;
  try {
    const name = new Intl.DisplayNames([uiLocale], { type: "language" }).of(code);
    return name ? name.charAt(0).toLocaleUpperCase(uiLocale) + name.slice(1) : code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

export const LIBRARY_PAGE_SIZE = 24;

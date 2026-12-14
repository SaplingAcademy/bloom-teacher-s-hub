import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  blueprintSupport,
  emptyMeta,
  lifecycle,
  normalizeMeta,
  normalizeTags,
  parseLibrarySearch,
  publishIssue,
  sectionScope,
  toBlueprint,
} from "../src/lib/games/blueprint";
import type { GameDraft } from "../src/lib/games/types";

const rpc = vi.fn();
const from = vi.fn();
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a), from: (...a: unknown[]) => from(...a) } }));

const quiz: GameDraft = {
  kind: "quiz",
  title: "Animals",
  description: "",
  settings: { reveal_answers: true },
  content: {
    questions: [
      { id: "q1", prompt: "Dog?", options: ["cão", "gato"], correct: 0 },
    ],
  },
} as unknown as GameDraft;

describe("blueprint (pure)", () => {
  it("normalizes metadata and tags", () => {
    expect(normalizeTags("farm, Animals ,FARM,, x")).toEqual(["farm", "Animals", "x"]);
    expect(normalizeTags(Array.from({ length: 12 }, (_, i) => `t${i}`))).toHaveLength(8);
    expect(normalizeTags(["a".repeat(40)])[0]).toHaveLength(30);
    expect(normalizeMeta({ language: "EN", level: "Z9", audience: "kids", theme: "  zoo ", tags: ["a", 3] })).toEqual({
      language: null,
      level: null,
      audience: "kids",
      theme: "zoo",
      tags: ["a"],
    });
    expect(normalizeMeta(null)).toEqual(emptyMeta());
  });

  it("publishIssue mirrors the SQL order", () => {
    const base = { status: "ready" as const, language: "en", removed: false, draft: quiz };
    expect(publishIssue({ ...base, removed: true, status: "draft" })).toBe("removedByModeration");
    expect(publishIssue({ ...base, status: "draft" })).toBe("notReady");
    expect(publishIssue({ ...base, language: null })).toBe("languageRequired");
    expect(publishIssue({ ...base, language: "english" })).toBe("languageRequired");
    const withFile = { ...quiz, settings: { reveal_answers: true, image: "https://x.supabase.co/storage/v1/object/sign/contracts/a.png?token=abc" } } as unknown as GameDraft;
    expect(publishIssue({ ...base, draft: withFile })).toBe("privateFile");
    const broken = { ...quiz, content: { questions: [] } } as unknown as GameDraft;
    expect(publishIssue({ ...base, draft: broken })).toBe("contentInvalid");
    expect(publishIssue(base)).toBeNull();
  });

  it("old games (no versions) stay compatible; newer or unknown engines are refused", () => {
    expect(blueprintSupport({ engine: "wheel" })).toBe("ok");
    expect(blueprintSupport({ engine: "wheel", schemaVersion: 1, engineVersion: 1 })).toBe("ok");
    expect(blueprintSupport({ engine: "wheel", engineVersion: 2 })).toBe("newerVersion");
    expect(blueprintSupport({ engine: "wheel", schemaVersion: 9 })).toBe("newerVersion");
    expect(blueprintSupport({ engine: "slot_machine" })).toBe("unknownEngine");
  });

  it("blueprint is deterministic data with no people ids", () => {
    const a = toBlueprint(quiz, { ...emptyMeta("en"), tags: ["zoo"] });
    const b = toBlueprint(structuredClone(quiz), { ...emptyMeta("en"), tags: ["zoo"] });
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).not.toMatch(/teacher|student|share_token|base64/);
    expect(a).toMatchObject({ schemaVersion: 1, engine: "quiz", engineVersion: 1, language: "en" });
  });

  it("parses library search params tolerantly", () => {
    expect(parseLibrarySearch({ secao: "community", idioma: "es", tipo: "quiz", nivel: "B1", q: "  zoo " })).toEqual({
      secao: "community",
      idioma: "es",
      tipo: "quiz",
      nivel: "B1",
      q: "zoo",
    });
    expect(parseLibrarySearch({ secao: "hack", idioma: "xx", tipo: "<b>", nivel: 3, q: "  " })).toEqual({});
    expect(sectionScope("moderation")).toBe("explore");
    expect(sectionScope("favorites")).toBe("favorites");
    expect(lifecycle({ status: "draft", visibility: "published" })).toBe("draft");
    expect(lifecycle({ status: "ready", visibility: "private" })).toBe("private");
    expect(lifecycle({ status: "ready", visibility: "published" })).toBe("published");
  });
});

describe("library api", () => {
  beforeEach(() => (rpc.mockReset(), from.mockReset()));
  const row = (i: number, extra: Record<string, unknown> = {}) => ({
    id: `g${i}`,
    kind: "quiz",
    title: `Game ${i}`,
    description: "",
    language: "en",
    level: "A1",
    audience: null,
    theme: "zoo",
    tags: ["zoo"],
    status: "ready",
    visibility: "published",
    published_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    is_owner: false,
    is_favorite: true,
    author_name: "Ana",
    item_count: 3,
    preview: ["Dog?", 4],
    removed: false,
    total: 30,
    ...extra,
  });

  it("lists cards with one RPC per page (metadata only) and computes the next page", async () => {
    const { listLibrary } = await import("../src/lib/games/library-api");
    rpc.mockResolvedValueOnce({ data: Array.from({ length: 24 }, (_, i) => row(i)), error: null });
    const page = await listLibrary({ secao: "community", idioma: "en", q: "zoo" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("game_library_list", expect.objectContaining({ p_scope: "community", p_language: "en", p_query: "zoo", p_limit: 24, p_offset: 0 }));
    expect(page.total).toBe(30);
    expect(page.nextOffset).toBe(24);
    expect(page.items[0]).toMatchObject({ authorName: "Ana", isFavorite: true, preview: ["Dog?"], meta: { language: "en" } });
    expect(page.items[0]).not.toHaveProperty("content");

    rpc.mockResolvedValueOnce({ data: [row(1, { kind: "future_kind" }), row(2, { total: 2 })], error: null });
    const last = await listLibrary({}, 24);
    expect(last.items.map((c) => c.id)).toEqual(["g2"]);
    expect(last.nextOffset).toBeNull();
  });

  it("maps a missing migration to 'unavailable' and the paywall to 'subscription'", async () => {
    const { listLibrary, getLibraryGame } = await import("../src/lib/games/library-api");
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "not found" } });
    await expect(listLibrary({})).rejects.toMatchObject({ code: "unavailable" });
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "ACCESS_SUBSCRIPTION_REQUIRED" } });
    await expect(getLibraryGame("x")).rejects.toMatchObject({ code: "subscription" });
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(getLibraryGame("x")).resolves.toBeNull();
  });

  it("favorites are references; a repeated report is 'already'", async () => {
    const { setFavorite, reportGame } = await import("../src/lib/games/library-api");
    const upsert = vi.fn().mockResolvedValue({ error: null });
    const eq = vi.fn().mockResolvedValue({ error: null });
    from.mockReturnValue({ upsert, delete: () => ({ eq }) });
    await setFavorite("g1", true);
    expect(upsert).toHaveBeenCalledWith({ game_id: "g1" }, { onConflict: "teacher_id,game_id", ignoreDuplicates: true });
    await setFavorite("g1", false);
    expect(eq).toHaveBeenCalledWith("game_id", "g1");
    from.mockReturnValue({ insert: vi.fn().mockResolvedValue({ error: { code: "23505" } }) });
    await expect(reportGame("g1", "spam", " x ")).resolves.toBe("already");
  });

  it("'use as template' copies on the server", async () => {
    const { copyFromLibrary } = await import("../src/lib/games/library-api");
    rpc.mockResolvedValueOnce({ data: "new-id", error: null });
    await expect(copyFromLibrary("g1")).resolves.toBe("new-id");
    expect(rpc).toHaveBeenCalledWith("game_library_copy", { p_id: "g1", p_title: null });
  });
});

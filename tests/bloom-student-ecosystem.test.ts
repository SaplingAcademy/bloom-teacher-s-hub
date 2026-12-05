import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { uiTranslations } from "../src/lib/i18n-ui";
import { ecoErrorKey } from "../src/lib/student-portal/ecosystem";
import {
  buildGame,
  checkResponse,
  cleanItems,
  compatibleTypes,
  computeScore,
  GAME_TYPES,
  isCompatible,
  localEngine,
  minItems,
  validateItems,
  type ItemsPayload,
  type MatchingPayload,
  type MemoryPayload,
  type PairItem,
  type QuizRound,
  type UnscrambleRound,
  type WordOrderRound,
} from "../src/lib/student-portal/games";

const PAIRS: PairItem[] = [
  { id: "apple", term: "Apple", match: "Maçã" },
  { id: "dog", term: "Dog", match: "Cachorro" },
  { id: "house", term: "House", match: "Casa" },
  { id: "milk", term: "Milk", match: "Leite" },
];
// gerador determinístico para os testes
const seeded =
  (seed = 7) =>
  () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

describe("Bloom Games — motor", () => {
  it("um conjunto de pares alimenta memória, associação, quiz e desembaralhar", () => {
    expect(compatibleTypes("pairs")).toEqual(["memory", "matching", "quiz", "unscramble"]);
    expect(isCompatible("word_order", "sentences")).toBe(true);
    expect(isCompatible("word_order", "pairs")).toBe(false);
    expect(isCompatible("quiz", "questions")).toBe(true);
    expect(minItems("memory", "pairs")).toBe(2);
    expect(minItems("true_false", "statements")).toBe(1);
  });

  it("rodada não carrega o gabarito nem os ids originais", () => {
    for (const type of ["memory", "matching", "quiz", "unscramble"] as const) {
      const built = buildGame(type, "pairs", PAIRS, {}, seeded());
      const payload = JSON.stringify(built.payload);
      expect(payload).not.toContain('"apple"');
      expect(payload).not.toContain("key");
      expect(built.total).toBe(4);
    }
    const quiz = buildGame("quiz", "pairs", PAIRS, {}, seeded());
    for (const r of (quiz.payload as ItemsPayload).items as QuizRound[]) {
      expect(new Set(r.options).size).toBe(r.options.length);
      expect(r.options.length).toBe(4);
    }
  });

  it("memória: par certo, par errado, par repetido inválido e pontuação com erros", async () => {
    const built = buildGame("memory", "pairs", PAIRS.slice(0, 2), {}, seeded());
    const cards = (built.payload as MemoryPayload).cards;
    expect(cards).toHaveLength(4);
    const byPair = new Map<string, string[]>();
    for (const c of cards)
      byPair.set(String(built.key[c.id]), [...(byPair.get(String(built.key[c.id])) ?? []), c.id]);
    const [a, b] = [...byPair.values()];
    expect(checkResponse(built, null, { a: a[0], b: b[0] })).toBe(false);
    expect(checkResponse(built, null, { a: a[0], b: a[0] })).toBeNull();
    const engine = localEngine(built);
    expect((await engine.answer(null, { a: a[0], b: b[0] })).correct).toBe(false);
    expect(await engine.answer(null, { a: a[0], b: a[1] })).toEqual({ correct: true, done: false });
    await expect(engine.answer(null, { a: a[0], b: a[1] })).rejects.toThrow("invalid_response");
    expect(await engine.answer(null, { a: b[0], b: b[1] })).toEqual({ correct: true, done: true });
    const result = await engine.finish();
    expect(result.score).toBe(computeScore("memory", 2, 2, 1));
    expect(result.score).toBeCloseTo(66.67, 2);
  });

  it("associação exige item da esquerda em 'a'", () => {
    const built = buildGame("matching", "pairs", PAIRS, {}, seeded());
    const { left, right } = built.payload as MatchingPayload;
    const l = left[0];
    const r = right.find((x) => built.key[x.id] === built.key[l.id])!;
    expect(checkResponse(built, null, { a: l.id, b: r.id })).toBe(true);
    expect(checkResponse(built, null, { a: r.id, b: l.id })).toBeNull();
  });

  it("quiz, desembaralhar, ordenar e V/F conferem como o servidor", async () => {
    const quiz = buildGame(
      "quiz",
      "questions",
      [{ id: "q1", prompt: "2+2?", options: ["3", "4", "5"], correct: 1 }],
      {},
      seeded(),
    );
    const round = (quiz.payload as ItemsPayload).items[0] as QuizRound;
    expect(checkResponse(quiz, round.id, { option: round.options.indexOf("4") })).toBe(true);
    expect(checkResponse(quiz, round.id, { option: round.options.indexOf("3") })).toBe(false);

    const un = buildGame(
      "unscramble",
      "pairs",
      [{ id: "a", term: "Ice cream", match: "Sorvete" }],
      {},
      seeded(),
    );
    const u = (un.payload as ItemsPayload).items[0] as UnscrambleRound;
    expect(u.letters.join("")).not.toBe("Icecream");
    expect(checkResponse(un, u.id, { text: "ICE CREAM" })).toBe(true);

    const wo = buildGame(
      "word_order",
      "sentences",
      [{ id: "s", text: "I like  green apples" }],
      {},
      seeded(),
    );
    const w = (wo.payload as ItemsPayload).items[0] as WordOrderRound;
    const order = ["I", "like", "green", "apples"].map((word) => w.tokens.indexOf(word));
    expect(checkResponse(wo, w.id, { order })).toBe(true);
    expect(checkResponse(wo, w.id, { order: [0, 0, 1, 2] })).toBeNull();

    const tf = buildGame(
      "true_false",
      "statements",
      [{ id: "t", text: "Cats bark.", value: false }],
      {},
      seeded(),
    );
    const tfId = (tf.payload as ItemsPayload).items[0].id;
    const engine = localEngine(tf);
    expect(await engine.answer(tfId, { value: false })).toEqual({ correct: true, done: true });
    await expect(engine.answer(tfId, { value: false })).rejects.toThrow("already_answered");
    const res = await engine.finish();
    expect(res.score).toBe(100);
    expect(res.review?.[0]).toMatchObject({ answer: false, correct: true });
  });

  it("memória limita a 12 pares e respeita o limite de itens", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({
      id: `w${i}`,
      term: `w${i}`,
      match: `m${i}`,
    }));
    expect(buildGame("memory", "pairs", many).total).toBe(8);
    expect(buildGame("memory", "pairs", many, { item_limit: 30 }).total).toBe(12);
    expect(buildGame("quiz", "pairs", many, { item_limit: 5 }).total).toBe(5);
  });

  it("validação espelha o CHECK do banco", () => {
    expect(validateItems("pairs", [])).toBe("itemsRequired");
    expect(validateItems("pairs", [{ id: "a b", term: "x", match: "y" }])).toBe("invalidId");
    expect(validateItems("pairs", [{ id: "a", term: "x" }])).toBe("matchRequired");
    expect(validateItems("pairs", [{ id: "a", term: "x", image_url: "http://x.test/i.png" }])).toBe(
      "imageUrlInvalid",
    );
    expect(
      validateItems("pairs", [{ id: "a", term: "x", image_url: "https://x.test/i.png" }]),
    ).toBeNull();
    expect(
      validateItems("questions", [{ id: "q", prompt: "?", options: ["A", "a"], correct: 0 }]),
    ).toBe("optionsDuplicate");
    expect(
      validateItems("questions", [{ id: "q", prompt: "?", options: ["A", "B"], correct: 2 }]),
    ).toBe("correctRequired");
    expect(validateItems("sentences", [{ id: "s", text: "Hello" }])).toBe("sentenceInvalid");
    expect(validateItems("statements", [{ id: "t", text: "x", value: true }])).toBeNull();
    expect(cleanItems("pairs", [{ id: "a", term: " Dog ", match: " ", image_url: "" }])).toEqual([
      { id: "a", term: "Dog" },
    ]);
  });

  it("pontuação nunca passa de 100 e trata total zero", () => {
    expect(computeScore("quiz", 0, 0, 0)).toBe(0);
    expect(computeScore("quiz", 4, 1, 3)).toBe(25);
    expect(computeScore("matching", 4, 4, 0)).toBe(100);
  });
});

describe("Ecossistema — erros e textos", () => {
  it("códigos SQL viram chaves estáveis", () => {
    expect(ecoErrorKey(new Error("no_attempts_left"))).toBe("no_attempts_left");
    expect(
      ecoErrorKey(
        new Error('update or delete on table "student_game_sets" violates foreign key constraint'),
      ),
    ).toBe("set_in_use");
    expect(ecoErrorKey(new Error("boom"))).toBe("generic");
  });

  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
    });
  const sources = [...files("src/components/student-portal"), ...files("src/lib/student-portal")]
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");
  const resolve = (dict: unknown, key: string) =>
    key
      .split(".")
      .reduce<unknown>(
        (node, part) =>
          node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined,
        dict,
      );

  it("toda chave studentEco usada existe em pt e en (incluindo as dinâmicas)", () => {
    const literal = [
      ...new Set([...sources.matchAll(/"(studentEco\.[A-Za-z0-9_.]+)"/g)].map((m) => m[1])),
    ];
    const dynamic = [
      ...GAME_TYPES.flatMap((ty) => [`studentEco.game.types.${ty}`, `studentEco.game.howTo.${ty}`]),
      ...["held", "upcoming", "not_confirmed", "cancelled"].map(
        (s) => `studentEco.lessonState.${s}`,
      ),
      ...["present", "late", "absent", "excused", "not_recorded"].map(
        (s) => `studentEco.attendance.${s}`,
      ),
      ...["explore", "mine", "favorites", "folders", "recent"].flatMap((a) => [
        `studentEco.library.areas.${a}`,
        `studentEco.library.empty.${a}`,
      ]),
      ...[
        "reading",
        "listening",
        "vocabulary",
        "grammar",
        "videos",
        "audio",
        "useful_links",
        "study_guides",
        "games",
      ].map((c) => `studentEco.library.categories.${c}`),
      ...["pairs", "questions", "sentences", "statements"].map(
        (k) => `studentEco.teacher.games.kinds.${k}`,
      ),
      ...["library", "activity", "game"].map((k) => `studentEco.teacher.plans.kinds.${k}`),
      ...[
        ...sources.matchAll(
          /"(no_attempts_left|[a-z_]+_(?:not_found|locked|mismatch|taken|invalid|limit|full|left|answered|attempts|incompatible|items|response)|set_in_use|duplicate|generic|student_access_denied|ACCESS_SUBSCRIPTION_REQUIRED)"/g,
        ),
      ]
        .map((m) => m[1])
        .filter(
          (code) =>
            ecoErrorKey(new Error(code)) === code || code === "set_in_use" || code === "duplicate",
        )
        .map((code) => `studentEco.errors.${code}`),
      "studentPortal.nav.games",
      "studentPortal.library.categories.audio",
      "studentPortal.library.categories.study_guides",
    ];
    const missing: string[] = [];
    for (const lang of ["pt", "en"] as const)
      for (const key of [...literal, ...dynamic])
        if (typeof resolve(uiTranslations[lang], key) !== "string") missing.push(`${lang}:${key}`);
    expect(missing).toEqual([]);
  });
});

describe("Ecossistema — migration", () => {
  const sql = readFileSync(
    "docs/migrations/20261209120000_bloom_student_ecosystem_manual.sql",
    "utf8",
  );
  const rollback = readFileSync(
    "docs/migrations/20261209120000_bloom_student_ecosystem_rollback.sql",
    "utf8",
  );
  const tables = [...sql.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1]);

  it("toda tabela nova é isolada do aluno, classificada no bloqueio e removida no rollback", () => {
    expect(tables).toHaveLength(10);
    const isolateBlock = sql.slice(sql.indexOf("-- 9. Isolamento"));
    for (const t of tables) {
      expect(isolateBlock).toContain(`'${t}'`);
      expect(sql).toMatch(new RegExp(`bloom_write_gate_protect\\('public\\.${t}'\\)|\\('${t}', '`));
      expect(rollback).toContain(`drop table if exists public.${t};`);
    }
    expect(sql).toContain(
      "select count(*) as funcoes_ajustadas from public.bloom_student_lock_functions();",
    );
    expect(sql).not.toMatch(/enforce_write_block\s*=\s*true/i);
    expect(sql).not.toMatch(/update public\.student_portal_settings/i);
  });

  it("o aluno não recebe privilégio em tabelas; o professor não lê o gabarito", () => {
    expect(sql).not.toMatch(/grant [a-z ,]+ on (table )?public\.\w+ to [a-z_, ]*bloom_student/i);
    const teacherGrant = sql.match(
      /grant select \(([^)]+)\)\s+on public\.student_game_attempts to authenticated/,
    );
    expect(teacherGrant?.[1]).toBeTruthy();
    expect(teacherGrant![1]).not.toMatch(/\bstate\b/);
  });

  it("a allowlist do aluno cobre exatamente as RPCs student_portal_* criadas para ele", () => {
    const list = sql.slice(sql.indexOf("create or replace function public.bloom_student_rpcs()"));
    const allow = [
      ...list.slice(0, list.indexOf("$$;")).matchAll(/'public\.(student_portal_\w+)\(/g),
    ].map((m) => m[1]);
    expect(allow).toHaveLength(24);
    const defined = [
      ...sql.matchAll(/create or replace function public\.(student_portal_\w+)\(/g),
    ].map((m) => m[1]);
    for (const fn of defined.filter((f) => f !== "student_portal_teacher_progress"))
      expect(allow).toContain(fn);
    expect(allow).not.toContain("student_portal_teacher_progress");
  });
});

import { describe, expect, it } from "vitest";
import {
  START_LEVEL, errorsPayload, guidedErrorKind, isGuidedNotDeployed, nextTargetLevel, outcomeFromSpans, referenceSegments, remainingItems,
  spansFromSelection, suggestNextItem, tokenizeReference, type SnapshotItem,
} from "../src/lib/placement-guided";
import { buildItemPayload, emptyItemDraft, itemDraftFrom, itemTypesForSkill } from "../src/lib/placement";

const wordIndex = (ref: string, word: string, nth = 1) => tokenizeReference(ref).filter((t) => t.word && t.text === word)[nth - 1].index;

describe("Guided mode — marking the reference", () => {
  it("tokenizes words, spaces and punctuation with code-point offsets", () => {
    const tokens = tokenizeReference("She studies with him.");
    expect(tokens.filter((t) => t.word).map((t) => [t.text, t.start, t.end])).toEqual([["She", 0, 3], ["studies", 4, 11], ["with", 12, 16], ["him", 17, 20]]);
    expect(tokens.at(-1)).toMatchObject({ text: ".", word: false, start: 20, end: 21 });
  });
  it("the user's example: him (17–20) → her", () => {
    const ref = "She studies with him.";
    const spans = spansFromSelection(ref, tokenizeReference(ref), new Set([wordIndex(ref, "him")]));
    expect(spans).toEqual([{ start: 17, end: 20, expected: "him", tokenIndexes: [wordIndex(ref, "him")] }]);
    expect(errorsPayload(spans, { 17: " her " })).toEqual([{ start: 17, end: 20, expected: "him", produced: "her" }]);
    expect(outcomeFromSpans(spans)).toBe("with_errors");
    expect(outcomeFromSpans([])).toBe("correct");
  });
  it("a repeated word is identified by its position, not by its text", () => {
    const ref = "He likes her and she likes him.";
    const second = spansFromSelection(ref, tokenizeReference(ref), new Set([wordIndex(ref, "likes", 2)]));
    const first = spansFromSelection(ref, tokenizeReference(ref), new Set([wordIndex(ref, "likes", 1)]));
    expect(second[0]).toMatchObject({ start: 21, end: 26, expected: "likes" });
    expect(first[0]).toMatchObject({ start: 3, end: 8, expected: "likes" });
  });
  it("several spans per sentence, one per marked word (even next to each other), in reference order", () => {
    const ref = "He likes her, and she likes him.";
    const tokens = tokenizeReference(ref);
    const spans = spansFromSelection(ref, tokens, new Set([wordIndex(ref, "him"), wordIndex(ref, "likes", 2), wordIndex(ref, "her")]));
    expect(spans.map((s) => [s.expected, s.start])).toEqual([["her", 9], ["likes", 22], ["him", 28]]);
    // Unmarking before saving simply removes the word from the selection.
    expect(spansFromSelection(ref, tokens, new Set([wordIndex(ref, "him")])).map((s) => s.expected)).toEqual(["him"]);
  });
  it("accented characters keep database-compatible offsets", () => {
    const ref = "Café é ótimo.";
    const spans = spansFromSelection(ref, tokenizeReference(ref), new Set([wordIndex(ref, "ótimo")]));
    expect(spans[0]).toMatchObject({ start: 7, end: 12, expected: "ótimo" });
  });
  it("renders saved errors over the reference", () => {
    expect(referenceSegments("She studies with him.", [{ start_offset: 17, end_offset: 20, produced_text: "her" }])).toEqual([
      { text: "She studies with ", error: false, produced: null }, { text: "him", error: true, produced: "her" }, { text: ".", error: false, produced: null },
    ]);
  });
});

const item = (id: string, skill: SnapshotItem["skill"], level: SnapshotItem["level"], position: number, topic?: string, section = 1): SnapshotItem => ({
  id, skill, level, level_rank: 0, item_type: "translation_drill", section_position: section, position, prompt: { text: id }, answer_key: { reference: id }, metadata: topic ? { topic } : {},
});
const snapshot = {
  sections: [{ id: "s1", skill: "grammar" as const, position: 1, title: null }, { id: "s2", skill: "speaking" as const, position: 2, title: null }],
  items: [
    item("g-a1", "grammar", "A1", 1, "Pronouns"), item("g-a2", "grammar", "A2", 2, "Pronouns"), item("g-a2b", "grammar", "A2", 3, "Past"),
    item("g-b1", "grammar", "B1", 4, "Past"), item("g-b1b", "grammar", "B1", 5, "Modals"), item("g-b2", "grammar", "B2", 6),
    item("s-a2", "speaking", "A2", 1, undefined, 2),
  ],
};
const answer = (item_id: string, sequence: number, outcome: "correct" | "with_errors" | "no_answer", errors = 0) => {
  const it = snapshot.items.find((i) => i.id === item_id)!;
  return { item_id, sequence, outcome, skill: it.skill, level: it.level, errors: Array.from({ length: errors }) };
};

describe("Guided mode — deterministic suggestions", () => {
  it("starts at A2 in the first skill, in template order", () => {
    expect(START_LEVEL).toBe("A2");
    expect(suggestNextItem(snapshot, [])).toMatchObject({ item: { id: "g-a2" }, reason: "start", targetLevel: "A2" });
  });
  it("correct → one level up; one error → same level; 2+ errors or didn't know → one level down", () => {
    expect(nextTargetLevel({ level: "A2", outcome: "correct", errorCount: 0 })).toEqual({ level: "B1", reason: "up" });
    expect(nextTargetLevel({ level: "B1", outcome: "with_errors", errorCount: 1 })).toEqual({ level: "B1", reason: "same" });
    expect(nextTargetLevel({ level: "B1", outcome: "with_errors", errorCount: 2 })).toEqual({ level: "A2", reason: "down" });
    expect(nextTargetLevel({ level: "A1", outcome: "no_answer", errorCount: 0 })).toEqual({ level: "A1", reason: "down" });
    expect(nextTargetLevel({ level: "C2", outcome: "correct", errorCount: 0 })).toEqual({ level: "C2", reason: "up" });
    expect(suggestNextItem(snapshot, [answer("g-a2", 1, "correct")])).toMatchObject({ targetLevel: "B1", reason: "up" });
  });
  it("prefers the topic of the last mistake (reinforcement), else a new topic (variety)", () => {
    // Error in "Past" at A2 with one error → same level A2: reinforce "Past" (g-a2b) over nothing else.
    expect(suggestNextItem(snapshot, [answer("g-a2", 1, "correct"), answer("g-b1", 2, "with_errors", 1)])?.item.id).toBe("g-b1b");
    expect(suggestNextItem(snapshot, [answer("g-a2b", 1, "with_errors", 1)])?.item.id).toBe("g-a2");
    // Correct at A2 (Pronouns) → B1: "Past" is a new topic, chosen before "Modals" by template order.
    expect(suggestNextItem(snapshot, [answer("g-a2", 1, "correct")])?.item.id).toBe("g-b1");
  });
  it("never repeats and picks the closest available level (tie → lower)", () => {
    const done = [answer("g-a2", 1, "correct"), answer("g-b1", 2, "correct"), answer("g-b1b", 3, "correct")];
    // Target B2 → g-b2.
    expect(suggestNextItem(snapshot, done)?.item.id).toBe("g-b2");
    const ids = new Set(done.map((d) => d.item_id));
    expect(ids.has(suggestNextItem(snapshot, done)!.item.id)).toBe(false);
  });
  it("moves to the next skill when the current one is exhausted, and stops when nothing remains", () => {
    const grammar = ["g-a1", "g-a2", "g-a2b", "g-b1", "g-b1b", "g-b2"].map((id, i) => answer(id, i + 1, "correct"));
    expect(suggestNextItem(snapshot, grammar)).toMatchObject({ item: { id: "s-a2" }, reason: "nextSkill" });
    expect(suggestNextItem(snapshot, [...grammar, answer("s-a2", 7, "correct")])).toBeNull();
    expect(remainingItems(snapshot, grammar).map((i) => i.id)).toEqual(["s-a2"]);
  });
});

describe("Translation drill questions", () => {
  it("is offered in Grammar, Vocabulary and Speaking only", () => {
    expect(itemTypesForSkill("grammar")).toContain("translation_drill");
    expect(itemTypesForSkill("vocabulary")).toContain("translation_drill");
    expect(itemTypesForSkill("speaking")).toContain("translation_drill");
    expect(itemTypesForSkill("reading")).not.toContain("translation_drill");
    expect(itemTypesForSkill("writing")).not.toContain("translation_drill");
  });
  it("stores the Portuguese sentence in prompt and the reference in answer_key, without screening", () => {
    const draft = { ...emptyItemDraft("grammar"), item_type: "translation_drill" as const, text: " Ela estuda com ele. ", reference: " She studies with him. " };
    const built = buildItemPayload("grammar", draft);
    expect(built).toMatchObject({ ok: true, payload: { prompt: { text: "Ela estuda com ele." }, answer_key: { reference: "She studies with him." }, options: null, rubric: null } });
    expect(buildItemPayload("grammar", { ...draft, reference: "  " })).toEqual({ ok: false, errors: ["reference"] });
    expect(buildItemPayload("grammar", { ...draft, is_screening: true })).toMatchObject({ ok: false, errors: ["screening"] });
    if (built.ok) expect(itemDraftFrom({ ...built.payload } as never).reference).toBe("She studies with him.");
  });
});

describe("Guided mode — errors", () => {
  it("detects the migration not applied and maps server markers", () => {
    expect(isGuidedNotDeployed({ code: "PGRST205", message: "Could not find the table 'public.placement_applications'" })).toBe(true);
    expect(isGuidedNotDeployed({ code: "PGRST202", message: "Could not find the function public.placement_start_guided_application" })).toBe(true);
    expect(isGuidedNotDeployed({ code: "42501", message: "permission denied" })).toBe(false);
    expect(guidedErrorKind(new Error("PLACEMENT_APPLICATION_CLOSED: x"))).toBe("closed");
    expect(guidedErrorKind(new Error("PLACEMENT_RESPONSE_DUPLICATE: x"))).toBe("duplicate");
    expect(guidedErrorKind(new Error("PLACEMENT_NO_DRILL_ITEMS: x"))).toBe("noDrills");
    expect(guidedErrorKind(new Error("PLACEMENT_TEMPLATE_NOT_PUBLISHED: x"))).toBe("notPublished");
  });
});

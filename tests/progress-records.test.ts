import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>;
const CRITERIA = ["pronunciation", "listening", "content_mastery", "english_communication", "task_completion", "effort"];
let rows: Row[];
let writes: Array<{ op: string; table: string; payload: Row }>;
let dbError: Row | null;

// Banco em memória: RLS por teacher_id da sessão, unique (event_id, student_id) e checks 1–5 / ≥1 critério.
const SESSION = { teacher: "T1" };
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [(r) => r.teacher_id === SESSION.teacher];
      let op = "select";
      let payload: Row | null = null;
      const run = () => {
        if (dbError) return { data: null, error: dbError };
        if (op === "insert") {
          const row = { id: `R${rows.length + 1}`, teacher_id: SESSION.teacher, lesson_date: "2026-11-02", updated_at: "now", ...payload };
          if (CRITERIA.some((k) => row[k] === 0)) return { data: null, error: { code: "23514", message: "scale_check" } };
          if (!CRITERIA.some((k) => row[k] != null)) return { data: null, error: { code: "23514", message: "rated_check" } };
          if (rows.some((r) => r.event_id === row.event_id && r.student_id === row.student_id)) return { data: null, error: { code: "23505", message: "duplicate key" } };
          rows.push(row); writes.push({ op, table, payload: payload! });
          return { data: [row], error: null };
        }
        const matched = rows.filter((r) => filters.every((f) => f(r)));
        if (op === "update") { matched.forEach((r) => Object.assign(r, payload)); writes.push({ op, table, payload: payload! }); }
        return { data: matched.map((r) => ({ ...r })), error: null };
      };
      const b: any = {
        select() { return b; },
        insert(p: Row) { op = "insert"; payload = p; return b; },
        update(p: Row) { op = "update"; payload = p; return b; },
        eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return b; },
        order() { return b; },
        async single() { const r = run(); return { ...r, data: r.data?.[0] ?? null }; },
        async maybeSingle() { const r = run(); return { ...r, data: r.data?.[0] ?? null }; },
        then(resolve: (v: unknown) => void, reject: (e: unknown) => void) { return Promise.resolve(run()).then(resolve, reject); },
      };
      expect(table).toBe("lesson_progress_records");
      return b;
    },
  },
}));

import {
  FIRST_REPORT_THRESHOLD, canSaveDraft, countEvaluatedLessons, draftFromRecord, draftToRow, emptyDraft, fetchProgressForStudent,
  firstReportProgress, normalizeRating, progressErrorKind, ratedCriteria, saveProgressRecord, type ProgressDraft,
} from "../src/lib/progress-records";

const draft = (ratings: Partial<ProgressDraft["ratings"]>, extra: Partial<ProgressDraft> = {}): ProgressDraft =>
  ({ ...emptyDraft(), ...extra, ratings: { ...emptyDraft().ratings, ...ratings } });

beforeEach(() => { rows = []; writes = []; dbError = null; SESSION.teacher = "T1"; });

describe("rascunho e validação", () => {
  it("nada vem pré-preenchido: todos os critérios começam sem avaliação e não é possível salvar", () => {
    const d = emptyDraft();
    expect(Object.values(d.ratings).every((v) => v === null)).toBe(true);
    expect(canSaveDraft(d)).toBe(false);
    expect(() => draftToRow(d)).toThrow("PROGRESS_NO_RATING");
  });
  it("um único critério basta; os demais vão como null, nunca zero", () => {
    const row = draftToRow(draft({ listening: 4 }));
    expect(row.listening).toBe(4);
    for (const k of CRITERIA.filter((k) => k !== "listening")) expect((row as Row)[k]).toBeNull();
    expect(Object.values(row)).not.toContain(0);
  });
  it("todos os critérios e textos; textos vazios viram null", () => {
    const all = draftToRow(draft({ pronunciation: 5, listening: 4, content_mastery: 3, english_communication: 2, task_completion: 1, effort: 5 }, { contentCovered: "  Past simple ", notes: "   " }));
    expect(ratedCriteria(all)).toHaveLength(6);
    expect(all.content_covered).toBe("Past simple");
    expect(all.notes).toBeNull();
  });
  it("só aceita notas inteiras de 1 a 5", () => {
    expect([0, 6, 2.5, null, undefined, "x"].map(normalizeRating)).toEqual([null, null, null, null, null, null]);
    expect([1, 5, "3"].map(normalizeRating)).toEqual([1, 5, 3]);
  });
  it("ao editar, o rascunho mostra exatamente o que foi salvo", () => {
    const d = draftFromRecord({ id: "R1", event_id: "E1", student_id: "S1", lesson_date: "2026-11-02", updated_at: "", pronunciation: 3, listening: null, content_mastery: null, english_communication: null, task_completion: null, effort: 5, content_covered: null, notes: "ok" });
    expect(d.ratings).toMatchObject({ pronunciation: 3, listening: null, effort: 5 });
    expect(d.contentCovered).toBe("");
    expect(d.notes).toBe("ok");
  });
});

describe("contador do primeiro relatório", () => {
  const rec = (event_id: string, rated = true) => ({ event_id, effort: rated ? 3 : null } as any);
  it("conta aulas distintas de 1 a 5 e libera o primeiro relatório em 5", () => {
    const list: any[] = [];
    for (let i = 1; i <= 5; i++) {
      list.push(rec(`E${i}`));
      const p = firstReportProgress(countEvaluatedLessons(list));
      expect(p.done).toBe(i);
      expect(p.available).toBe(i === FIRST_REPORT_THRESHOLD);
    }
    expect(firstReportProgress(7)).toEqual({ done: 5, total: 5, available: true });
  });
  it("uma avaliação com vários critérios conta uma vez; aulas sem avaliação não contam", () => {
    expect(countEvaluatedLessons([{ event_id: "E1", effort: 3, listening: 4, pronunciation: 5 } as any])).toBe(1);
    expect(countEvaluatedLessons([rec("E1"), rec("E1"), rec("E2", false)])).toBe(1);
    expect(firstReportProgress(countEvaluatedLessons([])).done).toBe(0);
  });
});

describe("gravação", () => {
  it("cria e depois edita a MESMA linha, sem duplicar", async () => {
    const created = await saveProgressRecord("T1", "E1", "S1", draft({ pronunciation: 4 }));
    expect(created.pronunciation).toBe(4);
    expect(writes[0]).toMatchObject({ op: "insert", payload: { event_id: "E1", student_id: "S1", pronunciation: 4, listening: null } });
    expect(writes[0].payload).not.toHaveProperty("teacher_id"); // o banco define o professor
    expect(writes[0].payload).not.toHaveProperty("lesson_date"); // e a data, a partir da aula

    const edited = await saveProgressRecord("T1", "E1", "S1", draft({ pronunciation: null, listening: 5 }, { notes: "Revisado" }));
    expect(rows).toHaveLength(1);
    expect(edited).toMatchObject({ id: created.id, pronunciation: null, listening: 5, notes: "Revisado" });
    expect(writes[1].op).toBe("update");
  });
  it("dois alunos da mesma turma na mesma aula têm avaliações individuais", async () => {
    await saveProgressRecord("T1", "E4", "S2", draft({ listening: 3 }));
    await saveProgressRecord("T1", "E4", "S3", draft({ effort: 5 }));
    expect(rows.map((r) => [r.student_id, r.listening, r.effort])).toEqual([["S2", 3, null], ["S3", null, 5]]);
  });
  it("sem nenhum critério não chega ao banco", async () => {
    await expect(saveProgressRecord("T1", "E1", "S1", emptyDraft())).rejects.toThrow("PROGRESS_NO_RATING");
    expect(writes).toHaveLength(0);
  });
  it("isolamento: a professora B não vê nem edita registros da A", async () => {
    await saveProgressRecord("T1", "E1", "S1", draft({ effort: 2 }));
    SESSION.teacher = "T2";
    expect(await fetchProgressForStudent("T2", "S1")).toEqual([]);
    expect(await fetchProgressForStudent("T1", "S1")).toEqual([]); // filtro do cliente não fura a RLS
    SESSION.teacher = "T1";
    expect((await fetchProgressForStudent("T1", "S1"))[0].effort).toBe(2);
  });
  it("classifica erros do banco para mensagens claras", () => {
    expect(progressErrorKind({ code: "PGRST205", message: "Could not find the table 'public.lesson_progress_records' in the schema cache" })).toBe("not_deployed");
    expect(progressErrorKind({ code: "42P01", message: "relation does not exist" })).toBe("not_deployed");
    expect(progressErrorKind({ code: "22023", message: "PROGRESS_EVENT_CANCELLED: aula cancelada" })).toBe("cancelled");
    expect(progressErrorKind({ code: "42501", message: "new row violates row-level security policy" })).toBe("not_allowed");
    expect(progressErrorKind({ code: "23514", message: "violates check constraint lesson_progress_records_rated_check" })).toBe("no_rating");
    expect(progressErrorKind({ code: "23505", message: "duplicate key" })).toBe("duplicate");
    expect(progressErrorKind(new Error("network"))).toBe("generic");
  });
});

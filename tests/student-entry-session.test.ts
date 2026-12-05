import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { studentEntrySession } from "../src/lib/student-portal/activation";
import { uiTranslations } from "../src/lib/i18n-ui";

const student = { role: "bloom_student", app_metadata: { bloom_account: "student" } };
const teacher = { role: "authenticated", app_metadata: { provider: "email" } };

describe("Bloom Student — sessão nas telas de ativação/login do aluno", () => {
  it("classifica a sessão aberta no navegador", () => {
    expect(studentEntrySession(null, true)).toBe("loading");
    expect(studentEntrySession(teacher, true)).toBe("loading");
    expect(studentEntrySession(null, false)).toBe("anonymous");
    expect(studentEntrySession(student, false)).toBe("student");
    // qualquer um dos dois sinais identifica o aluno
    expect(studentEntrySession({ role: "bloom_student", app_metadata: {} }, false)).toBe("student");
    expect(
      studentEntrySession(
        { role: "authenticated", app_metadata: { bloom_account: "student" } },
        false,
      ),
    ).toBe("student");
    expect(studentEntrySession(teacher, false)).toBe("teacher");
    // user_metadata nunca conta (o próprio usuário pode alterar)
    expect(
      studentEntrySession(
        { ...teacher, user_metadata: { bloom_account: "student" } } as typeof teacher,
        false,
      ),
    ).toBe("teacher");
  });

  it("telas do aluno nunca levam ao Teacher's Hub nem reaproveitam sessão de professor", () => {
    for (const file of [
      "src/components/student-portal/StudentLogin.tsx",
      "src/components/student-portal/StudentActivate.tsx",
    ]) {
      const src = readFileSync(file, "utf8");
      expect(src).not.toMatch(/to[:=]\s*\{?\s*isStudent[^"]*\?\s*"\/aluno"\s*:\s*"\/"/);
      expect(src).not.toMatch(/navigate\(\{\s*to:\s*"\/"/);
      expect(src).toContain("studentEntrySession(");
      expect(src).toContain('session === "teacher"');
      expect(src).toContain("isStudentUser(data.user)");
      expect(src).toContain("supabase.auth.signOut()");
    }
  });

  it("textos do aviso de sessão de professor existem em pt e en", () => {
    for (const lang of ["pt", "en"] as const) {
      const s = (
        uiTranslations[lang] as unknown as { studentPortal: { session: Record<string, unknown> } }
      ).studentPortal.session;
      for (const k of [
        "teacherTitle",
        "teacherActivate",
        "teacherLogin",
        "signOut",
        "signingOut",
        "backToHub",
      ])
        expect(typeof s[k]).toBe("string");
    }
  });
});

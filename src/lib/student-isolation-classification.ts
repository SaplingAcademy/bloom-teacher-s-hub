/**
 * Conferência obrigatória do isolamento do Bloom Student (20261208120000).
 *
 * O aluno usa o papel Postgres bloom_student, que não tem privilégios em tabelas. O único caminho
 * genérico que restaria são funções SECURITY DEFINER de public executáveis por PUBLIC (o padrão do
 * Postgres para funções novas). Por isso, toda migration POSTERIOR ao portal que criar uma função
 * SECURITY DEFINER precisa, no MESMO arquivo, revogar o EXECUTE de PUBLIC dessa função
 * (`revoke ... on function public.x(...) from public ...`) ou chamar
 * `select public.bloom_student_lock_functions();` no fim.
 * O teste tests/bloom-student-portal.test.ts aplica esta regra aos arquivos do repositório.
 * Funções puras: só leem o texto SQL.
 */

export const STUDENT_PORTAL_MIGRATION_VERSION = "20261208120000";

function stripComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Funções de public criadas como SECURITY DEFINER no SQL (exceto funções de gatilho). */
export function securityDefinerFunctions(sql: string): string[] {
  const text = stripComments(sql);
  const pattern =
    /\bcreate\s+(?:or\s+replace\s+)?function\s+((?:"?public"?\s*\.\s*)?"?([a-z_][a-z0-9_]*)"?)\s*\(([\s\S]*?)\$(\w*)\$/gi;
  const names = new Set<string>();
  for (const match of text.matchAll(pattern)) {
    const qualified = match[1].replace(/["\s]/g, "").toLowerCase();
    if (qualified.includes(".") && !qualified.startsWith("public.")) continue;
    const header = match[3];
    if (!/\bsecurity\s+definer\b/i.test(header)) continue;
    if (/\breturns\s+(trigger|event_trigger)\b/i.test(header)) continue;
    names.add(match[2].toLowerCase());
  }
  return [...names].sort();
}

/** SECURITY DEFINER criadas no SQL que continuariam executáveis pelo papel do aluno. */
export function unlockedDefinerFunctions(sql: string): string[] {
  const text = stripComments(sql).toLowerCase();
  if (/\bbloom_student_lock_functions\s*\(\s*\)/.test(text)) return [];
  return securityDefinerFunctions(sql).filter(
    (name) =>
      !new RegExp(
        `revoke\\s+(?:all|execute)(?:\\s+privileges)?\\s+on\\s+function\\s+(?:public\\.)?${name}\\s*\\([^)]*\\)\\s+from\\s+[^;]*\\bpublic\\b`,
      ).test(text),
  );
}

/**
 * Conferência obrigatória do bloqueio de gravações por assinatura (20261207120000).
 *
 * Toda tabela criada em public por uma migration posterior à do bloqueio precisa ser
 * classificada no MESMO arquivo: protegida com `select public.bloom_write_gate_protect('public.x');`
 * ou isenta com `insert into public.bloom_write_gate_exemptions (table_name, reason) values ('x', '...');`.
 * O teste tests/write-gate-classification.test.ts aplica esta regra aos arquivos do repositório.
 * Funções puras: só leem o texto SQL.
 */

export const WRITE_GATE_MIGRATION_VERSION = "20261207120000";

/** Versão (prefixo numérico) de um arquivo de migration, ou null se não tiver. */
export function migrationVersion(fileName: string): string | null {
  const match = /^(\d{14})_/.exec(fileName);
  return match ? match[1] : null;
}

/** Tabelas de public criadas pelo SQL (ignora comentários, TEMP e outros schemas). */
export function createdPublicTables(sql: string): string[] {
  const withoutComments = sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const pattern =
    /\bcreate\s+(?:(?:global\s+|local\s+)?(?:temp|temporary|unlogged)\s+)?table\s+(?:if\s+not\s+exists\s+)?((?:"?[a-z_][a-z0-9_]*"?\s*\.\s*)?"?[a-z_][a-z0-9_]*"?)/gi;
  const tables = new Set<string>();
  for (const match of withoutComments.matchAll(pattern)) {
    if (/\b(temp|temporary)\b/i.test(match[0])) continue;
    const parts = match[1].replace(/["\s]/g, "").toLowerCase().split(".");
    const [schema, name] = parts.length === 2 ? parts : ["public", parts[0]];
    if (schema === "public") tables.add(name);
  }
  return [...tables].sort();
}

/** Tabelas criadas no SQL que não foram protegidas nem isentas no mesmo arquivo. */
export function unclassifiedTables(sql: string): string[] {
  const text = sql.toLowerCase();
  return createdPublicTables(sql).filter((name) => {
    const protectedHere = new RegExp(`bloom_write_gate_protect\\s*\\(\\s*'(?:public\\.)?${name}'`).test(text);
    const exemptHere =
      /insert\s+into\s+(?:public\.)?bloom_write_gate_exemptions/.test(text) &&
      new RegExp(`\\(\\s*'${name}'\\s*,`).test(text);
    return !protectedHere && !exemptHere;
  });
}

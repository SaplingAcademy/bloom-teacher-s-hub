import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createdPublicTables,
  migrationVersion,
  unclassifiedTables,
  WRITE_GATE_MIGRATION_VERSION,
} from "../src/lib/write-gate-classification";

const ROOT = join(__dirname, "..");
const MIGRATION_DIRS = ["docs/migrations", "supabase/migrations"];

function newerMigrations() {
  return MIGRATION_DIRS.flatMap((dir) =>
    readdirSync(join(ROOT, dir))
      .filter((file) => file.endsWith(".sql") && !/_(rollback|verify)\.sql$/.test(file))
      .filter((file) => {
        const version = migrationVersion(file);
        return version !== null && version > WRITE_GATE_MIGRATION_VERSION;
      })
      .map((file) => ({ file: `${dir}/${file}`, sql: readFileSync(join(ROOT, dir, file), "utf8") })),
  );
}

describe("write gate: classificação obrigatória de tabelas novas", () => {
  it("toda migration posterior ao bloqueio protege ou isenta as tabelas que cria", () => {
    const problems = newerMigrations()
      .map(({ file, sql }) => ({ file, tables: unclassifiedTables(sql) }))
      .filter((entry) => entry.tables.length > 0)
      .map((entry) => `${entry.file}: ${entry.tables.join(", ")}`);
    expect(
      problems,
      "Classifique cada tabela nova: select public.bloom_write_gate_protect('public.<tabela>'); " +
        "ou insert into public.bloom_write_gate_exemptions (table_name, reason) values ('<tabela>', '<motivo>');",
    ).toEqual([]);
  });

  it("detecta tabela nova sem classificação", () => {
    expect(unclassifiedTables("create table public.homework (id uuid primary key);")).toEqual(["homework"]);
    expect(unclassifiedTables('CREATE TABLE IF NOT EXISTS "homework" (id int);')).toEqual(["homework"]);
  });

  it("aceita tabela protegida ou isenta no mesmo arquivo", () => {
    expect(
      unclassifiedTables("create table public.homework (id int);\nselect public.bloom_write_gate_protect('public.homework');"),
    ).toEqual([]);
    expect(
      unclassifiedTables(
        "create table public.public_form (id int);\n" +
          "insert into public.bloom_write_gate_exemptions (table_name, reason) values ('public_form', 'formulário público');",
      ),
    ).toEqual([]);
  });

  it("ignora tabelas temporárias, de outros schemas e comentários", () => {
    expect(
      createdPublicTables(
        "create temp table t1 (id int);\ncreate table storage.x (id int);\n-- create table public.y (id int);\ncreate table z (id int);",
      ),
    ).toEqual(["z"]);
  });

  it("a lista de isenções da verificação acompanha a da migration", () => {
    const listed = (sql: string) => new Set([...sql.matchAll(/'((?:[a-z]+_)*[a-z]+)'/g)].map((m) => m[1]));
    const migration = readFileSync(join(ROOT, "docs/migrations/20261207120000_subscription_write_gate_manual.sql"), "utf8");
    const verify = readFileSync(join(ROOT, "docs/migrations/20261207120000_subscription_write_gate_verify.sql"), "utf8");
    const exemptBlock = /insert into public\.bloom_write_gate_exemptions[\s\S]*?on conflict/.exec(migration)![0];
    const exempt = [...exemptBlock.matchAll(/\('([a-z_]+)',/g)].map((m) => m[1]).sort();
    const verifyBlock = /isentas_previstas as \([\s\S]*?\)\s*,/.exec(verify)![0];
    const verifyList = [...listed(verifyBlock)].filter((name) => name !== "isentas_previstas").sort();
    expect(verifyList).toEqual(exempt);
  });
});

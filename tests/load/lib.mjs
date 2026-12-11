// Biblioteca do driver de carga LOCAL: professores fictícios, chamadas HTTP reais (gateway Supabase local
// e backend da Bloom), métricas e amostragem de conexões do Postgres. Nunca aponta para produção.
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import crypto from "node:crypto";

export const GATEWAY = process.env.GATEWAY_URL ?? "http://127.0.0.1:54321";
export const BACKEND = process.env.BACKEND_URL ?? "http://127.0.0.1:3100";
export const SIM = process.env.SIM_URL ?? "http://127.0.0.1:54400";
export const ANON_KEY = process.env.ANON_KEY;
export const SERVICE_ROLE_KEY = process.env.SERVICE_ROLE_KEY;
export const LEGAL = { accepted: true, terms_version: "2026-12-11", privacy_version: "2026-12-08", minors_declaration_version: "2026-12-11" };
export const RUN = process.env.LOAD_RUN_ID ?? crypto.randomBytes(3).toString("hex");

// Só aceita alvos locais: proteção contra apontar o teste para produção por engano.
for (const u of [GATEWAY, BACKEND, SIM]) {
  const host = new URL(u).hostname;
  if (!["127.0.0.1", "localhost"].includes(host)) throw new Error(`alvo não local recusado: ${u}`);
}

export const sql = postgres(`postgres://postgres:${process.env.PG_PASSWORD}@127.0.0.1:54322/postgres`, { max: 4, onnotice: () => {} });
export const admin = createClient(GATEWAY, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

export const newClient = () =>
  createClient(GATEWAY, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });

// ---------------------------------------------------------------- métricas
export class Metrics {
  constructor() { this.ops = new Map(); }
  add(op, ms, ok, status) {
    const list = this.ops.get(op) ?? [];
    list.push({ ms, ok, status: String(status ?? (ok ? "ok" : "error")), t: performance.now() });
    this.ops.set(op, list);
  }
  async time(op, fn) {
    const t0 = performance.now();
    try {
      const out = await fn();
      const ok = out?.ok !== false;
      this.add(op, performance.now() - t0, ok, out?.status);
      return out;
    } catch (e) {
      this.add(op, performance.now() - t0, false, e?.status ?? e?.message ?? "exception");
      return { ok: false, error: e };
    }
  }
  summary(op) {
    const list = this.ops.get(op) ?? [];
    if (!list.length) return null;
    const ms = list.map((x) => x.ms).sort((a, b) => a - b);
    const q = (p) => ms[Math.min(ms.length - 1, Math.ceil((p / 100) * ms.length) - 1)];
    const ok = list.filter((x) => x.ok).length;
    const t0 = Math.min(...list.map((x) => x.t - x.ms)), t1 = Math.max(...list.map((x) => x.t));
    const status = {};
    for (const x of list) if (!x.ok) status[x.status] = (status[x.status] ?? 0) + 1;
    return {
      op, n: list.length, ok, err: list.length - ok, rate: +(100 * ok / list.length).toFixed(1),
      mean: +(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(0), p50: +q(50).toFixed(0), p95: +q(95).toFixed(0),
      p99: +q(99).toFixed(0), max: +ms[ms.length - 1].toFixed(0), rps: +(list.length / Math.max(0.001, (t1 - t0) / 1000)).toFixed(1),
      timeouts: list.filter((x) => /timeout|TIMEOUT|abort/i.test(x.status)).length,
      s429: list.filter((x) => x.status === "429").length, s5xx: list.filter((x) => /^5\d\d$/.test(x.status)).length, errors: status,
    };
  }
  all() { return [...this.ops.keys()].map((k) => this.summary(k)); }
}

// ---------------------------------------------------------------- conexões do Postgres
export function connectionSampler(intervalMs = 250) {
  let max = 0, maxActive = 0, samples = 0, stop = false;
  const byUser = {};
  const loop = (async () => {
    while (!stop) {
      try {
        const [r] = await sql`select count(*)::int as n, count(*) filter (where state = 'active')::int as a from pg_stat_activity where datname = 'postgres' and backend_type = 'client backend'`;
        max = Math.max(max, r.n); maxActive = Math.max(maxActive, r.a); samples++;
        for (const u of await sql`select coalesce(usename, '?') as u, count(*)::int as n from pg_stat_activity where datname = 'postgres' and backend_type = 'client backend' group by 1`)
          byUser[u.u] = Math.max(byUser[u.u] ?? 0, u.n);
      } catch { /* banco indisponível: ignora a amostra */ }
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  })();
  return { async stop() { stop = true; await loop; return { maxConnections: max, maxActive, samples, byUser }; } };
}

// ---------------------------------------------------------------- chamadas
export async function backend(path, token, body = {}, timeoutMs = 30_000) {
  const r = await fetch(`${BACKEND}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.ok ? 200 : (json.error ?? r.status), http: r.status, data: json.result, error: json.error, timings: r.headers.get("x-timings") };
}

export async function sim(path, body) {
  const r = await fetch(`${SIM}${path}`, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
}

export const rest = (res, op) => ({ ok: !res.error, status: res.error ? (res.error.code || res.status || "error") : 200, data: res.data, error: res.error, op });

export const teacherEmail = (i, tag = "t") => `load-${RUN}-${tag}${String(i).padStart(3, "0")}@bloom-load.test`;
export const PASSWORD = "Load-test-only-" + RUN + "-Aa1!";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Distribui o início de N tarefas numa janela curta (campanha de lançamento). */
export async function burst(n, windowMs, fn) {
  return Promise.all(Array.from({ length: n }, (_, i) => sleep(Math.random() * windowMs).then(() => fn(i))));
}

/** Executa n tarefas com no máximo `concurrency` simultâneas (usuários simultâneos). */
export async function pool(items, concurrency, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

export function printTable(title, rows) {
  console.log(`\n### ${title}`);
  console.log("| operação | n | ok | erro | sucesso % | média | p50 | p95 | p99 | máx | req/s | timeouts | 429 | 5xx | erros |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const s of rows.filter(Boolean)) {
    console.log(`| ${s.op} | ${s.n} | ${s.ok} | ${s.err} | ${s.rate} | ${s.mean} | ${s.p50} | ${s.p95} | ${s.p99} | ${s.max} | ${s.rps} | ${s.timeouts} | ${s.s429} | ${s.s5xx} | ${Object.entries(s.errors).map(([k, v]) => `${k}×${v}`).join(", ").slice(0, 120)} |`);
  }
}

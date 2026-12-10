// ETAPA 8 — resiliência: Supabase lento, pico de requisições, instância do backend morrendo no meio do checkout,
// webhook com o backend fora do ar e retomada. Stack LOCAL. Uso: node tests/load/resilience.mjs
import { Metrics, backend, sim, newClient, teacherEmail, PASSWORD, LEGAL, pool, sql, printTable, sleep, RUN, GATEWAY } from "./lib.mjs";
import { execSync } from "node:child_process";
import fs from "node:fs";

const results = [];
const verdict = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(`${ok ? "OK  " : "FALHA"} ${name} — ${JSON.stringify(detail)}`); };
const svc = (cmd) => execSync(`bash tests/load/services.sh ${cmd}`, { stdio: "pipe", env: process.env }).toString();
const gwDelay = (ms) => fetch(`${GATEWAY}/_gw/delay?ms=${ms}`, { method: "POST" });
const ckId = (url) => url.split("/").pop();
const m = new Metrics();
const count = (arr) => arr.reduce((a, s) => ({ ...a, [s]: (a[s] ?? 0) + 1 }), {});

async function signup(i) {
  const c = newClient();
  const su = await c.auth.signUp({ email: teacherEmail(i, "R"), password: PASSWORD, options: { data: { bloom_legal: LEGAL } } });
  if (su.error) throw new Error(su.error.message);
  await c.rpc("bloom_onboarding_initial_setup", { p_packages: [], p_monthly_goal: 4000, p_time_off: [] });
  await c.from("profiles").update({ onboarding_completed: true }).eq("id", su.data.user.id);
  const { data } = await c.auth.getSession();
  return { c, id: su.data.user.id, token: data.session.access_token };
}
const gateOf = async (t) => { let g = (await t.c.rpc("my_access_gate")).data; if (Array.isArray(g)) g = g[0]; return g?.gate ?? g; };

const T = await pool([...Array(60).keys()], 20, signup);

// 8.1 Supabase lento: cada ida ao Supabase (Auth/REST/Storage) recebe +300 ms e +1000 ms
for (const ms of [300, 1000]) {
  const group = T.slice(ms === 300 ? 0 : 10, ms === 300 ? 10 : 20);
  await gwDelay(ms);
  const ov = await Promise.all(group.map((t) => m.time(`R1_overview_supabase_+${ms}ms`, () => backend("/_fn/getBillingOverview", t.token, {}, 60_000))));
  const ck = await Promise.all(group.map((t) => m.time(`R1_checkout_supabase_+${ms}ms`, () => backend("/_fn/startProCheckout", t.token, { method: "CARD" }, 60_000))));
  const dash = await Promise.all(group.map((t) => m.time(`R1_painel_supabase_+${ms}ms`, async () => {
    const r = await Promise.all([t.c.from("students").select("id"), t.c.from("calendar_events").select("id"), t.c.rpc("my_access_gate")]);
    return { ok: r.every((x) => !x.error) };
  })));
  await gwDelay(0);
  const done = await Promise.all(ck.filter((c) => c.ok).map((c) => sim("/_sim/complete", { checkoutId: ckId(c.data.url) })));
  const s = m.summary(`R1_checkout_supabase_+${ms}ms`);
  verdict(`8.1 Supabase +${ms} ms por chamada`, ov.every((x) => x.ok) && ck.every((x) => x.ok) && dash.every((x) => x.ok) && done.every((d) => d.results[0].status === 200),
    { checkoutMedioMs: s.mean, checkoutMaxMs: s.max, idasAoSupabaseEstimadas: Math.round(s.mean / ms), webhooks: count(done.map((d) => d.results[0].status)) });
}

// 8.2 pico: 300 requisições de /assinatura ao mesmo tempo (40 professores sem assinatura)
{
  const group = T.slice(20, 60);
  const out = await Promise.all(Array.from({ length: 300 }, (_, i) => m.time("R2_pico_overview_300", () => backend("/_fn/getBillingOverview", group[i % 40].token, {}, 60_000))));
  const s = m.summary("R2_pico_overview_300");
  verdict("8.2 pico de 300 requisições simultâneas", out.every((o) => o.ok), { ok: s.ok, p95: s.p95, max: s.max, erros: s.errors });
}

// 8.3 instância do backend morre (SIGKILL) com 20 checkouts em voo; o professor tenta de novo
{
  const group = T.slice(20, 40);
  await sim("/_sim/faults", { createLatencyMs: 1500 });
  const before = await sim("/_sim/stats");
  const inflight = Promise.all(group.map((t) => backend("/_fn/startProCheckout", t.token, { method: "CARD" }, 20_000).catch((e) => ({ ok: false, error: e.name ?? "network" }))));
  await sleep(800);
  svc("kill-backend");
  const first = await inflight;
  await sim("/_sim/reset-faults", {});
  svc("restart-backend");
  const t0 = performance.now();
  const retry1 = await Promise.all(group.map((t) => backend("/_fn/startProCheckout", t.token, { method: "CARD" })));
  // a página tenta de novo sozinha a cada 5 s por até 60 s após o clique (CHECKOUT_BUSY_RETRY_MS/MAX_WAIT_MS)
  const recovered = new Map();
  retry1.forEach((r, i) => { if (r.ok) recovered.set(i, 0); });
  while (recovered.size < group.length && performance.now() - t0 < 60_000) {
    await sleep(5000);
    await Promise.all(group.map(async (t, i) => {
      if (recovered.has(i)) return;
      const r = await backend("/_fn/startProCheckout", t.token, { method: "CARD" });
      if (r.ok) recovered.set(i, Math.round(performance.now() - t0));
    }));
  }
  const after = await sim("/_sim/stats");
  const rows = await sql`select teacher_id, count(*)::int n from public.billing_subscriptions where teacher_id = any(${group.map((t) => t.id)}) group by 1`;
  const waits = [...recovered.values()].filter((v) => v > 0);
  verdict("8.3 backend morre com 20 checkouts em voo → nova tentativa automática (5 s / até 60 s) recupera", recovered.size === group.length && rows.every((r) => r.n === 1),
    { primeiraTentativa: count(first.map((f) => (f.ok ? "url" : f.error))), novaTentativaImediata: count(retry1.map((r) => (r.ok ? "url" : r.error))),
      recuperadosApósEspera: waits.length, esperaMaxMs: waits.length ? Math.max(...waits) : 0, criadosNoProvedor: after.create_ok - before.create_ok, linhasPorProfessorMax: Math.max(...rows.map((r) => r.n)) });
  group.forEach((t) => { t.retryDone = true; });
}

// 8.4 webhook chega com o backend fora do ar; a AbacatePay reenvia depois
{
  const group = T.slice(40, 50);
  const cks = await Promise.all(group.map((t) => backend("/_fn/startProCheckout", t.token, { method: "CARD" })));
  svc("kill-backend");
  const down = await Promise.all(cks.map((c) => sim("/_sim/complete", { checkoutId: ckId(c.data.url), timeoutMs: 3000 })));
  const gatesDown = await Promise.all(group.map(gateOf));
  svc("restart-backend");
  const re = await Promise.all(cks.map((c, i) => sim("/_sim/complete", { checkoutId: ckId(c.data.url), eventId: down[i].eventId })));
  const gates = await Promise.all(group.map(gateOf));
  verdict("8.4 webhook com backend fora → reentrega ativa o trial", re.every((r) => r.results[0].status === 200) && gates.every((g) => g === "trial"),
    { durante: count(down.map((d) => d.results[0].status)), gateDurante: count(gatesDown), reentrega: count(re.map((r) => r.results[0].status)), gateDepois: count(gates) });
}

// 8.5 reinício gracioso do backend entre requisições (deploy/cold start): nada se perde
{
  const group = T.slice(50, 60);
  svc("restart-backend");
  const t0 = performance.now();
  const first = await Promise.all(group.map((t) => backend("/_fn/getBillingOverview", t.token)));
  verdict("8.5 primeira requisição após reinício (cold start)", first.every((f) => f.ok), { ms: Math.round(performance.now() - t0) });
}

printTable("Etapa 8 — resiliência", m.all());
console.log(`\nResultado: ${results.filter((r) => r.ok).length}/${results.length}`);
fs.writeFileSync(`/tmp/bloom-load-results/resilience-${RUN}.json`, JSON.stringify({ results, metrics: m.all() }, null, 2));
await sql.end();

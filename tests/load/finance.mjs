// ETAPAS 4 e 5 — concorrência financeira, falhas da AbacatePay (simulada), Supabase indisponível e segurança.
// Tudo contra a stack LOCAL: backend real da Bloom + simulador da AbacatePay + Postgres/GoTrue/PostgREST locais.
// Uso: node tests/load/finance.mjs [N=100]
import { Metrics, backend, sim, newClient, teacherEmail, PASSWORD, LEGAL, pool, sql, connectionSampler, printTable, sleep, RUN, GATEWAY, ANON_KEY } from "./lib.mjs";
import { execSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";

const N = Number(process.argv[2] ?? 100);
const results = [];
const verdict = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(`${ok ? "OK  " : "FALHA"} ${name} — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };
const ckId = (url) => url.split("/").pop();
const compose = (args) => execSync(`docker compose -p bloom-load -f tests/load/docker-compose.yml --env-file /tmp/claude-0/s/758566051475/scratchpad/load.env ${args}`, { stdio: "pipe" });

async function signup(tag, i) {
  const c = newClient();
  const email = teacherEmail(i, tag);
  const su = await c.auth.signUp({ email, password: PASSWORD, options: { data: { bloom_legal: LEGAL } } });
  if (su.error) throw new Error(`signup ${email}: ${su.error.message}`);
  const id = su.data.user.id;
  await c.rpc("bloom_onboarding_initial_setup", { p_packages: [], p_monthly_goal: 4000, p_time_off: [] });
  await c.from("profiles").update({ onboarding_completed: true }).eq("id", id);
  const { data } = await c.auth.getSession();
  return { c, id, email, token: data.session.access_token };
}
const gate = async (t) => (await t.c.rpc("my_access_gate")).data;
const gateOf = async (t) => { let g = await gate(t); if (Array.isArray(g)) g = g[0]; return typeof g === "string" ? g : g?.gate ?? JSON.stringify(g); };
const subsOf = (id) => sql`select status, provider_checkout_id, provider_subscription_id, activated_at, trial_ends_at, duplicate_of from public.billing_subscriptions where teacher_id = ${id} order by created_at`;
const simStats = () => sim("/_sim/stats");
const resetFaults = () => sim("/_sim/reset-faults", {});
const m = new Metrics();

console.log(`Preparando ${N} professores sem assinatura (tag F)...`);
const T = await pool([...Array(N).keys()], 20, (i) => signup("F", i));

// ---------------------------------------------------------------- 4.1 100 checkouts simultâneos (mesmo instante)
{
  const before = await simStats();
  const conn = connectionSampler();
  const out = await Promise.all(T.map((t) => m.time("F1_checkout_simultaneo", () => backend("/_fn/startProCheckout", t.token, { method: "CARD" }))));
  const c = await conn.stop();
  const after = await simStats();
  const ids = out.filter((o) => o.ok).map((o) => ckId(o.data.url));
  // cada checkout criado na AbacatePay (simulada) carrega o professor que o pediu: nenhum checkout alheio
  let foreign = 0;
  for (const [i, o] of out.entries()) {
    if (!o.ok) continue;
    const ck = await sim(`/_sim/checkout?id=${ckId(o.data.url)}`);
    const row = (await sql`select teacher_id from public.billing_subscriptions where provider_checkout_id = ${ck.id}`)[0];
    if (row?.teacher_id !== T[i].id || JSON.stringify(ck).indexOf(T[i].id) < 0) foreign++;
  }
  verdict("4.1 100 checkouts simultâneos", ids.length === N && new Set(ids).size === N && foreign === 0 && after.create_ok - before.create_ok === N,
    { ok: ids.length, unicos: new Set(ids).size, alheios: foreign, criadosNoProvedor: after.create_ok - before.create_ok, conexoes: c.maxConnections });
  T.forEach((t, i) => { t.checkout = out[i].ok ? ckId(out[i].data.url) : null; });
}

// ---------------------------------------------------------------- 4.2 100 webhooks simultâneos
{
  const t0 = performance.now();
  const out = await Promise.all(T.map((t) => sim("/_sim/complete", { checkoutId: t.checkout })));
  const wall = performance.now() - t0;
  out.forEach((o) => m.add("F2_webhook_simultaneo", o.results?.[0]?.ms ?? 0, o.results?.[0]?.status === 200, o.results?.[0]?.status));
  T.forEach((t, i) => { t.subscription = out[i].subscriptionId; t.trialEvent = out[i].eventId; });
  const [agg] = await sql`select count(*) filter (where status = 'trialing')::int tr, count(*)::int n, count(distinct teacher_id)::int prof from public.billing_subscriptions where teacher_id = any(${T.map((t) => t.id)})`;
  const gates = await pool(T, 25, gateOf);
  verdict("4.2 100 webhooks simultâneos", out.every((o) => o.results?.[0]?.status === 200) && agg.tr === N && agg.n === N && gates.every((g) => g === "trial"),
    { webhooks200: out.filter((o) => o.results?.[0]?.status === 200).length, trialing: agg.tr, linhas: agg.n, gateTrial: gates.filter((g) => g === "trial").length, paredeMs: Math.round(wall) });
}

// ---------------------------------------------------------------- 4.3 webhook duplicado (mesmo evento 5× ao mesmo tempo) e reentrega
{
  const sample = T.slice(0, 20);
  const out = await Promise.all(sample.map((t) => sim("/_sim/complete", { checkoutId: t.checkout, eventId: t.trialEvent, copies: 5 })));
  const statuses = out.flatMap((o) => o.results.map((r) => r.status));
  const [agg] = await sql`select count(*)::int n from public.billing_subscriptions where teacher_id = any(${sample.map((t) => t.id)})`;
  const [ev] = await sql`select count(*)::int n from public.billing_events where event_id = any(${sample.map((t) => t.trialEvent)})`;
  verdict("4.3 mesmo evento 5× simultâneo (20 professores)", statuses.every((s) => s === 200) && agg.n === 20 && ev.n === 20,
    { respostas: statuses.reduce((a, s) => ({ ...a, [s]: (a[s] ?? 0) + 1 }), {}), assinaturas: agg.n, eventosGravados: ev.n });
}

// ---------------------------------------------------------------- 4.4 fora de ordem: pagamento confirmado e depois cancelamento antigo
{
  const t = T[20], t2 = T[21];
  const now = Date.now();
  const paid = await sim("/_sim/deliver", { subscriptionId: t.subscription, type: "subscription.renewed", status: "ACTIVE", at: new Date(now).toISOString() });
  const stale = await sim("/_sim/deliver", { subscriptionId: t.subscription, type: "subscription.cancelled", status: "ACTIVE", at: new Date(now - 3600_000).toISOString() });
  const s1 = (await subsOf(t.id))[0];
  // trial_started antigo depois do pagamento não pode rebaixar
  const oldTrial = await sim("/_sim/complete", { checkoutId: t2.checkout, at: new Date(now - 7200_000).toISOString() });
  const paid2 = await sim("/_sim/deliver", { subscriptionId: t2.subscription, type: "subscription.renewed", status: "ACTIVE", at: new Date(now).toISOString() });
  const oldTrial2 = await sim("/_sim/complete", { checkoutId: t2.checkout, at: new Date(now - 7200_000).toISOString() });
  const s2 = (await subsOf(t2.id))[0];
  // por projeto, subscription.cancelled nunca é "atrasado" (cancelamento é terminal na AbacatePay): aplica mesmo fora de ordem
  verdict("4.4 eventos fora de ordem (trial antigo não rebaixa pago; cancelamento é terminal)", s1.status === "cancelled" && s2.status === "active" && s2.activated_at && (await gateOf(t2)) === "ok",
    { pago: paid.result.status, cancelAntigo: stale.result.status, estadoA: s1.status, trialAntigo: oldTrial.results[0].status, pago2: paid2.result.status, trialAntigo2: oldTrial2.results[0].status, estadoB: s2.status, gateA: await gateOf(t) });
}

// ---------------------------------------------------------------- 4.5 webhook atrasado (5 s) concorrendo com uso do app
{
  const t = T[22];
  const pending = sim("/_sim/deliver", { subscriptionId: t.subscription, type: "subscription.renewed", status: "ACTIVE", delayMs: 5000 });
  const during = await gateOf(t);
  const r = await pending;
  verdict("4.5 webhook atrasado 5 s", during === "trial" && r.result.status === 200 && (await gateOf(t)) === "ok", { gateDurante: during, status: r.result.status, gateDepois: await gateOf(t) });
}

// ---------------------------------------------------------------- 4.6 mesmo professor clica 10× (simultâneo e sequencial)
{
  const fresh = await signup("F", 900);
  const before = await simStats();
  const out = await Promise.all(Array.from({ length: 10 }, () => backend("/_fn/startProCheckout", fresh.token, { method: "CARD" })));
  const after = await simStats();
  const urls = new Set(out.filter((o) => o.ok).map((o) => o.data.url));
  const seq = [];
  for (let i = 0; i < 10; i++) seq.push(await backend("/_fn/startProCheckout", fresh.token, { method: "CARD" }));
  const after2 = await simStats();
  const rows = await subsOf(fresh.id);
  verdict("4.6 mesmo professor 10× simultâneo + 10× sequencial", after.create_ok - before.create_ok === 1 && urls.size === 1 && after2.create_ok === after.create_ok && rows.length === 1,
    { respostas: out.map((o) => (o.ok ? "url" : o.error)).reduce((a, s) => ({ ...a, [s]: (a[s] ?? 0) + 1 }), {}), urlsDistintas: urls.size, criadosNoProvedor: after2.create_ok - before.create_ok, sequenciaisMesmaUrl: seq.every((o) => o.ok && urls.has(o.data.url)), linhas: rows.length });
  // dois cliques com métodos diferentes ao mesmo tempo (CARD x PIX) para outro professor
  const f2 = await signup("F", 901);
  const b2 = await simStats();
  const mix = await Promise.all([backend("/_fn/startProCheckout", f2.token, { method: "CARD" }), backend("/_fn/startProCheckout", f2.token, { method: "PIX" })]);
  const a2 = await simStats();
  verdict("4.6b CARD e PIX ao mesmo tempo", a2.create_ok - b2.create_ok <= 2 && (await subsOf(f2.id)).length <= 2, { respostas: mix.map((o) => (o.ok ? "url" : o.error)), criados: a2.create_ok - b2.create_ok, linhas: (await subsOf(f2.id)).length });
  // pagar os dois checkouts (se houver dois) não pode resultar em duas assinaturas cobráveis
  const ids = mix.filter((o) => o.ok).map((o) => ckId(o.data.url));
  const done = await Promise.all([...new Set(ids)].map((id) => sim("/_sim/complete", { checkoutId: id })));
  await sleep(500);
  const rows2 = await subsOf(f2.id);
  verdict("4.6c pagar os dois checkouts do mesmo professor", rows2.filter((r) => ["trialing", "active"].includes(r.status)).length === 1,
    { webhooks: done.map((d) => d.results?.[0]?.status), linhas: rows2.map((r) => r.status + (r.duplicate_of ? "(dup)" : "")) });
}

// ---------------------------------------------------------------- 4.7 AbacatePay 429 / 500 na criação; o professor tenta de novo
for (const status of [429, 500]) {
  const t = await signup("F", 1000 + status);
  await sim("/_sim/faults", { createStatus: status, createErrorRate: 1 });
  const fail = await m.time(`F7_checkout_provedor_${status}`, () => backend("/_fn/startProCheckout", t.token, { method: "CARD" }));
  const leftover = (await sql`select count(*)::int n from public.billing_checkout_leases where teacher_id = ${t.id}`)[0].n;
  await resetFaults();
  const retry = await backend("/_fn/startProCheckout", t.token, { method: "CARD" });
  verdict(`4.7 provedor ${status} e nova tentativa imediata`, !fail.ok && retry.ok && (await subsOf(t.id)).length === 1,
    { erro: fail.error, http: fail.http, leaseRestante: leftover, novaTentativa: retry.ok ? "url" : retry.error, linhas: (await subsOf(t.id)).length });
}

// ---------------------------------------------------------------- 4.8 latência da AbacatePay 1/3/5/10/20 s
for (const s of [1, 3, 5, 10, 20]) {
  const t = await signup("F", 1100 + s);
  await sim("/_sim/faults", { createLatencyMs: s * 1000 });
  const before = await simStats();
  const r = await m.time(`F8_checkout_latencia_${s}s`, () => backend("/_fn/startProCheckout", t.token, { method: "CARD" }, 60_000));
  await resetFaults();
  await sleep(s === 20 ? 6000 : 200); // deixa o provedor terminar a criação que a Bloom abandonou
  const after = await simStats();
  const retry = r.ok ? null : await backend("/_fn/startProCheckout", t.token, { method: "CARD" });
  const rows = await subsOf(t.id);
  verdict(`4.8 latência ${s} s`, s < 15 ? r.ok && rows.length === 1 : !r.ok && retry?.ok && rows.length === 1,
    { resultado: r.ok ? "url" : r.error, criadosNoProvedor: after.create_ok - before.create_ok, novaTentativa: retry ? (retry.ok ? "url" : retry.error) : "-", linhasNaBloom: rows.length });
}

// ---------------------------------------------------------------- 4.9 falha entre webhook e ativação (leitura da assinatura no provedor falha)
{
  const t = await signup("F", 400);
  const ck = await backend("/_fn/startProCheckout", t.token, { method: "CARD" });
  await sim("/_sim/faults", { getStatus: 500, getErrorRate: 1 });
  const first = await sim("/_sim/complete", { checkoutId: ckId(ck.data.url) });
  const gDuring = await gateOf(t);
  await resetFaults();
  const redelivery = await sim("/_sim/complete", { checkoutId: ckId(ck.data.url), eventId: first.eventId });
  verdict("4.9 provedor falha na leitura durante o webhook → reentrega", first.results[0].status === 502 && gDuring === "subscription_required" && redelivery.results[0].status === 200 && (await gateOf(t)) === "trial",
    { primeira: first.results[0].status, gateDurante: gDuring, reentrega: redelivery.results[0].status, gateDepois: await gateOf(t) });
  // provedor lento (12 s) na leitura: o GET tem timeout de 10 s → 502 e reentrega
  const t2 = await signup("F", 401);
  const ck2 = await backend("/_fn/startProCheckout", t2.token, { method: "CARD" });
  await sim("/_sim/faults", { getLatencyMs: 12_000 });
  const slow = await sim("/_sim/complete", { checkoutId: ckId(ck2.data.url) });
  await resetFaults();
  const re2 = await sim("/_sim/complete", { checkoutId: ckId(ck2.data.url), eventId: slow.eventId });
  verdict("4.9b leitura do provedor 12 s (timeout 10 s) → reentrega", slow.results[0].status === 502 && re2.results[0].status === 200 && (await gateOf(t2)) === "trial",
    { primeira: slow.results[0].status, ms: Math.round(slow.results[0].ms), reentrega: re2.results[0].status });
}

// ---------------------------------------------------------------- 4.10 requisição interrompida (navegador fechado) durante o checkout
{
  const t = await signup("F", 500);
  await sim("/_sim/faults", { createLatencyMs: 2000 });
  const before = await simStats();
  const aborted = await backend("/_fn/startProCheckout", t.token, { method: "CARD" }, 300).catch((e) => ({ ok: false, error: e.name }));
  await sleep(2500);
  await resetFaults();
  const retry = await backend("/_fn/startProCheckout", t.token, { method: "CARD" });
  const after = await simStats();
  verdict("4.10 navegador fecha no meio do checkout e reabre", retry.ok && after.create_ok - before.create_ok === 1 && (await subsOf(t.id)).length === 1,
    { primeira: aborted.error ?? "?", novaTentativa: retry.ok ? `url reused=${retry.data.reused}` : retry.error, criadosNoProvedor: after.create_ok - before.create_ok });
}

// ---------------------------------------------------------------- 4.11 Supabase indisponível (PostgREST parado ~6 s) durante checkouts
{
  const group = await pool([...Array(10).keys()], 10, (i) => signup("F", 600 + i));
  compose("stop rest");
  const t0 = performance.now();
  const during = await Promise.all(group.map((t) => m.time("F11_checkout_supabase_fora", () => backend("/_fn/startProCheckout", t.token, { method: "CARD" }, 20_000))));
  await sleep(Math.max(0, 6000 - (performance.now() - t0)));
  compose("start rest");
  let up = false; for (let i = 0; i < 40 && !up; i++) { await sleep(500); up = (await fetch(`${GATEWAY}/rest/v1/`, { headers: { apikey: ANON_KEY } }).catch(() => null))?.ok ?? false; }
  const after = await Promise.all(group.map((t) => m.time("F11_checkout_apos_volta", () => backend("/_fn/startProCheckout", t.token, { method: "CARD" }))));
  const rows = (await sql`select count(*)::int n, count(distinct teacher_id)::int p from public.billing_subscriptions where teacher_id = any(${group.map((t) => t.id)})`)[0];
  verdict("4.11 PostgREST fora do ar e volta", during.every((d) => !d.ok) && after.every((a) => a.ok) && rows.n === 10 && rows.p === 10,
    { durante: during.map((d) => d.error).reduce((a, s) => ({ ...a, [s]: (a[s] ?? 0) + 1 }), {}), depois: after.filter((a) => a.ok).length, linhas: rows.n });
  // webhook com o banco fora: 5xx (a AbacatePay reenvia) e a reentrega ativa
  const wt = group[0];
  compose("stop rest");
  const w1 = await sim("/_sim/complete", { checkoutId: ckId(after[0].data.url) });
  compose("start rest");
  up = false; for (let i = 0; i < 40 && !up; i++) { await sleep(500); up = (await fetch(`${GATEWAY}/rest/v1/`, { headers: { apikey: ANON_KEY } }).catch(() => null))?.ok ?? false; }
  const w2 = await sim("/_sim/complete", { checkoutId: ckId(after[0].data.url), eventId: w1.eventId });
  verdict("4.11b webhook com o banco fora → 5xx e reentrega", w1.results[0].status >= 500 && w2.results[0].status === 200 && (await gateOf(wt)) === "trial",
    { primeira: w1.results[0].status, reentrega: w2.results[0].status });
}

// ---------------------------------------------------------------- 4.12 retentativa automática + manual juntas; evento de outro professor
{
  const t = await signup("F", 700), other = await signup("F", 701);
  const ck = await backend("/_fn/startProCheckout", t.token, { method: "CARD" });
  const ev = await sim("/_sim/complete", { checkoutId: ckId(ck.data.url), deliver: false });
  // reentrega da AbacatePay + clique manual de nova tentativa ao mesmo tempo (o mesmo evento e um novo evento igual)
  const [a, b, c2] = await Promise.all([
    sim("/_sim/complete", { checkoutId: ckId(ck.data.url), eventId: ev.event.id }),
    sim("/_sim/complete", { checkoutId: ckId(ck.data.url), eventId: ev.event.id }),
    backend("/_fn/startProCheckout", t.token, { method: "CARD" }),
  ]);
  const rows = await subsOf(t.id);
  verdict("4.12 reentrega + clique manual simultâneos", rows.length === 1 && rows[0].status === "trialing", { webhooks: [a.results[0].status, b.results[0].status], clique: c2.ok ? "url" : c2.error, linhas: rows.map((r) => r.status) });
  // o evento do professor A não pode ativar B: assinatura falsa assinada, checkout desconhecido, segredo errado
  const forged = await sim("/_sim/complete", { checkoutId: ckId(ck.data.url), badSignature: true });
  const noSecret = await sim("/_sim/complete", { checkoutId: ckId(ck.data.url), noSecret: true });
  verdict("4.12b evento de A não ativa B; assinatura/segredo inválidos recusados", (await gateOf(other)) === "subscription_required" && forged.results[0].status === 401 && noSecret.results[0].status === 401,
    { gateB: await gateOf(other), assinaturaFalsa: forged.results[0].status, semSegredo: noSecret.results[0].status });
}

// ---------------------------------------------------------------- 4.13 cancelPolicy fora da documentação (NOW/NEXT_CYCLE)
{
  const t = T[24];
  const before = (await subsOf(t.id))[0];
  const unknown = await sim("/_sim/deliver", { subscriptionId: t.subscription, type: "subscription.cancelled", status: "CANCELLED", cancelPolicy: "IMMEDIATELY" });
  const mid = (await subsOf(t.id))[0];
  const gMid = await gateOf(t);
  const redelivery = await sim("/_sim/deliver", { subscriptionId: t.subscription, type: "subscription.cancelled", status: "CANCELLED", cancelPolicy: "IMMEDIATELY", eventId: unknown.eventId });
  const [ev] = await sql`select count(*)::int n from public.billing_events where event_id = ${unknown.eventId}`;
  const valid = await sim("/_sim/deliver", { subscriptionId: t.subscription, type: "subscription.cancelled", status: "CANCELLED", cancelPolicy: "next_cycle" });
  const after = (await subsOf(t.id))[0];
  verdict("4.13 cancelPolicy desconhecido: 503 repetível, nada muda; valor documentado aplica", unknown.result.status === 503 && redelivery.result.status === 503 && mid.status === before.status && gMid === "trial" && ev.n === 0 && valid.result.status === 200 && after.status === "cancelled",
    { desconhecido: unknown.result.status, reentrega: redelivery.result.status, estadoDurante: mid.status, gateDurante: gMid, eventosGravados: ev.n, documentado: valid.result.status, estadoDepois: after.status });
}

// ================================================================ ETAPA 5 — segurança no estado #236/#238
{
  const states = { trial: T[30], pago: T[23] };
  await sim("/_sim/deliver", { subscriptionId: T[23].subscription, type: "subscription.renewed", status: "ACTIVE" });
  states.expirado = T[31];
  await sql`update public.billing_subscriptions set trial_ends_at = now() - interval '1 minute', current_period_end = now() - interval '1 minute', next_charge_at = now() - interval '1 minute' where teacher_id = ${states.expirado.id}`;
  states.manual = await signup("F", 800);
  await sql`update public.teacher_subscriptions set plan = 'pro', access_source = 'manual' where teacher_id = ${states.manual.id}`;
  states.bloqueado = await signup("F", 801);
  const seedStudent = async (t) => (await sql`insert into public.students (teacher_id, full_name) values (${t.id}, 'Aluno segurança') returning id`)[0].id;
  for (const t of Object.values(states)) t.sid = await seedStudent(t);
  const row = {};
  for (const [name, t] of Object.entries(states)) {
    const g = await gateOf(t);
    const rpc = await t.c.rpc("student_portal_teacher_progress", { p_student: t.sid });
    const sel = await t.c.from("students").select("id").eq("teacher_id", t.id);
    const ins = await t.c.from("students").insert({ teacher_id: t.id, full_name: "novo" }).select("id");
    const upd = await t.c.from("students").update({ full_name: "editado" }).eq("id", t.sid).select("id");
    const del = await t.c.from("students").delete().eq("id", t.sid).select("id");
    const file = await t.c.storage.from("resources").upload(`${t.id}/s.txt`, new Blob(["x"]), { upsert: true });
    row[name] = { gate: g, select: sel.error?.code ?? sel.data.length, insert: ins.error?.code ?? "ok", update: upd.error?.code ?? upd.data?.length, delete: del.error?.code ?? del.data?.length, rpc: rpc.error?.code ?? "ok", upload: file.error ? "negado" : "ok" };
  }
  console.table(row);
  const allowed = (r) => r.select > 0 && r.insert === "ok" && r.upload === "ok" && r.rpc !== "42501";
  const denied = (r) => r.select === 0 && r.insert === "42501" && r.update === 0 && r.delete === 0 && r.rpc === "42501" && r.upload === "negado";
  verdict("5.1 matriz de acesso por estado", allowed(row.trial) && allowed(row.pago) && allowed(row.manual) && denied(row.expirado) && denied(row.bloqueado), row);

  // 5.2 professor tenta se dar Pro / mexer na cobrança
  const b = states.bloqueado;
  const tries = {
    plano: await b.c.from("teacher_subscriptions").update({ plan: "pro", access_source: "manual" }).eq("teacher_id", b.id).select("plan"),
    isento: await b.c.from("teacher_subscriptions").update({ subscription_exempt: true }).eq("teacher_id", b.id).select("teacher_id"),
    assinatura: await b.c.from("billing_subscriptions").insert({ teacher_id: b.id, provider: "abacatepay", dev_mode: false, status: "active", method: "CARD" }).select("id"),
    settings: await b.c.from("billing_settings").update({ enforce_read_block: false }).neq("id", "00000000-0000-0000-0000-000000000000").select("*"),
    applyEvent: await b.c.rpc("billing_apply_event", {}),
  };
  const summary = Object.fromEntries(Object.entries(tries).map(([k, r]) => [k, r.error?.code ?? `linhas=${r.data?.length ?? 0}`]));
  const [ts] = await sql`select plan, access_source, subscription_exempt from public.teacher_subscriptions where teacher_id = ${b.id}`;
  verdict("5.2 professor bloqueado tenta alterar plano/cobrança", ts.plan !== "pro" && !ts.subscription_exempt && (await gateOf(b)) === "subscription_required", { tentativas: summary, depois: ts });

  // 5.3 token adulterado (sub trocado mantendo a assinatura) e token de outro professor
  const a = states.trial;
  const [h, p, s] = a.token.split(".");
  const payload = JSON.parse(Buffer.from(p, "base64url").toString());
  const tampered = [h, Buffer.from(JSON.stringify({ ...payload, sub: b.id })).toString("base64url"), s].join(".");
  const r1 = await fetch(`${GATEWAY}/rest/v1/students?select=id`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${tampered}` } });
  const r2 = await backend("/_fn/getBillingOverview", tampered);
  const r3 = await backend("/_fn/startProCheckout", tampered, { method: "CARD" });
  verdict("5.3 JWT adulterado recusado (REST e backend)", r1.status === 401 && !r2.ok && !r3.ok, { rest: r1.status, overview: r2.http, checkout: r3.http });

  // 5.4 sessões simultâneas do mesmo professor + logout de uma
  const c2 = newClient(); await c2.auth.signInWithPassword({ email: a.email, password: PASSWORD });
  const both = await Promise.all([a.c.from("students").select("id"), c2.from("students").select("id")]);
  await c2.auth.signOut({ scope: "local" });
  const afterOut = await a.c.from("students").select("id");
  verdict("5.4 duas sessões do mesmo professor; logout local de uma", both.every((x) => !x.error && x.data.length > 0) && !afterOut.error, { sessao1: both[0].data?.length, sessao2: both[1].data?.length, aposLogout: afterOut.data?.length });

  // 5.5 cliente reutilizado entre usuários no backend: 200 overviews intercalados de 100 professores
  const calls = await Promise.all([...T, ...T].map((t) => backend("/_fn/getBillingOverview", t.token).then((r) => ({ t, r }))));
  let mismatched = 0;
  for (const { t, r } of calls) {
    const own = (await subsOf(t.id))[0];
    const txt = JSON.stringify(r.data ?? {});
    if (!r.ok || (own && /trial|active|ativo/i.test(own.status) && !/trial|active/i.test(txt))) mismatched++;
  }
  verdict("5.5 overview intercalado de 100 professores (sem mistura de sessão)", mismatched === 0, { chamadas: calls.length, divergentes: mismatched });
}

printTable("Etapa 4 — métricas", m.all());
const ok = results.filter((r) => r.ok).length;
console.log(`\nResultado: ${ok}/${results.length} verificações OK`);
fs.mkdirSync("/tmp/bloom-load-results", { recursive: true });
fs.writeFileSync(`/tmp/bloom-load-results/finance-${RUN}.json`, JSON.stringify({ results, metrics: m.all() }, null, 2));
await sql.end();

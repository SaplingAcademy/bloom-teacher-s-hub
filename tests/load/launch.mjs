// ETAPA 2 — Cenário de lançamento: N professores fazem o fluxo completo numa janela curta.
// Uso: node tests/load/launch.mjs [N=100] [janelaMs=3000]
import { Metrics, backend, sim, newClient, rest, teacherEmail, PASSWORD, LEGAL, burst, sql, connectionSampler, printTable, sleep, GATEWAY, ANON_KEY } from "./lib.mjs";
import fs from "node:fs";

const N = Number(process.argv[2] ?? 100);
const WINDOW = Number(process.argv[3] ?? 3000);
const TAG = process.argv[4] ?? "L";
const m = new Metrics();
const teachers = [];

async function flow(i) {
  const t = { i, email: teacherEmail(i, TAG), steps: {} };
  teachers.push(t);
  const c = newClient();
  const start = performance.now();
  // 1. Acessar a Bloom (a página de cadastro lê legal_settings como anon)
  await m.time("1_acessar", async () => rest(await c.from("legal_settings").select("terms_version, privacy_version").limit(1)));
  // 2. Criar conta (metade com o aceite no cadastro, metade aceita depois — como o Google)
  const withLegal = i % 2 === 0;
  const su = await m.time("2_cadastro", async () => rest(await c.auth.signUp({ email: t.email, password: PASSWORD, options: withLegal ? { data: { bloom_legal: LEGAL } } : {} })));
  if (!su.ok) { t.failedAt = "cadastro"; t.error = su.error?.message; return t; }
  t.id = su.data.user.id;
  // 3. Autenticar
  const si = await m.time("3_login", async () => rest(await c.auth.signInWithPassword({ email: t.email, password: PASSWORD })));
  if (!si.ok) { t.failedAt = "login"; t.error = si.error?.message; return t; }
  t.token = si.data.session.access_token;
  // 4. Aceitar os termos (só quem não aceitou no cadastro)
  if (!withLegal) {
    const acc = await m.time("4_aceite", async () => rest(await c.rpc("accept_legal_documents", { p_terms_version: LEGAL.terms_version, p_privacy_version: LEGAL.privacy_version })));
    if (!acc.ok) { t.failedAt = "aceite"; t.error = acc.error?.message; return t; }
  }
  const legal = await m.time("4_status_aceite", async () => rest(await c.rpc("my_legal_status")));
  t.legal = legal.data;
  // 5. Onboarding (mesmas gravações do app: setup inicial pela RPC e perfil concluído)
  const ob = await m.time("5_onboarding", async () => {
    const r1 = rest(await c.rpc("bloom_onboarding_initial_setup", {
      p_packages: [{ name: `Pacote ${i}`, price: 400 + i, lessons: 4, lesson_duration_minutes: 60, frequency: "monthly", contract_duration_months: 6, default_installment_count: 6 }],
      p_monthly_goal: 5000 + i, p_time_off: [],
    }));
    if (!r1.ok) return r1;
    return rest(await c.from("profiles").update({ onboarding_completed: true, full_name: `Prof Load ${i}` }).eq("id", t.id));
  });
  if (!ob.ok) { t.failedAt = "onboarding"; t.error = ob.error?.message; return t; }
  // 6. /assinatura: portão de acesso + visão da assinatura (servidor)
  const gate = await m.time("6_gate_assinatura", async () => rest(await c.rpc("my_access_gate")));
  t.gateBefore = JSON.stringify(gate.data);
  const ov = await m.time("6_overview", () => backend("/_fn/getBillingOverview", t.token));
  t.overview = ov.data?.availability ?? ov.error;
  // 7-9. Iniciar teste grátis → checkout exclusivo
  const ck = await m.time("8_checkout", () => backend("/_fn/startProCheckout", t.token, { method: "CARD" }));
  if (!ck.ok) { t.failedAt = "checkout"; t.error = ck.error; return t; }
  t.checkoutUrl = ck.data.url;
  t.checkoutId = ck.data.url.split("/").pop();
  t.checkoutTimings = ck.timings;
  // 10-11. "Cadastro do cartão" no simulador → webhook subscription.trial_started
  const done = await m.time("11_webhook_trial", async () => {
    const r = await sim("/_sim/complete", { checkoutId: t.checkoutId });
    const st = r.results?.[0]?.status;
    return { ok: st === 200, status: st, data: r };
  });
  t.subscriptionId = done.data?.subscriptionId;
  t.webhook = done.data?.results?.[0];
  // 12. Trial e Pro liberados (o app relê o portão)
  let gateAfter = null;
  for (let k = 0; k < 20; k++) {
    const g = await m.time("12_gate_pos_webhook", async () => rest(await c.rpc("my_access_gate")));
    gateAfter = g.data;
    if (JSON.stringify(gateAfter ?? "").includes("trial")) break;
    await sleep(250);
  }
  t.gateAfter = JSON.stringify(gateAfter);
  t.activationMs = performance.now() - start;
  // 13. Dashboard (leituras da tela Hoje)
  const today = new Date().toISOString().slice(0, 10);
  const dash = await m.time("13_dashboard", async () => {
    const rs = await Promise.all([
      c.from("profiles").select("id, full_name").eq("id", t.id).maybeSingle(),
      c.from("students").select("id, full_name, status").eq("teacher_id", t.id),
      c.from("calendar_events").select("id, date, start_time").eq("teacher_id", t.id).eq("date", today).order("start_time"),
      c.from("business_goals").select("target_value").eq("teacher_id", t.id),
      c.from("packages").select("id, name").eq("teacher_id", t.id),
    ]);
    const bad = rs.find((r) => r.error);
    return bad ? rest(bad) : { ok: true, status: 200, data: rs.map((r) => (Array.isArray(r.data) ? r.data.length : r.data ? 1 : 0)) };
  });
  t.dashboard = dash.ok ? dash.data : dash.error?.message;
  t.dashboardOk = dash.ok && dash.data?.[4] === 1; // vê o próprio pacote do onboarding
  return t;
}

const sampler = connectionSampler();
const t0 = performance.now();
await burst(N, WINDOW, flow);
const wall = performance.now() - t0;
const conn = await sampler.stop();

// ---------------------------------------------------------------- integridade (banco real)
const ids = teachers.filter((t) => t.id).map((t) => t.id);
const subs = await sql`select teacher_id, provider_checkout_id, provider_subscription_id, status, trial_ends_at from public.billing_subscriptions where teacher_id = any(${ids})`;
const plans = await sql`select teacher_id, plan from public.teacher_subscriptions where teacher_id = any(${ids})`;
const gates = await sql`select p.id, (select g.gate from public.billing_access_gate(p.id) g) as gate from public.profiles p where p.id = any(${ids})`;
const byTeacher = new Map();
for (const s of subs) byTeacher.set(s.teacher_id, [...(byTeacher.get(s.teacher_id) ?? []), s]);
const checkoutOwners = new Map();
for (const s of subs) checkoutOwners.set(s.provider_checkout_id, [...(checkoutOwners.get(s.provider_checkout_id) ?? []), s.teacher_id]);
const integrity = {
  contas_criadas: ids.length,
  login_ok: teachers.filter((t) => t.token).length,
  onboarding_ok: teachers.filter((t) => t.token && t.failedAt !== "onboarding" && t.failedAt !== "aceite").length,
  checkout_recebido: teachers.filter((t) => t.checkoutId).length,
  checkout_unico_por_professor: new Set(teachers.filter((t) => t.checkoutId).map((t) => t.checkoutId)).size,
  checkout_de_outro_professor: subs.filter((s) => { const t = teachers.find((x) => x.id === s.teacher_id); return t?.checkoutId && t.checkoutId !== s.provider_checkout_id; }).length,
  checkout_com_mais_de_um_dono: [...checkoutOwners.values()].filter((v) => new Set(v).size > 1).length,
  professores_com_mais_de_uma_assinatura: [...byTeacher.values()].filter((v) => v.length > 1).length,
  assinaturas_trialing: subs.filter((s) => s.status === "trialing").length,
  plano_pro: plans.filter((p) => p.plan === "pro").length,
  portao_trial: gates.filter((g) => g.gate === "trial").length,
  portao_outro: gates.filter((g) => g.gate !== "trial").map((g) => g.gate),
  dashboard_ok: teachers.filter((t) => t.dashboardOk).length,
  webhooks_nao_200: teachers.filter((t) => t.webhook && t.webhook.status !== 200).map((t) => t.webhook),
  falhas: teachers.filter((t) => t.failedAt).map((t) => `${t.failedAt}: ${t.error}`),
  ativacao_ms: (() => { const a = teachers.filter((t) => t.activationMs && t.gateAfter?.includes("trial")).map((t) => t.activationMs).sort((x, y) => x - y); return a.length ? { p50: Math.round(a[Math.floor(a.length / 2)]), p95: Math.round(a[Math.ceil(a.length * 0.95) - 1]), max: Math.round(a.at(-1)) } : null; })(),
};
const simStats = await sim("/_sim/stats");
printTable(`Lançamento: ${N} professores em ${WINDOW} ms (duração total ${Math.round(wall)} ms)`, m.all());
console.log("\nIntegridade:", JSON.stringify(integrity, null, 1));
console.log("Conexões Postgres:", JSON.stringify(conn), "Simulador:", JSON.stringify(simStats));
fs.mkdirSync("/tmp/bloom-load-results", { recursive: true });
fs.writeFileSync(`/tmp/bloom-load-results/launch-${TAG}-${N}.json`, JSON.stringify({ N, WINDOW, wall, metrics: m.all(), integrity, conn, simStats, teachers: teachers.map(({ token, ...t }) => t) }, null, 1));
await sql.end();

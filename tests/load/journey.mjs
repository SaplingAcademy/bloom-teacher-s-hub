// Jornada de novos professores (LOCAL): planos → conta → termos → onboarding → checkout → webhook →
// acesso. N professores numa janela curta, com os casos de borda distribuídos entre eles:
//   - conta por e-mail (aceite no cadastro) ou "Google" (conta já confirmada, aceite na primeira tela);
//     o OAuth real não roda localmente: a conta Google é criada confirmada pela API admin do GoTrue local;
//   - cadastro com clique duplo (dois signUp simultâneos) → 1 conta;
//   - duas abas assinando ao mesmo tempo → 1 checkout;
//   - Auth instável no início (429 e 503 injetados no /auth/v1/user pelo gateway) → a página tenta de novo;
//   - abandono do checkout, página fechada, volta depois → mesmo checkout, depois paga;
//   - desistência: abandona e exclui a conta pelo fluxo oficial, sem assinatura;
//   - webhook atrasado (8 s) → a página de retorno espera e libera;
//   - retorno à plataforma: lê o portão como /assinatura/retorno (a cada 3 s, até 40 vezes).
// Uso: node tests/load/journey.mjs [N=100] [janelaMs=3000] [tag=J]
// Pagamento simulado (abacatepay-sim.mjs); nunca aponta para produção (lib.mjs recusa alvos não locais).
import fs from "node:fs";
import { Metrics, backend, sim, newClient, rest, teacherEmail, PASSWORD, LEGAL, burst, sql, connectionSampler, printTable, sleep, GATEWAY, admin } from "./lib.mjs";

const N = Number(process.argv[2] ?? 100);
const WINDOW = Number(process.argv[3] ?? 3000);
const TAG = process.argv[4] ?? "J";
const m = new Metrics();
const teachers = [];
// mesmo destino que o cartão da landing grava (plan-choice.ts → post-auth-redirect.ts)
const PLAN_NEXT = "/assinatura?metodo=cartao";

// regras da página (checkout-return.ts / ProCheckoutPage): nova tentativa a cada 5 s até 60 s
const AUTO_RETRY = new Set(["CHECKOUT_IN_PROGRESS", "CHECKOUT_AUTH_UNAVAILABLE"]);
async function startCheckoutLikeThePage(token, t) {
  const clicked = performance.now();
  for (;;) {
    const r = await m.time("8_checkout_tentativa", () => backend("/_fn/startProCheckout", token, { method: "CARD" }));
    if (r.ok) return r;
    if (AUTO_RETRY.has(r.error) && performance.now() - clicked + 5_000 <= 60_000) {
      t.autoRetries = (t.autoRetries ?? 0) + 1;
      t.retryReasons = [...new Set([...(t.retryReasons ?? []), r.error])];
      await sleep(5_000);
      continue;
    }
    return r;
  }
}
// overview: react-query com 4 novas tentativas espaçadas (1, 2, 4, 8 s) quando o Auth está instável
async function overviewLikeThePage(token, t) {
  for (let failures = 0; ; failures++) {
    const r = await m.time("6_overview_tentativa", () => backend("/_fn/getBillingOverview", token));
    if (r.ok || r.error !== "CHECKOUT_AUTH_UNAVAILABLE" || failures >= 4) return r;
    t.overviewRetries = (t.overviewRetries ?? 0) + 1;
    await sleep(1_000 * 2 ** failures);
  }
}
// /assinatura/retorno: relê o próprio portão a cada 3 s, até 40 vezes
async function returnPage(c) {
  for (let k = 0; k < 40; k++) {
    const g = await m.time("12_retorno_portao", async () => rest(await c.rpc("my_access_gate")));
    if (JSON.stringify(g.data ?? "").includes("trial")) return { ok: true, polls: k + 1, gate: g.data };
    await sleep(3_000);
  }
  return { ok: false };
}
const login = async (t) => {
  const c = newClient();
  const si = await m.time("3_login", async () => rest(await c.auth.signInWithPassword({ email: t.email, password: PASSWORD })));
  return si.ok ? { c, token: si.data.session.access_token, id: si.data.user.id } : { error: si.error?.message };
};

async function flow(i) {
  const t = { i, email: teacherEmail(i, TAG), steps: {} };
  teachers.push(t);
  t.google = i % 2 === 1;
  t.doubleSignup = i % 10 === 2;
  t.twoTabs = i % 5 === 3;
  t.abandon = i % 10 === 4;
  t.quit = i % 10 === 9;
  t.lateWebhook = i % 10 === 6;
  const start = performance.now();
  // 1-3. "Começar" → planos → escolhe o cartão: o destino permitido é guardado no aparelho (sem servidor)
  t.next = PLAN_NEXT;
  // 4. /auth?mode=signup lê legal_settings como anônimo
  const c0 = newClient();
  await m.time("4_pagina_cadastro", async () => rest(await c0.from("legal_settings").select("terms_version, privacy_version").limit(1)));
  // 4. Criar conta
  if (t.google) {
    const cu = await m.time("4_conta_google_sim", async () => rest(await admin.auth.admin.createUser({ email: t.email, password: PASSWORD, email_confirm: true })));
    if (!cu.ok) { t.failedAt = "cadastro"; t.error = cu.error?.message; return t; }
  } else {
    const signUp = () => c0.auth.signUp({ email: t.email, password: PASSWORD, options: { data: { bloom_legal: LEGAL } } });
    const tries = t.doubleSignup ? 2 : 1;
    const rs = await Promise.all(Array.from({ length: tries }, () => m.time("4_cadastro_email", async () => rest(await signUp()))));
    t.signupResults = rs.map((r) => (r.ok ? "ok" : `${r.status} ${r.error?.message ?? ""}`.trim()));
    if (!rs.some((r) => r.ok)) { t.failedAt = "cadastro"; t.error = t.signupResults.join(" | "); return t; }
  }
  let s = await login(t);
  if (!s.token) { t.failedAt = "login"; t.error = s.error; return t; }
  // 5. Termos: e-mail aceitou no cadastro; "Google" aceita na tela "Antes de continuar"
  if (t.google) {
    const acc = await m.time("5_aceite", async () => rest(await s.c.rpc("accept_legal_documents", { p_terms_version: LEGAL.terms_version, p_privacy_version: LEGAL.privacy_version })));
    if (!acc.ok) { t.failedAt = "aceite"; t.error = acc.error?.message; return t; }
  }
  // 6. Onboarding (mesmas gravações do app)
  const ob = await m.time("6_onboarding", async () => {
    const r1 = rest(await s.c.rpc("bloom_onboarding_initial_setup", {
      p_packages: [{ name: `Pacote ${i}`, price: 400 + i, lessons: 4, lesson_duration_minutes: 60, frequency: "monthly", contract_duration_months: 6, default_installment_count: 6 }],
      p_monthly_goal: 5000 + i, p_time_off: [],
    }));
    if (!r1.ok) return r1;
    // id do login (não chama /auth/v1/user aqui: as falhas injetadas são para o servidor)
    const uid = s.id;
    t.id = uid;
    return rest(await s.c.from("profiles").update({ onboarding_completed: true, full_name: `Prof Jornada ${i}` }).eq("id", uid));
  });
  if (!ob.ok) { t.failedAt = "onboarding"; t.error = ob.error?.message; return t; }
  // 7. Portão: conta nova precisa assinar → /assinatura
  const g0 = await m.time("7_portao", async () => rest(await s.c.rpc("my_access_gate")));
  t.gateBefore = JSON.stringify(g0.data);
  const ov = await overviewLikeThePage(s.token, t);
  if (!ov.ok) { t.failedAt = "overview"; t.error = ov.error; return t; }
  t.overview = ov.data?.checkout;
  // 8. Checkout (clique único; ou duas abas ao mesmo tempo)
  const tabs = await Promise.all(Array.from({ length: t.twoTabs ? 2 : 1 }, () => startCheckoutLikeThePage(s.token, t)));
  m.add("8_checkout_ate_url", performance.now() - start, tabs.every((r) => r.ok), tabs.find((r) => !r.ok)?.error);
  const urls = tabs.filter((r) => r.ok).map((r) => r.data.url);
  if (!urls.length) { t.failedAt = "checkout"; t.error = tabs.map((r) => r.error).join(" | "); return t; }
  t.checkoutUrls = [...new Set(urls)];
  t.checkoutId = urls[0].split("/").pop();
  // Abandono / desistência: fecha a página sem pagar
  if (t.abandon || t.quit) {
    const blocked = await m.time("9_bloqueado_portao", async () => rest(await s.c.rpc("my_access_gate")));
    t.gateAbandoned = JSON.stringify(blocked.data);
    // sem assinatura: leitura de dados premium bloqueada, exportação acessível
    const read = await s.c.from("packages").select("id").eq("teacher_id", t.id);
    t.premiumRowsWhileBlocked = read.data?.length ?? read.error?.code;
    const exp = await m.time("9_exportacao_sem_assinatura", () => backend("/_fn/exportMyDataPage", s.token, { table: "profiles", offset: 0 }));
    t.exportWhileBlocked = exp.ok ? "ok" : exp.error;
    if (t.quit) {
      const del = await m.time("9_exclusao_sem_assinatura", () => backend("/_fn/deleteMyAccount", s.token, { confirmation: "EXCLUIR" }));
      t.deleted = del.ok ? "ok" : del.error;
      return t;
    }
    await sleep(2_000);
    // volta depois (nova sessão): reabre /assinatura e recebe o MESMO checkout
    s = await login(t);
    if (!s.token) { t.failedAt = "login_volta"; t.error = s.error; return t; }
    await overviewLikeThePage(s.token, t);
    const again = await startCheckoutLikeThePage(s.token, t);
    if (!again.ok) { t.failedAt = "checkout_volta"; t.error = again.error; return t; }
    t.checkoutOnReturn = again.data.url.split("/").pop();
  }
  // 10-11. Cartão cadastrado no simulador → webhook subscription.trial_started (na hora ou 8 s depois)
  if (t.lateWebhook) {
    const done = await m.time("10_pagamento", async () => {
      const r = await sim("/_sim/complete", { checkoutId: t.checkoutId, deliver: false });
      return { ok: Boolean(r.subscriptionId), status: r.subscriptionId ? 200 : 500, data: r };
    });
    t.subscriptionId = done.data?.subscriptionId;
    t.latePromise = sim("/_sim/deliver", { subscriptionId: t.subscriptionId, type: "subscription.trial_started", delayMs: 8_000, eventId: done.data?.event?.id });
  } else {
    const done = await m.time("10_pagamento_webhook", async () => {
      const r = await sim("/_sim/complete", { checkoutId: t.checkoutId });
      const st = r.results?.[0]?.status;
      return { ok: st === 200, status: st, data: r };
    });
    t.webhook = done.data?.results?.[0]?.status;
  }
  // 12. Retorno à plataforma (/assinatura/retorno)
  const back = await returnPage(s.c);
  if (t.latePromise) t.webhook = (await t.latePromise).result?.status;
  t.returned = back.ok;
  t.returnPolls = back.polls;
  t.activationMs = performance.now() - start;
  // 13. Já dentro da Bloom: lê o próprio pacote do onboarding
  const dash = await m.time("13_painel", async () => rest(await s.c.from("packages").select("id").eq("teacher_id", t.id)));
  t.dashboardOk = dash.ok && dash.data?.length === 1;
  return t;
}

// Auth instável no início: 10% de 429 e 10% de 503 nas primeiras validações de sessão do servidor
const faulty = Math.max(1, Math.ceil(N * 0.1));
await fetch(`${GATEWAY}/_gw/fault?clear=1`, { method: "POST" });
await fetch(`${GATEWAY}/_gw/fault?path=/auth/v1/user&status=429&count=${faulty}`, { method: "POST" });
await fetch(`${GATEWAY}/_gw/fault?path=/auth/v1/user&status=503&count=${faulty}`, { method: "POST" });

const sampler = connectionSampler();
const t0 = performance.now();
await burst(N, WINDOW, flow);
const wall = performance.now() - t0;
const conn = await sampler.stop();
const injected = await (await fetch(`${GATEWAY}/_gw/fault?clear=1`, { method: "POST" })).json().catch(() => null);
const gw = await (await fetch(`${GATEWAY}/_gw/stats`)).json();

// ---------------------------------------------------------------- integridade (banco real)
// o GoTrue grava o e-mail em minúsculas
const emails = teachers.map((t) => t.email.toLowerCase());
const users = await sql`select email, count(*)::int as n from auth.users where email = any(${emails}) group by email`;
const ids = teachers.filter((t) => t.id).map((t) => t.id);
const subs = await sql`select teacher_id, provider_checkout_id, status from public.billing_subscriptions where teacher_id = any(${ids})`;
const gates = await sql`select p.id, (select g.gate from public.billing_access_gate(p.id) g) as gate from public.profiles p where p.id = any(${ids})`;
const subsBy = new Map();
for (const x of subs) subsBy.set(x.teacher_id, [...(subsBy.get(x.teacher_id) ?? []), x]);
const owners = new Map();
for (const x of subs) owners.set(x.provider_checkout_id, new Set([...(owners.get(x.provider_checkout_id) ?? []), x.teacher_id]));
const payers = teachers.filter((t) => !t.quit);
const quitters = teachers.filter((t) => t.quit);
const integrity = {
  professores: N,
  contas_por_email_max: Math.max(0, ...users.map((u) => u.n)),
  contas_duplicadas: users.filter((u) => u.n > 1).length,
  cadastro_clique_duplo: teachers.filter((t) => t.doubleSignup).map((t) => t.signupResults?.join(" / ")),
  falhas: teachers.filter((t) => t.failedAt).map((t) => `${t.failedAt}: ${t.error}`),
  duas_abas_mesmo_checkout: teachers.filter((t) => t.twoTabs && t.checkoutUrls).map((t) => t.checkoutUrls.length === 1).filter(Boolean).length + "/" + teachers.filter((t) => t.twoTabs).length,
  professores_com_mais_de_uma_assinatura: [...subsBy.values()].filter((v) => v.length > 1).length,
  checkout_com_mais_de_um_dono: [...owners.values()].filter((v) => v.size > 1).length,
  auth_instavel_recuperados: teachers.filter((t) => (t.retryReasons?.includes("CHECKOUT_AUTH_UNAVAILABLE") || t.overviewRetries) && !t.failedAt).length,
  auth_instavel_novas_tentativas: { overview: teachers.reduce((a, t) => a + (t.overviewRetries ?? 0), 0), checkout: teachers.reduce((a, t) => a + ((t.retryReasons?.includes("CHECKOUT_AUTH_UNAVAILABLE") ? 1 : 0)), 0) },
  abandono_mesmo_checkout_na_volta: teachers.filter((t) => t.abandon && t.checkoutOnReturn === t.checkoutId).length + "/" + teachers.filter((t) => t.abandon).length,
  abandonado_bloqueado: teachers.filter((t) => (t.abandon || t.quit) && /subscription_required/.test(t.gateAbandoned ?? "")).length + "/" + teachers.filter((t) => t.abandon || t.quit).length,
  leitura_premium_bloqueada: teachers.filter((t) => (t.abandon || t.quit) && t.premiumRowsWhileBlocked === 0).length,
  exportacao_sem_assinatura_ok: teachers.filter((t) => t.exportWhileBlocked === "ok").length,
  exclusao_sem_assinatura_ok: quitters.filter((t) => t.deleted === "ok").length + "/" + quitters.length,
  excluidos_ainda_em_auth: (await sql`select count(*)::int as n from auth.users where email = any(${quitters.map((t) => t.email.toLowerCase())})`)[0].n,
  webhook_atrasado_liberado: teachers.filter((t) => t.lateWebhook && t.returned).length + "/" + teachers.filter((t) => t.lateWebhook).length,
  retorno_liberou_acesso: payers.filter((t) => t.returned).length + "/" + payers.length,
  portao_trial: gates.filter((g) => g.gate === "trial").length,
  portao_outro: gates.filter((g) => g.gate !== "trial").map((g) => g.gate),
  painel_ok: payers.filter((t) => t.dashboardOk).length,
  webhooks_nao_200: teachers.filter((t) => t.webhook && t.webhook !== 200).map((t) => t.webhook),
  ativacao_ms: (() => { const a = payers.filter((t) => t.returned).map((t) => t.activationMs).sort((x, y) => x - y); return a.length ? { p50: Math.round(a[Math.floor(a.length / 2)]), p95: Math.round(a[Math.ceil(a.length * 0.95) - 1]), max: Math.round(a.at(-1)) } : null; })(),
  falhas_injetadas_no_auth: gw.injected ?? null,
};
const simStats = await sim("/_sim/stats");
printTable(`Jornada: ${N} professores em ${WINDOW} ms (duração total ${Math.round(wall)} ms)`, m.all());
console.log("\nIntegridade:", JSON.stringify(integrity, null, 1));
console.log("Conexões Postgres:", JSON.stringify(conn), "Simulador:", JSON.stringify(simStats), "Falhas restantes:", JSON.stringify(injected));
fs.mkdirSync("/tmp/bloom-load-results", { recursive: true });
fs.writeFileSync(`/tmp/bloom-load-results/journey-${TAG}-${N}.json`, JSON.stringify({ N, WINDOW, wall, metrics: m.all(), integrity, conn, simStats, teachers: teachers.map(({ token, latePromise, ...t }) => t) }, null, 1));
await sql.end();

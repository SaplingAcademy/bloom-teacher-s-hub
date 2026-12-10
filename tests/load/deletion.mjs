// Exclusão de conta de ponta a ponta (LOCAL): fluxo oficial da Bloom (deleteMyAccount real) contra o
// simulador da AbacatePay e o Postgres/GoTrue locais; e exclusão pelo Auth admin (como o painel).
import { backend, sim, newClient, teacherEmail, PASSWORD, LEGAL, sql, sleep, RUN, SERVICE_ROLE_KEY } from "./lib.mjs";

const results = [];
const verdict = (name, ok, detail) => { results.push({ name, ok }); console.log(`${ok ? "OK  " : "FALHA"} ${name} — ${JSON.stringify(detail)}`); };
const ckId = (url) => url.split("/").pop();
let n = 0;
async function teacher() {
  const c = newClient(); const email = teacherEmail(n++, "D");
  const su = await c.auth.signUp({ email, password: PASSWORD, options: { data: { bloom_legal: LEGAL } } });
  if (su.error) throw new Error(su.error.message);
  await c.rpc("bloom_onboarding_initial_setup", { p_packages: [], p_monthly_goal: 1000, p_time_off: [] });
  await c.from("profiles").update({ onboarding_completed: true, full_name: "Professora Teste" }).eq("id", su.data.user.id);
  const { data } = await c.auth.getSession();
  return { c, email, id: su.data.user.id, token: data.session.access_token };
}
const fresh = async (t) => { const c = newClient(); const s = await c.auth.signInWithPassword({ email: t.email, password: PASSWORD }); return s.data.session.access_token; };
const del = async (t) => backend("/_fn/deleteMyAccount", await fresh(t), { confirmation: "EXCLUIR" });
const exists = async (id) => (await sql`select count(*)::int n from auth.users where id = ${id}`)[0].n === 1;
const leftovers = async (id) => (await sql`select (select count(*) from public.profiles where id = ${id})::int profiles, (select count(*) from public.students where teacher_id = ${id})::int students, (select count(*) from public.billing_subscriptions where teacher_id = ${id})::int billing`)[0];
const checkout = async (t) => ckId((await backend("/_fn/startProCheckout", t.token, { method: "CARD" })).data.url);
const stats = () => sim("/_sim/stats");

// 1. sem pagamento
{ const t = await teacher(); await sql`insert into public.students (teacher_id, full_name) values (${t.id}, 'Aluno')`;
  const r = await del(t); const l = await leftovers(t.id);
  verdict("1. sem pagamento", r.ok && !(await exists(t.id)) && l.profiles === 0 && l.students === 0, { r: r.ok ? r.data : r.error, ...l }); }

// 2. checkout abandonado (PENDING para sempre na AbacatePay)
{ const t = await teacher(); const id = await checkout(t); const b = await stats();
  const r = await del(t); const a = await stats(); const l = await leftovers(t.id);
  const payLater = await sim("/_sim/complete", { checkoutId: id });
  verdict("2. checkout abandonado → fechado na AbacatePay e conta excluída", r.ok && !(await exists(t.id)) && (a.checkout_delete ?? 0) - (b.checkout_delete ?? 0) === 1 && payLater.error?.includes("deleted") && l.billing === 1,
    { r: r.ok ? r.data : r.error, checkoutsFechados: (a.checkout_delete ?? 0) - (b.checkout_delete ?? 0), pagarDepois: payLater.error, historicoRetido: l.billing, perfil: l.profiles }); }

// 3. checkout expirado na AbacatePay
{ const t = await teacher(); const id = await checkout(t); await sim("/_sim/set-checkout", { id, status: "EXPIRED" }); const b = await stats();
  const r = await del(t); const a = await stats();
  verdict("3. checkout expirado → resolvido sem fechar nada", r.ok && !(await exists(t.id)) && (a.checkout_delete ?? 0) === (b.checkout_delete ?? 0), { r: r.ok ? r.data : r.error }); }

// 4. pagamento em processamento (assinatura criada, webhook ainda não chegou) → espera; depois do webhook, cancela e exclui
{ const t = await teacher(); const id = await checkout(t); const ev = await sim("/_sim/complete", { checkoutId: id, deliver: false });
  const r1 = await del(t); const still = await exists(t.id);
  const wh = await sim("/_sim/complete", { checkoutId: id, eventId: ev.event.id });
  const b = await stats(); const r2 = await del(t); const a = await stats();
  verdict("4. pagamento em processamento → espera o webhook, depois cancela e exclui", !r1.ok && r1.error === "BILLING_CHECKOUT_PENDING" && still && wh.results[0].status === 200 && r2.ok && a.cancel - b.cancel === 1 && !(await exists(t.id)),
    { primeira: r1.error, contaMantida: still, webhook: wh.results[0].status, segunda: r2.ok ? "excluída" : r2.error, cancelamentos: a.cancel - b.cancel }); }

// 5. assinatura ativa (paga) e 6. trial ativo → cancelados na AbacatePay e confirmados antes de excluir
const lateSubs = [];
for (const [label, paid] of [["5. assinatura ativa", true], ["6. trial ativo", false]]) {
  const t = await teacher(); const id = await checkout(t); const done = await sim("/_sim/complete", { checkoutId: id });
  if (paid) await sim("/_sim/deliver", { subscriptionId: done.subscriptionId, type: "subscription.renewed", status: "ACTIVE" });
  const [row] = await sql`select status from public.billing_subscriptions where teacher_id = ${t.id}`;
  const b = await stats(); const r = await del(t); const a = await stats();
  lateSubs.push({ t, sub: done.subscriptionId });
  verdict(`${label} → cancelada na AbacatePay e conta excluída`, r.ok && a.cancel - b.cancel === 1 && !(await exists(t.id)), { estadoAntes: row.status, r: r.ok ? r.data : r.error, cancelamentos: a.cancel - b.cancel });
}

// 7. cancelamento já confirmado
{ const t = await teacher(); const id = await checkout(t); const done = await sim("/_sim/complete", { checkoutId: id });
  await sim("/_sim/deliver", { subscriptionId: done.subscriptionId, type: "subscription.cancelled", status: "CANCELLED", cancelPolicy: "NOW" });
  const b = await stats(); const r = await del(t); const a = await stats();
  verdict("7. cancelamento confirmado → nada é cancelado de novo", r.ok && a.cancel === b.cancel && !(await exists(t.id)), { r: r.ok ? r.data : r.error }); }

// 8. webhook atrasado depois da exclusão (cancelamento e renovação de assinaturas já canceladas)
for (const { t, sub } of lateSubs) {
  const c = await sim("/_sim/deliver", { subscriptionId: sub, type: "subscription.cancelled", status: "CANCELLED", cancelPolicy: "NOW" });
  const rn = await sim("/_sim/deliver", { subscriptionId: sub, type: "subscription.renewed", status: "CANCELLED" });
  const ts = await sql`select plan from public.teacher_subscriptions where teacher_id = ${t.id}`;
  const [row] = await sql`select status from public.billing_subscriptions where teacher_id = ${t.id}`;
  verdict("8. webhook atrasado após a exclusão → não recria conta nem concede Pro", ts.length === 0 && row.status === "cancelled" && !(await exists(t.id)) && c.result.status < 500 && rn.result.status < 500,
    { cancelado: c.result.status, renovado: rn.result.status, planoRecriado: ts.length, estado: row.status });
}

// 9. falha parcial: AbacatePay recusa fechar o checkout → nada excluído; nova tentativa conclui
{ const t = await teacher(); await checkout(t); await sim("/_sim/faults", { deleteStatus: 500 });
  const r1 = await del(t); const still = await exists(t.id); await sim("/_sim/reset-faults", {});
  await sleep(200); const r2 = await del(t);
  verdict("9. falha ao fechar o checkout → nada excluído; nova tentativa conclui", !r1.ok && still && r2.ok && !(await exists(t.id)), { primeira: r1.error, contaMantida: still, segunda: r2.ok ? "excluída" : r2.error }); }

// 10. exclusão pelo Auth admin (o mesmo endpoint do painel do Supabase)
for (const [label, withBilling] of [["10a. Auth admin, sem histórico de cobrança", false], ["10b. Auth admin, com histórico de cobrança", true]]) {
  const t = await teacher(); if (withBilling) await checkout(t);
  const res = await fetch(`http://127.0.0.1:59999/admin/users/${t.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY}`, apikey: SERVICE_ROLE_KEY } });
  const body = await res.text();
  verdict(label, withBilling ? res.status === 500 && (await exists(t.id)) : res.status === 200 && !(await exists(t.id)), { http: res.status, body: body.slice(0, 80) });
}

console.log(`\nResultado: ${results.filter((r) => r.ok).length}/${results.length}`);
await sql.end();

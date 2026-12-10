// ETAPA 3 — Carga por nível (10/25/50/100 usuários simultâneos), cenários A–N, contra a stack local real.
// Uso: node tests/load/levels.mjs [níveis=10,25,50,100] [iterações=3]
import { Metrics, backend, sim, newClient, rest, teacherEmail, PASSWORD, LEGAL, pool, sql, connectionSampler, printTable, sleep, RUN } from "./lib.mjs";
import fs from "node:fs";

const LEVELS = (process.argv[2] ?? "10,25,50,100").split(",").map(Number);
const ITER = Number(process.argv[3] ?? 3);
const MAXN = Math.max(...LEVELS);

async function signup(tag, i, { onboard = true } = {}) {
  const c = newClient();
  const email = teacherEmail(i, tag);
  const su = await c.auth.signUp({ email, password: PASSWORD, options: { data: { bloom_legal: LEGAL } } });
  if (su.error) throw new Error(`signup ${email}: ${su.error.message}`);
  const id = su.data.user.id;
  if (onboard) {
    await c.rpc("bloom_onboarding_initial_setup", { p_packages: [{ name: `P${i}`, price: 300, lessons: 4, lesson_duration_minutes: 60, frequency: "monthly", contract_duration_months: 6, default_installment_count: 6 }], p_monthly_goal: 4000, p_time_off: [] });
    await c.from("profiles").update({ onboarding_completed: true }).eq("id", id);
  }
  const { data } = await c.auth.getSession();
  return { c, id, email, token: data.session.access_token };
}

async function makePro(t) {
  const ck = await backend("/_fn/startProCheckout", t.token, { method: "CARD" });
  if (!ck.ok) throw new Error(`checkout: ${ck.error}`);
  const r = await sim("/_sim/complete", { checkoutId: ck.data.url.split("/").pop() });
  if (r.results?.[0]?.status !== 200) throw new Error("webhook");
}

console.log(`Preparando ${MAXN} professores Pro (trial confirmado) e ${MAXN} sem assinatura...`);
const pros = await pool([...Array(MAXN).keys()], 20, (i) => signup("P", i));
await pool(pros, 20, makePro);
const blocked = await pool([...Array(MAXN).keys()], 20, (i) => signup("B", i));
// cada Pro já tem 1 aluno, 1 aula e 1 arquivo (base para edição, leitura e exportação)
await pool(pros, 20, async (t, i) => {
  const s = await t.c.from("students").insert({ teacher_id: t.id, full_name: `Aluno base ${RUN}-${i}` }).select("id").single();
  t.studentId = s.data.id;
  const e = await t.c.from("calendar_events").insert({ teacher_id: t.id, student_id: t.studentId, date: new Date().toISOString().slice(0, 10), start_time: "10:00", end_time: "11:00" }).select("id").single();
  t.eventId = e.data.id;
  await t.c.from("invoices").insert({ teacher_id: t.id, student_id: t.studentId, amount_cents: 40000 });
  await t.c.storage.from("resources").upload(`${t.id}/base-${i}.txt`, new Blob([`arquivo privado ${t.id}`]), { contentType: "text/plain" });
});
// professor bloqueado também tem dados (de antes de a assinatura vencer): inseridos pelo service role
for (const [i, b] of blocked.entries()) await sql`insert into public.students (teacher_id, full_name) values (${b.id}, ${"Aluno bloqueado " + i})`;
console.log("Preparação concluída.");

const today = new Date().toISOString().slice(0, 10);
let seq = 0;
const scenarios = {
  "A_cadastro_login": async (_t, i, lvl, m) => {
    const c = newClient();
    const email = teacherEmail(i + 1000 * lvl + 100000 * seq, "A");
    const su = await m.time("A_cadastro", async () => rest(await c.auth.signUp({ email, password: PASSWORD, options: { data: { bloom_legal: LEGAL } } })));
    if (su.ok) await m.time("A_login", async () => rest(await c.auth.signInWithPassword({ email, password: PASSWORD })));
  },
  "B_pagina_assinatura": async (t, _i, _l, m) => {
    await m.time("B_assinatura", async () => {
      const [g, l, o] = await Promise.all([t.c.rpc("my_access_gate"), t.c.rpc("my_legal_status"), backend("/_fn/getBillingOverview", t.token)]);
      return g.error || l.error ? rest(g.error ? g : l) : o;
    });
  },
  "F_dashboard": async (t, _i, _l, m) => {
    await m.time("F_dashboard", async () => {
      const rs = await Promise.all([
        t.c.from("profiles").select("id, full_name").eq("id", t.id).maybeSingle(),
        t.c.from("students").select("id, full_name, status").eq("teacher_id", t.id),
        t.c.from("calendar_events").select("id, date, start_time, student_id").eq("teacher_id", t.id).eq("date", today).order("start_time"),
        t.c.from("invoices").select("id, amount_cents").eq("teacher_id", t.id),
        t.c.from("business_goals").select("target_value").eq("teacher_id", t.id),
        t.c.rpc("my_access_gate"),
      ]);
      const bad = rs.find((r) => r.error);
      return bad ? rest(bad) : { ok: rs[1].data.length >= 1, status: rs[1].data.length >= 1 ? 200 : "sem_dados" };
    });
  },
  "G_criar_aluno": async (t, i, _l, m) => {
    await m.time("G_criar_aluno", async () => rest(await t.c.from("students").insert({ teacher_id: t.id, full_name: `Aluno ${RUN} ${t.id.slice(0, 8)} ${i}-${Math.random().toString(36).slice(2, 7)}` }).select("id").single()));
  },
  "H_editar_aluno": async (t, i, _l, m) => {
    await m.time("H_editar_aluno", async () => {
      const r = await t.c.from("students").update({ notes: `nota ${t.id} ${i}` }).eq("id", t.studentId).select("id, notes");
      return r.error ? rest(r) : { ok: r.data.length === 1 && r.data[0].notes === `nota ${t.id} ${i}`, status: r.data.length === 1 ? 200 : "nao_gravou" };
    });
  },
  "I_aula_e_plano": async (t, i, _l, m) => {
    await m.time("I_aula_e_plano", async () => {
      const e = await t.c.from("calendar_events").insert({ teacher_id: t.id, student_id: t.studentId, date: today, start_time: "15:00", end_time: "16:00" }).select("id").single();
      if (e.error) return rest(e);
      return rest(await t.c.from("lesson_plans").upsert({ teacher_id: t.id, event_id: e.data.id, content: `Plano ${i}` }, { onConflict: "event_id" }));
    });
  },
  "J_financeiro": async (t, _i, _l, m) => {
    await m.time("J_financeiro", async () => {
      const rs = await Promise.all([
        t.c.from("invoices").select("id, amount_cents, student_id").eq("teacher_id", t.id),
        t.c.from("packages").select("id, name, price").eq("teacher_id", t.id),
        t.c.from("business_goals").select("target_value").eq("teacher_id", t.id),
      ]);
      const bad = rs.find((r) => r.error);
      return bad ? rest(bad) : { ok: rs[0].data.every((x) => x.amount_cents > 0), status: 200 };
    });
  },
  "K_arquivos_privados": async (t, i, _l, m) => {
    const path = `${t.id}/k-${i}-${Math.random().toString(36).slice(2, 8)}.txt`;
    await m.time("K_upload", async () => rest(await t.c.storage.from("resources").upload(path, new Blob([`conteúdo de ${t.id}`]), { contentType: "text/plain" })));
    await m.time("K_download_proprio", async () => {
      const r = await t.c.storage.from("resources").download(path);
      if (r.error) return rest(r);
      const text = await r.data.text();
      return { ok: text === `conteúdo de ${t.id}`, status: 200 };
    });
  },
  "L_exportacao": async (t, _i, _l, m) => {
    await m.time("L_exportacao", async () => {
      for (const table of ["students", "calendar_events", "invoices"]) {
        const r = await backend("/_fn/exportMyDataPage", t.token, { table, cursor: null });
        if (!r.ok) return r;
        const rows = JSON.parse(r.data.rows);
        if (rows.some((row) => row.teacher_id && row.teacher_id !== t.id)) return { ok: false, status: "VAZAMENTO" };
      }
      return backend("/_fn/exportMyDataFiles", t.token, { bucket: "resources" });
    });
  },
  "M_bloqueado_direto": async (b, _i, _l, m) => {
    // "sucesso" = recusado corretamente pelo banco
    await m.time("M_select_bloqueado", async () => { const r = await b.c.from("students").select("id"); return { ok: !r.error && r.data.length === 0, status: r.error?.code ?? (r.data.length ? "LEU_DADOS" : 200) }; });
    await m.time("M_insert_bloqueado", async () => { const r = await b.c.from("students").insert({ teacher_id: b.id, full_name: "x" }); return { ok: r.error?.code === "42501", status: r.error?.code ?? "GRAVOU" }; });
    await m.time("M_rpc_bloqueada", async () => { const r = await b.c.rpc("student_portal_teacher_progress", { p_student: b.id }); return { ok: r.error?.code === "42501", status: r.error?.code ?? "EXECUTOU" }; });
    await m.time("M_storage_bloqueado", async () => { const r = await b.c.storage.from("resources").list(b.id); return { ok: !!r.error || (r.data ?? []).length === 0, status: r.error ? "recusado" : (r.data.length ? "LISTOU" : 200) }; });
  },
  "N_recursos_comuns": async (t, i, _l, m) => {
    await m.time("N_comunidade", async () => {
      const w = await t.c.from("community_posts").insert({ teacher_id: t.id, body: `post ${t.id} ${i}` });
      if (w.error) return rest(w);
      return rest(await t.c.from("community_posts").select("id, body").order("id", { ascending: false }).limit(20));
    });
  },
};

// C/D/E: checkout, webhooks e ativação — contas novas a cada nível
async function checkoutLevel(lvl, m) {
  const accounts = await pool([...Array(lvl).keys()], 20, (i) => signup(`C${lvl}x${seq}`, i));
  await pool(accounts, lvl, async (t) => {
    const r = await m.time("C_checkout", () => backend("/_fn/startProCheckout", t.token, { method: "CARD" }));
    t.checkoutId = r.ok ? r.data.url.split("/").pop() : null;
  });
  const ready = accounts.filter((t) => t.checkoutId);
  await pool(ready, lvl, async (t) => {
    const t0 = performance.now();
    const r = await m.time("D_webhook", async () => { const x = await sim("/_sim/complete", { checkoutId: t.checkoutId }); return { ok: x.results?.[0]?.status === 200, status: x.results?.[0]?.status }; });
    if (!r.ok) return;
    let gate;
    for (let k = 0; k < 40; k++) { const g = await t.c.rpc("my_access_gate"); gate = g.data?.[0]?.gate; if (gate === "trial") break; await sleep(100); }
    m.add("E_ativacao_trial", performance.now() - t0, gate === "trial", gate);
    // paywall atualizado: o professor agora lê o próprio pacote do onboarding
    const p = await t.c.from("packages").select("id").eq("teacher_id", t.id);
    m.add("E_paywall_libera_leitura", 0, !p.error && p.data.length === 1, p.error?.code ?? p.data.length);
  });
}

const results = {};
for (const lvl of LEVELS) {
  seq++;
  const m = new Metrics();
  const sampler = connectionSampler();
  const t0 = performance.now();
  for (const [name, fn] of Object.entries(scenarios)) {
    const actors = name.startsWith("M_") ? blocked.slice(0, lvl) : pros.slice(0, lvl);
    await pool(actors, lvl, async (t, i) => { for (let k = 0; k < ITER; k++) await fn(t, i * ITER + k, lvl, m); });
  }
  await checkoutLevel(lvl, m);
  const conn = await sampler.stop();
  results[lvl] = { metrics: m.all(), conn, wallMs: Math.round(performance.now() - t0) };
  printTable(`Nível ${lvl} usuários simultâneos (${ITER} iterações por usuário)`, m.all());
  console.log("Conexões Postgres:", JSON.stringify(conn));
}

// isolamento: cada Pro só vê os próprios alunos e arquivos
const leaks = [];
await pool(pros, 20, async (t) => {
  const s = await t.c.from("students").select("teacher_id");
  if (s.error || s.data.some((x) => x.teacher_id !== t.id)) leaks.push(`students:${t.id}:${s.error?.code ?? "outro_professor"}`);
  const other = pros[(pros.indexOf(t) + 1) % pros.length];
  const f = await t.c.storage.from("resources").list(other.id);
  if (!f.error && (f.data ?? []).length) leaks.push(`storage:${t.id}->${other.id}`);
  const d = await t.c.storage.from("resources").download(`${other.id}/base-${pros.indexOf(other)}.txt`);
  if (!d.error) leaks.push(`download:${t.id}->${other.id}`);
});
const [counts] = await sql`select (select count(*) from public.students where full_name like ${"Aluno " + RUN + "%"})::int as alunos_criados`;
console.log("\nVazamentos entre professores:", leaks.length ? leaks : "nenhum", "| alunos criados no banco:", counts.alunos_criados);
fs.mkdirSync("/tmp/bloom-load-results", { recursive: true });
fs.writeFileSync(`/tmp/bloom-load-results/levels-${RUN}.json`, JSON.stringify({ LEVELS, ITER, results, leaks, counts }, null, 1));
await sql.end();

// ETAPA 6 — uso normal: 100 professores Pro (trial confirmado pelo webhook) usando o app ao mesmo tempo, com
// pausas de leitura entre ações. Mix: 30% painel/agenda, 20% alunos, 20% aulas, 10% financeiro, 10% biblioteca,
// 10% jogos/outros. Mede latência, erros, isolamento, consistência de escrita, conexões e CPU/memória (docker stats).
// Uso: LOAD_RUN_ID=<run com professores P já Pro> node tests/load/usage.mjs [N=100] [duraçãoSeg=180]
import { Metrics, newClient, teacherEmail, PASSWORD, pool, sql, connectionSampler, printTable, sleep, RUN, rest } from "./lib.mjs";
import { execSync } from "node:child_process";
import fs from "node:fs";

const N = Number(process.argv[2] ?? 100);
const DURATION = Number(process.argv[3] ?? 180) * 1000;
const today = new Date().toISOString().slice(0, 10);
const m = new Metrics();

const T = await pool([...Array(N).keys()], 20, async (i) => {
  const c = newClient();
  const s = await c.auth.signInWithPassword({ email: teacherEmail(i, "P"), password: PASSWORD });
  if (s.error) throw new Error(`login P${i}: ${s.error.message}`);
  const id = s.data.user.id;
  const st = await c.from("students").select("id").eq("teacher_id", id).limit(1).single();
  return { c, id, studentId: st.data.id, writes: 0, lastName: null };
});

const ops = [
  [30, "painel_agenda", async (t) => {
    const rs = await Promise.all([
      t.c.rpc("my_access_gate"),
      t.c.from("profiles").select("id, full_name").eq("id", t.id).maybeSingle(),
      t.c.from("calendar_events").select("id, date, start_time, student_id, status").eq("teacher_id", t.id).gte("date", today).order("date").limit(50),
      t.c.from("students").select("id, full_name").eq("teacher_id", t.id),
      t.c.from("lesson_plans").select("event_id, completed").eq("teacher_id", t.id).limit(50),
    ]);
    const bad = rs.find((r) => r.error);
    return bad ? rest(bad) : { ok: true };
  }],
  [20, "alunos", async (t) => {
    const name = `Aluno ${t.id.slice(0, 6)} v${++t.writes}`;
    const u = await t.c.from("students").update({ full_name: name }).eq("id", t.studentId).select("id");
    if (u.error || u.data.length !== 1) return { ok: false, status: u.error?.code ?? "0_linhas" };
    t.lastName = name;
    return rest(await t.c.from("students").select("id, full_name").eq("teacher_id", t.id));
  }],
  [20, "aulas", async (t) => {
    const e = await t.c.from("calendar_events").insert({ teacher_id: t.id, student_id: t.studentId, date: today, start_time: "18:00", end_time: "19:00" }).select("id").single();
    if (e.error) return rest(e);
    return rest(await t.c.from("lesson_plans").upsert({ teacher_id: t.id, event_id: e.data.id, content: "uso normal" }, { onConflict: "event_id" }));
  }],
  [10, "financeiro", async (t) => {
    const rs = await Promise.all([
      t.c.from("invoices").select("id, amount_cents, student_id").eq("teacher_id", t.id),
      t.c.from("packages").select("id, name, price").eq("teacher_id", t.id),
      t.c.from("business_goals").select("target_value").eq("teacher_id", t.id),
    ]);
    const bad = rs.find((r) => r.error);
    return bad ? rest(bad) : { ok: true };
  }],
  [10, "biblioteca", async (t) => {
    const l = await t.c.storage.from("resources").list(t.id);
    if (l.error) return { ok: false, status: "storage_list" };
    const d = await t.c.storage.from("resources").download(`${t.id}/base-${l.data.find((f) => f.name.startsWith("base-"))?.name?.slice(5) ?? "x"}`);
    return { ok: !d.error, status: d.error ? "storage_download" : 200 };
  }],
  [10, "jogos_outros", async (t) => {
    const rs = await Promise.all([
      t.c.from("interactive_games").select("id, title, status").eq("teacher_id", t.id),
      t.c.from("student_games").select("id").eq("teacher_id", t.id),
      t.c.from("community_posts").select("id").order("id", { ascending: false }).limit(10),
    ]);
    const bad = rs.find((r) => r.error);
    return bad ? rest(bad) : { ok: true };
  }],
];
const pick = () => { let r = Math.random() * 100; for (const o of ops) { if ((r -= o[0]) < 0) return o; } return ops[0]; };

// CPU/memória: docker stats dos serviços + processos Node (backend/gateway) a cada 5 s
const res = [];
let sampling = true;
const sampler = (async () => {
  while (sampling) {
    try {
      const out = execSync("docker stats --no-stream --format '{{.Name}};{{.CPUPerc}};{{.MemUsage}}'", { encoding: "utf8" });
      const node = execSync("ps -C node -o rss=,pcpu=,args= | grep -E 'backend|gateway|abacatepay-sim' || true", { encoding: "utf8" });
      res.push({ t: Date.now(), docker: out.trim().split("\n"), node: node.trim().split("\n").map((l) => l.trim().replace(/\s+/g, " ").slice(0, 120)) });
    } catch { /* ignora */ }
    await sleep(5000);
  }
})();

const conn = connectionSampler(500);
const end = Date.now() + DURATION;
await Promise.all(T.map(async (t) => {
  await sleep(Math.random() * 3000);
  while (Date.now() < end) {
    const [, name, fn] = pick();
    await m.time(name, () => fn(t));
    await sleep(500 + Math.random() * 1500); // pausa de leitura do professor
  }
}));
const c = await conn.stop();
sampling = false; await sampler;

// consistência: o nome final de cada aluno é o último escrito; isolamento: cada professor só vê os próprios alunos
let inconsistent = 0, leaks = 0;
for (const t of T) {
  if (t.lastName) {
    const [r] = await sql`select full_name from public.students where id = ${t.studentId}`;
    if (r.full_name !== t.lastName) inconsistent++;
  }
  const s = await t.c.from("students").select("teacher_id");
  if (s.data.some((x) => x.teacher_id !== t.id)) leaks++;
}
const total = m.all().reduce((a, s) => a + s.n, 0);
printTable(`Etapa 6 — uso normal, ${N} professores Pro, ${DURATION / 1000} s`, m.all());
console.log(`Ações totais: ${total} (${(total / (DURATION / 1000)).toFixed(1)}/s) | consistência de escrita: ${inconsistent} divergentes | vazamentos: ${leaks}`);
console.log("Conexões Postgres:", JSON.stringify(c));
const peak = {};
for (const s of res) for (const line of s.docker) {
  const [name, cpu, mem] = line.split(";");
  const used = mem.split("/")[0]; const v = parseFloat(cpu); const mb = parseFloat(used) * (/GiB/.test(used) ? 1024 : /KiB/.test(used) ? 1 / 1024 : 1);
  peak[name] = { cpuMax: Math.max(peak[name]?.cpuMax ?? 0, v), memMaxMiB: Math.max(peak[name]?.memMaxMiB ?? 0, Math.round(mb)) };
}
console.log("Pico CPU/memória por contêiner:", JSON.stringify(peak));
console.log("Processos Node (última amostra):", JSON.stringify(res.at(-1)?.node));
fs.writeFileSync(`/tmp/bloom-load-results/usage-${RUN}.json`, JSON.stringify({ metrics: m.all(), inconsistent, leaks, conn: c, peak, samples: res }, null, 2));
await sql.end();

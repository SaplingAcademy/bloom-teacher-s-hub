/* eslint-disable */
/**
 * End-to-end play of the 12 interactive games through the REAL public page (/jogar/$token),
 * in a desktop browser (mouse) and an emulated phone (touch taps). Supabase calls are answered by
 * the REAL SQL functions (interactive_game_public/start/check) of a disposable PostgreSQL, executed
 * as `anon` — so projection, server checking, plays, answer locks and limits are the production code.
 * Started by tests/sql/interactive_games_e2e.run.sh (never points to a real project).
 */
const { chromium, devices } = require("playwright");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = process.env.E2E_APP;
const SUPA = process.env.E2E_SUPABASE;
const SHOTS = process.env.E2E_SHOTS;
const games = JSON.parse(fs.readFileSync(process.env.E2E_GAMES, "utf8"));
const byKind = Object.fromEntries(games.map((g) => [g.kind, g]));
const PSQL = JSON.parse(process.env.E2E_PSQL); // argv prefix for psql (as the postgres user)

// ---------- RPC bridge: PostgREST-like calls → real SQL functions as anon ----------
const RPC = {
  interactive_game_public: "public.interactive_game_public(:'p_token')",
  interactive_game_start: "public.interactive_game_start(:'p_token')",
  interactive_game_check:
    "public.interactive_game_check(:'p_token', nullif(:'p_session', '')::uuid, :'p_answer'::jsonb)",
};
const rpcLog = [];
function callSql(fn, args, ip) {
  const vars = {
    p_token: String(args.p_token ?? ""),
    p_session: String(args.p_session ?? ""),
    p_answer: JSON.stringify(args.p_answer ?? null),
    hdr: JSON.stringify({ "cf-connecting-ip": ip }),
  };
  const script = [
    "\\set QUIET on",
    "\\o /dev/null",
    "set role anon;",
    "select set_config('request.headers', :'hdr', false);",
    "\\o",
    `select coalesce((${RPC[fn]})::text, 'null');`,
  ].join("\n");
  const argv = [...PSQL, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"];
  for (const [k, v] of Object.entries(vars)) argv.push("-v", `${k}=${v}`);
  const out = execFileSync(argv[0], argv.slice(1), { input: script, encoding: "utf8" }).trim();
  rpcLog.push({ fn, args, out });
  return out;
}
async function bridge(context, ip) {
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  };
  await context.route(`${SUPA}/**`, async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const m = new URL(req.url()).pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
    if (!m || !RPC[m[1]])
      return route.fulfill({
        status: 404,
        headers: cors,
        contentType: "application/json",
        body: "{}",
      });
    const body = callSql(m[1], JSON.parse(req.postData() || "{}"), ip);
    return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body });
  });
}

// ---------- helpers ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exact = (t) => new RegExp(`^\\s*${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`);
class Step extends Error {}
function check(cond, message) {
  if (!cond) throw new Step(message);
}
function makeUi(page, touch) {
  const act = async (loc) => {
    await loc.waitFor({ state: "visible", timeout: 8000 });
    if (touch) await loc.tap();
    else await loc.click();
  };
  const button = (name) => page.getByRole("button", { name: exact(name) }).first();
  const see = async (text, timeout = 8000) => {
    await page.getByText(text, { exact: false }).first().waitFor({ state: "visible", timeout });
  };
  const score = async (c, t) => {
    const el = page.locator("[data-testid=game-score]");
    await el.waitFor({ timeout: 8000 });
    const text = (await el.innerText()).trim();
    check(text.startsWith(`${c} de ${t}`), `placar esperado "${c} de ${t}", veio "${text}"`);
  };
  const press = (name) => act(button(name));
  const restart = async () => {
    await press("Jogar de novo");
    await sleep(150);
  };
  return { act, button, see, score, press, restart };
}
async function open(page, kind) {
  await page.goto(`${APP}/jogar/${byKind[kind].token}`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: byKind[kind].title }).waitFor({ timeout: 15000 });
  await sleep(300); // hydration + client-only players
}
async function noHorizontalScroll(page) {
  const { sw, iw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
  }));
  check(sw <= iw + 1, `rolagem horizontal no celular (${sw}px > ${iw}px)`);
}

// ---------- the 12 games ----------
const PLAYS = {
  async quiz(page, ui) {
    const qs = byKind.quiz.content.questions;
    const answerAll = async (wrongFirst) => {
      for (let n = 0; n < qs.length; n++) {
        const prompt = (await page.locator("h3").first().innerText()).trim();
        const q = qs.find((x) => x.prompt === prompt);
        check(q, `pergunta desconhecida "${prompt}"`);
        const right = q.options[q.correct];
        if (wrongFirst && n === 0) {
          await ui.act(ui.button(q.options.find((o) => o !== right)));
          await ui.see("Não foi dessa vez");
          await ui.see(`Resposta: ${right}`); // revealed only after answering
        } else {
          await ui.act(ui.button(right));
          await ui.see("Correto!");
        }
        await ui.press("Próxima");
      }
    };
    await answerAll(true);
    await ui.score(1, 2);
    await ui.restart();
    await answerAll(false); // a new play: previous answers are not locked here
    await ui.score(2, 2);
  },

  async true_false(page, ui) {
    const st = byKind.true_false.content.statements;
    const playAll = async (wrongFirst) => {
      for (let n = 0; n < st.length; n++) {
        let s = null;
        for (const x of st) if (await page.getByText(x.text, { exact: true }).isVisible()) s = x;
        check(s, "afirmação não encontrada");
        const right = s.value ? "Verdadeiro" : "Falso";
        const wrong = s.value ? "Falso" : "Verdadeiro";
        await ui.act(ui.button(wrongFirst && n === 0 ? wrong : right));
        await ui.see(wrongFirst && n === 0 ? "Não foi dessa vez" : "Correto!");
        await ui.press("Próxima");
      }
    };
    await playAll(true);
    await ui.score(1, 2);
    await ui.restart();
    await playAll(false);
    await ui.score(2, 2);
  },

  async matching(page, ui) {
    const pairs = byKind.matching.content.pairs;
    const playAll = async (oneWrong) => {
      if (oneWrong) {
        await ui.act(ui.button(pairs[0].term));
        await ui.act(ui.button(pairs[1].match));
        await ui.see("Tentativas: 1");
        await sleep(800);
        check(await ui.button(pairs[0].term).isEnabled(), "par errado foi aceito");
      }
      for (const p of pairs) {
        await ui.act(ui.button(p.term));
        await ui.act(ui.button(p.match));
        await sleep(150);
      }
    };
    await playAll(true);
    await ui.score(2, 3);
    await ui.see("Tentativas: 4");
    await ui.restart();
    await ui.see("Tentativas: 0");
    await playAll(false);
    await ui.score(3, 3);
  },

  async memory(page, ui) {
    const pairs = byKind.memory.content.pairs;
    const partner = new Map();
    for (const p of pairs) {
      partner.set(p.term, p.match);
      partner.set(p.match, p.term);
    }
    const cards = page.locator(".max-w-3xl.grid > button");
    const n = await cards.count();
    check(n === pairs.length * 2, `esperava ${pairs.length * 2} cartas, há ${n}`);
    const finished = () => page.getByText("Atividade concluída!").isVisible();
    const attr = async (i, name) =>
      (await finished())
        ? "__finished__"
        : cards
            .nth(i)
            .getAttribute(name, { timeout: 1000 })
            .catch(() => "__finished__");
    const label = async (i) => {
      for (let t = 0; t < 40; t++) {
        const l = await attr(i, "aria-label");
        if (l && !/^#\d+$/.test(l)) return l;
        await sleep(50);
      }
      throw new Step(`carta ${i} não virou`);
    };
    const waitFor = async (cond, what) => {
      for (let t = 0; t < 80; t++) {
        if (await cond()) return;
        await sleep(50);
      }
      throw new Step(what);
    };
    const faceDown = async (i) => /^#\d+$/.test((await attr(i, "aria-label")) || "");
    const matched = async (i) =>
      /border-emerald-400|__finished__/.test((await attr(i, "class")) || "");
    const known = new Map();
    const done = new Set();
    let wrongTries = 0;
    while (done.size < n) {
      const a = [...Array(n).keys()].find((k) => !done.has(k));
      await ui.act(cards.nth(a));
      const ta = await label(a);
      known.set(a, ta);
      let b = [...known].find(([k, t]) => k !== a && !done.has(k) && t === partner.get(ta))?.[0];
      if (b === undefined)
        b = [...Array(n).keys()].find((k) => k !== a && !known.has(k) && !done.has(k));
      check(b !== undefined, "nenhuma carta para virar");
      await ui.act(cards.nth(b));
      const tb = await label(b);
      known.set(b, tb);
      if (tb === "__finished__" || partner.get(ta) === tb) {
        await waitFor(
          async () => (await matched(a)) && (await matched(b)),
          "par certo não ficou marcado",
        );
        done.add(a).add(b);
      } else {
        wrongTries++;
        await waitFor(
          async () => (await faceDown(a)) && (await faceDown(b)),
          "par errado não desvirou",
        );
      }
    }
    await ui.see("Atividade concluída!");
    await ui.see(`Tentativas: ${pairs.length + wrongTries}`);
    await ui.restart();
    check(
      (await cards.count()) === n &&
        /^#\d+$/.test((await cards.nth(0).getAttribute("aria-label")) || ""),
      "reinício não desvirou as cartas",
    );
  },

  async flashcards(page, ui) {
    const cards = byKind.flashcards.content.cards;
    for (let n = 0; n < cards.length; n++) {
      const front = cards.find((c) => c.front);
      await ui.act(page.getByRole("button", { name: "Virar cartão" }));
      let shownBack = false;
      for (const c of cards)
        if (await page.getByText(c.back, { exact: true }).isVisible()) shownBack = true;
      check(shownBack, "verso não apareceu ao virar");
      await ui.press("Aprendi");
      check(front, "");
    }
    await ui.see("Atividade concluída!");
    await ui.see("Você marcou todos os cartões como aprendidos!");
    await ui.restart();
    await page.getByRole("button", { name: "Virar cartão" }).waitFor();
  },

  async wheel(page, ui) {
    const items = byKind.wheel.content.items.map((i) => i.text);
    const drawn = [];
    for (let k = 0; k <= items.length; k++) {
      await ui.press("Girar");
      if (k === items.length) break;
      const winner = page.locator("[aria-live=polite] p.font-outfit");
      await winner.waitFor({ timeout: 8000 });
      drawn.push((await winner.innerText()).trim());
    }
    await ui.see("Todos os itens já foram sorteados.");
    check(
      new Set(drawn).size === items.length && drawn.every((d) => items.includes(d)),
      `sorteio deveria tirar cada item uma vez: ${JSON.stringify(drawn)}`,
    );
    await ui.press("Recolocar todos");
    await page.locator("svg[role=img], svg").first().waitFor();
    await ui.press("Girar");
    await page.locator("[aria-live=polite] p.font-outfit").waitFor({ timeout: 8000 });
  },

  async anagram(page, ui) {
    const words = byKind.anagram.content.words;
    const bank = (letter) =>
      page
        .locator("div:not([aria-label]) > button:enabled")
        .filter({ hasText: exact(letter) })
        .first();
    const playAll = async (wrongFirst) => {
      for (let n = 0; n < words.length; n++) {
        let w = null;
        for (const x of words) if (await page.getByText(x.hint, { exact: true }).isVisible()) w = x;
        check(w, "dica não encontrada");
        const letters = Array.from(w.word.toUpperCase());
        const order = wrongFirst && n === 0 ? letters.slice().reverse() : letters;
        for (const l of order) await ui.act(bank(l));
        await ui.press("Verificar");
        if (wrongFirst && n === 0) {
          await ui.see("Não foi dessa vez");
          await ui.see(`Resposta: ${w.word.toUpperCase()}`);
        } else await ui.see("Correto!");
        await ui.press("Próxima");
      }
    };
    await playAll(true);
    await ui.score(1, 2);
    await ui.restart();
    await playAll(false);
    await ui.score(2, 2);
  },

  async word_order(page, ui) {
    const sentences = byKind.word_order.content.sentences;
    const bank = (tok) =>
      page
        .locator("div:not([aria-label]) > button:enabled")
        .filter({ hasText: exact(tok) })
        .first();
    const playAll = async (wrongFirst) => {
      for (let n = 0; n < sentences.length; n++) {
        let s = null;
        for (const x of sentences) {
          const last = x.text.split(" ").pop();
          if (
            await bank(last)
              .isVisible()
              .catch(() => false)
          )
            s = x;
        }
        check(s, "frase não encontrada");
        const toks = s.text.split(" ");
        const order = wrongFirst && n === 0 ? [toks[1], toks[0], ...toks.slice(2)] : toks;
        for (const t of order) await ui.act(bank(t));
        await ui.press("Verificar");
        await ui.see(wrongFirst && n === 0 ? "Não foi dessa vez" : "Correto!");
        await ui.press("Próxima");
      }
    };
    await playAll(true);
    await ui.score(1, 2);
    await ui.restart();
    await playAll(false);
    await ui.score(2, 2);
  },

  async cloze(page, ui) {
    // c1: "'m" (accepted alternative) → 1/1; c2: "are" (wrong) + "Brazil" (alternative) → 1/2
    const fill = async (values) => {
      for (let i = 0; i < values.length; i++) {
        const input = page.getByLabel(`${i + 1} de ${values.length}`);
        await ui.act(input);
        await input.fill(values[i]);
      }
    };
    const playAll = async (perfect) => {
      for (let n = 0; n < 2; n++) {
        const isC1 = await page.getByText("a teacher.", { exact: false }).isVisible();
        if (isC1) await fill(["'m"]);
        else await fill([perfect ? "is" : "are", "Brazil"]);
        await ui.press("Verificar");
        if (!isC1 && !perfect) await ui.see("is"); // expected answer shown under the wrong blank
        await ui.press("Próxima");
      }
    };
    await playAll(false);
    await ui.score(2, 3);
    await ui.restart();
    await playAll(true);
    await ui.score(3, 3);
  },

  async groups(page, ui) {
    const { groups, items } = byKind.groups.content;
    const name = (id) => groups.find((g) => g.id === id).name;
    const playAll = async (oneWrong) => {
      for (const [k, it] of items.entries()) {
        await ui.act(ui.button(it.text));
        const target = oneWrong && k === 0 ? groups.find((g) => g.id !== it.group).id : it.group;
        await ui.act(ui.button(name(target)));
        await sleep(200);
      }
    };
    await playAll(true);
    await ui.score(3, 4); // the wrong item goes to its right group, counted as a miss
    await ui.restart();
    await playAll(false);
    await ui.score(4, 4);
  },

  async crossword(page, ui, touch) {
    const { entries, layout } = byKind.crossword.content;
    const cell = (r, c) => page.getByLabel(`${r + 1}, ${c + 1}`, { exact: true });
    const cellsOf = (p) => {
      const len = Array.from(entries.find((e) => e.id === p.id).answer).length;
      return Array.from({ length: len }, (_, i) =>
        p.dir === "across" ? [p.row, p.col + i] : [p.row + i, p.col],
      );
    };
    const write = async (p, text) => {
      const cs = cellsOf(p);
      for (let i = 0; i < cs.length; i++) {
        const input = cell(...cs[i]);
        if (touch) await input.tap();
        else await input.click();
        await input.fill(text[i] ?? "");
      }
    };
    check(layout.placements.length === entries.length, "nem todas as palavras estão na grade");
    check((await page.getByText("Penugem").count()) > 0, "pista da palavra isolada ausente");
    const [first, ...rest] = layout.placements;
    // round 1: one wrong word → Verificar shows the count, never the solutions
    await write(first, entries.find((e) => e.id === first.id).answer.toUpperCase());
    for (const p of rest) await write(p, "ZZZZZZZ");
    await ui.press("Verificar");
    await ui.see(`/ ${entries.length}`);
    for (const p of rest) {
      const [r, c] = cellsOf(p).find(
        ([rr, cc]) => !cellsOf(first).some(([fr, fc]) => fr === rr && fc === cc),
      );
      check((await cell(r, c).inputValue()) === "Z", "Verificar preencheu/revelou letras");
    }
    // correct everything → completion
    for (const p of rest) await write(p, entries.find((e) => e.id === p.id).answer.toUpperCase());
    await ui.press("Verificar");
    await ui.score(entries.length, entries.length);
    await ui.restart();
    check((await cell(first.row, first.col).inputValue()) === "", "reinício não limpou a grade");
    // round 2: give up → answers revealed, play ends
    await ui.press("Verificar");
    await ui.press("Mostrar respostas");
    await ui.see("Respostas reveladas");
    await ui.score(0, entries.length);
    const solved = entries.find((e) => e.id === first.id).answer.toUpperCase()[0];
    check(
      (await cell(first.row, first.col).inputValue()) === solved,
      "respostas não apareceram na grade",
    );
  },

  async wordsearch(page, ui, touch) {
    const { words, layout } = byKind.wordsearch.content;
    const cellBtn = (r, c) => page.locator(`[data-r="${r}"][data-c="${c}"]`);
    const ends = (p) => {
      const len = Array.from(words.find((w) => w.id === p.id).text).length;
      return [
        [p.row, p.col],
        [p.row + p.dr * (len - 1), p.col + p.dc * (len - 1)],
      ];
    };
    const tapLine = async (a, b) => {
      await ui.act(cellBtn(...a));
      await ui.act(cellBtn(...b));
      await sleep(150);
    };
    const dragLine = async (a, b) => {
      const s = await cellBtn(...a).boundingBox();
      const e = await cellBtn(...b).boundingBox();
      await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
      await page.mouse.down();
      await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2, { steps: 8 });
      await page.mouse.up();
      await sleep(150);
    };
    const playAll = async (withMiss) => {
      if (withMiss) {
        await tapLine([0, 0], [layout.size - 1, 1]); // not a straight line → ignored
        await ui.see("Encontradas: 0 de 3");
      }
      for (const [k, p] of layout.placements.entries()) {
        const [a, b] = ends(p);
        if (!touch && k === 0) await dragLine(a, b);
        else await tapLine(a, b);
        if (k < layout.placements.length - 1) await ui.see(`Encontradas: ${k + 1} de 3`);
      }
    };
    await playAll(true);
    await ui.score(3, 3);
    await ui.restart();
    await ui.see("Encontradas: 0 de 3");
    await playAll(false);
    await ui.score(3, 3);
  },
};

// ---------- run ----------
(async () => {
  const browser = await chromium.launch();
  const profiles = [
    {
      name: "desktop",
      touch: false,
      options: { viewport: { width: 1366, height: 900 }, locale: "pt-BR", reducedMotion: "reduce" },
    },
    {
      name: "celular",
      touch: true,
      options: { ...devices["iPhone 13"], locale: "pt-BR", reducedMotion: "reduce" },
    },
  ];
  const results = [];
  for (const profile of profiles) {
    const context = await browser.newContext(profile.options);
    await bridge(context, profile.name === "desktop" ? "203.0.113.10" : "203.0.113.20");
    const only = (process.env.E2E_ONLY || "").split(",").filter(Boolean);
    for (const kind of Object.keys(PLAYS).filter((k) => !only.length || only.includes(k))) {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const t0 = Date.now();
      let status = "ok";
      let detail = "";
      try {
        await open(page, kind);
        const ui = makeUi(page, profile.touch);
        await PLAYS[kind](page, ui, profile.touch);
        if (profile.touch) await noHorizontalScroll(page);
        check(!errors.length, `erro de página: ${errors[0]}`);
      } catch (e) {
        status = "FAIL";
        detail = (e && e.message ? e.message : String(e)).split("\n")[0];
        if (process.env.E2E_DEBUG) console.log(e && e.stack);
      }
      if (SHOTS)
        await page
          .screenshot({ path: path.join(SHOTS, `${profile.name}-${kind}.png`), fullPage: true })
          .catch(() => {});
      results.push({ profile: profile.name, kind, status, detail, ms: Date.now() - t0 });
      console.log(
        `${status === "ok" ? "OK  " : "FAIL"}  ${profile.name.padEnd(8)} ${kind.padEnd(11)} ${detail}`,
      );
      await page.close();
    }
    await context.close();
  }
  await browser.close();
  // the public page never received an answer key before answering
  const publicPayloads = rpcLog
    .filter((r) => r.fn === "interactive_game_public")
    .map((r) => r.out)
    .join("\n");
  const leaks = ['"correct":', '"value":', '"answer":', "TEACHER", '"group":'].filter((k) =>
    publicPayloads.includes(k),
  );
  console.log(
    leaks.length
      ? `FAIL  gabarito no link público: ${leaks.join(", ")}`
      : "OK    nenhum gabarito nas respostas públicas recebidas pelo navegador",
  );
  const starts = rpcLog.filter((r) => r.fn === "interactive_game_start").length;
  const checks = rpcLog.filter((r) => r.fn === "interactive_game_check").length;
  console.log(`INFO  ${starts} partidas abertas, ${checks} correções no servidor`);
  fs.writeFileSync(path.join(SHOTS || ".", "results.json"), JSON.stringify(results, null, 2));
  process.exit(results.some((r) => r.status !== "ok") || leaks.length ? 1 : 0);
})();

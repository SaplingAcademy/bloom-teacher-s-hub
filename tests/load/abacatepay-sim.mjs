// SIMULADOR LOCAL da AbacatePay (API v2 + entrega de webhooks). Não é a AbacatePay: não cobra nada,
// não valida cartão. Reproduz os formatos que o código da Bloom lê e permite injetar falhas.
import http from "node:http";
import crypto from "node:crypto";

const PORT = Number(process.env.SIM_PORT ?? 54400);
const BACKEND = process.env.BACKEND_URL ?? "http://127.0.0.1:3100";
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET;
// chave pública HMAC publicada pela AbacatePay (mesma de src/lib/billing/abacatepay-webhook.ts)
const SIGNING_KEY = process.env.ABACATEPAY_SIGNING_KEY;
const DEV_MODE = process.env.SIM_DEV_MODE === "true";
const PRICE = { PIX: 7880, CARD: 8900 };

let faults = { createLatencyMs: 0, createStatus: null, createErrorRate: 0, getLatencyMs: 0, getStatus: null, getErrorRate: 0, cancelStatus: null };
const checkouts = new Map(); // id -> checkout
const subs = new Map(); // id -> subscription
const counters = { create: 0, create_ok: 0, create_fail: 0, get: 0, get_fail: 0, cancel: 0, webhooks: 0, webhook_status: {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rid = (p) => `${p}_${crypto.randomBytes(9).toString("hex")}`;
const send = (res, status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
const readJson = async (req) => { const c = []; for await (const x of req) c.push(x); try { return JSON.parse(Buffer.concat(c).toString() || "{}"); } catch { return {}; } };
const maybeFail = (status, rate) => (status && Math.random() < (rate || 1) ? status : null);

async function deliver(event, opts = {}) {
  const raw = JSON.stringify(event);
  const sig = crypto.createHmac("sha256", SIGNING_KEY).update(Buffer.from(raw, "utf8")).digest("base64");
  const headers = { "Content-Type": "application/json", "X-Webhook-Signature": opts.badSignature ? "x" + sig : sig };
  if (!opts.noSecret) headers["X-Webhook-Secret"] = WEBHOOK_SECRET;
  const t0 = performance.now();
  try {
    const r = await fetch(`${BACKEND}/api/webhooks/abacatepay`, { method: "POST", headers, body: raw, signal: AbortSignal.timeout(opts.timeoutMs ?? 30000) });
    const text = await r.text();
    counters.webhooks++; counters.webhook_status[r.status] = (counters.webhook_status[r.status] ?? 0) + 1;
    return { status: r.status, ms: performance.now() - t0, body: text.slice(0, 300) };
  } catch (e) {
    counters.webhook_status.network = (counters.webhook_status.network ?? 0) + 1;
    return { status: 0, ms: performance.now() - t0, body: String(e.message) };
  }
}

function subscriptionEvent(type, sub, { eventId, at, cancelPolicy } = {}) {
  const ck = checkouts.get(sub.checkoutId);
  const updatedAt = (at ?? new Date()).toISOString();
  return {
    id: eventId ?? rid("log"), event: type, devMode: DEV_MODE, apiVersion: 2,
    data: {
      subscription: { id: sub.id, method: ck.method, amount: PRICE[ck.method], status: sub.status, updatedAt, frequency: "MONTHLY",
        ...(type === "subscription.cancelled" ? { canceledAt: updatedAt, cancelPolicy: cancelPolicy ?? "NOW" } : {}) },
      checkout: { id: ck.id, customerId: ck.customerId },
      payment: { amount: type === "subscription.trial_started" ? 0 : PRICE[ck.method], paidAmount: type === "subscription.trial_started" ? 0 : PRICE[ck.method], updatedAt },
      customer: { id: ck.customerId },
    },
  };
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://sim");
  // ---- API v2 usada pela Bloom
  if (url.pathname === "/v2/subscriptions/create" && req.method === "POST") {
    counters.create++;
    const body = await readJson(req);
    if (faults.createLatencyMs) await sleep(faults.createLatencyMs);
    const fail = maybeFail(faults.createStatus, faults.createErrorRate);
    if (fail) { counters.create_fail++; return send(res, fail, { error: fail === 429 ? "Too many requests" : "Internal error", data: null }); }
    const method = body.methods?.[0] ?? "CARD";
    const id = rid("bill");
    const ck = { id, url: `https://pay.abacatepay.com/sim/${id}`, method, externalId: body.externalId, metadata: body.metadata,
      items: body.items, customerId: rid("cust"), createdAt: Date.now(), status: "PENDING" };
    checkouts.set(id, ck); counters.create_ok++;
    return send(res, 200, { data: { id, url: ck.url, amount: PRICE[method], status: "PENDING", devMode: DEV_MODE, customerId: ck.customerId, externalId: body.externalId }, error: null });
  }
  if (url.pathname === "/v2/subscriptions/get") {
    counters.get++;
    if (faults.getLatencyMs) await sleep(faults.getLatencyMs);
    const fail = maybeFail(faults.getStatus, faults.getErrorRate);
    if (fail) { counters.get_fail++; return send(res, fail, { error: "sim failure", data: null }); }
    const sub = subs.get(url.searchParams.get("id"));
    if (!sub) return send(res, 404, { error: "not found", data: null });
    return send(res, 200, { data: { id: sub.id, checkoutId: sub.checkoutId, status: sub.status, currentPeriodStart: sub.periodStart,
      currentPeriodEnd: sub.periodEnd, nextChargeAt: sub.nextChargeAt, trialEndsAt: sub.trialEndsAt }, error: null });
  }
  // leituras usadas pela exclusão de conta / conciliação, e a exclusão de checkout documentada
  if (url.pathname === "/v2/subscriptions/checkouts/get") {
    const ck = checkouts.get(url.searchParams.get("id"));
    if (!ck || ck.deleted) return send(res, 404, { error: "Billing not found", data: null });
    return send(res, 200, { data: { id: ck.id, status: ck.status, devMode: DEV_MODE, url: ck.url, amount: PRICE[ck.method], paidAmount: ck.status === "PAID" ? PRICE[ck.method] : 0 }, error: null });
  }
  if (url.pathname === "/v2/subscriptions/list") {
    const id = url.searchParams.get("checkoutId");
    const list = [...subs.values()].filter((x) => x.checkoutId === id).map((x) => ({ id: x.id, checkoutId: x.checkoutId, status: x.status, devMode: DEV_MODE, canceledAt: x.status === "CANCELLED" ? new Date().toISOString() : null }));
    return send(res, 200, { data: list, error: null });
  }
  if (url.pathname === "/v2/subscriptions/checkouts/delete" && req.method === "POST") {
    counters.checkout_delete = (counters.checkout_delete ?? 0) + 1;
    const ck = checkouts.get(url.searchParams.get("id"));
    if (faults.deleteStatus) return send(res, faults.deleteStatus, { error: "Failed to delete billing", data: null });
    if (!ck || ck.deleted || ck.status === "PAID") return send(res, 400, { error: "Failed to delete billing", data: null });
    ck.deleted = true;
    return send(res, 200, { data: { id: ck.id, status: ck.status }, error: null });
  }
  if (url.pathname === "/v2/subscriptions/cancel" && req.method === "POST") {
    counters.cancel++;
    const body = await readJson(req);
    if (faults.cancelStatus) return send(res, faults.cancelStatus, { error: "sim failure" });
    const sub = subs.get(body.id); if (sub) sub.status = "CANCELLED";
    return send(res, 200, { data: { id: body.id, status: "CANCELLED" }, error: null });
  }
  // ---- Controle do teste (não existe na AbacatePay)
  if (url.pathname === "/_sim/faults") { faults = { ...faults, ...(await readJson(req)) }; return send(res, 200, faults); }
  if (url.pathname === "/_sim/reset-faults") { faults = { createLatencyMs: 0, createStatus: null, createErrorRate: 0, getLatencyMs: 0, getStatus: null, getErrorRate: 0, cancelStatus: null, deleteStatus: null }; return send(res, 200, faults); }
  if (url.pathname === "/_sim/stats") return send(res, 200, { ...counters, checkouts: checkouts.size, subscriptions: subs.size });
  if (url.pathname === "/_sim/set-checkout" && req.method === "POST") {
    const b = await readJson(req); const ck = checkouts.get(b.id);
    if (!ck) return send(res, 404, {}); ck.status = b.status; return send(res, 200, ck);
  }
  if (url.pathname === "/_sim/checkout") { const ck = checkouts.get(url.searchParams.get("id")); return send(res, ck ? 200 : 404, ck ?? {}); }
  // "Professor cadastra o cartão": cria a assinatura com trial de 4 dias e entrega subscription.trial_started.
  if (url.pathname === "/_sim/complete" && req.method === "POST") {
    const body = await readJson(req);
    const ck = checkouts.get(body.checkoutId);
    if (!ck) return send(res, 404, { error: "checkout not found" });
    if (ck.deleted) return send(res, 410, { error: "checkout deleted: link no longer accepts payment" });
    let sub = [...subs.values()].find((s) => s.checkoutId === ck.id);
    if (!sub) {
      const now = Date.now();
      const trialEnd = new Date(now + 4 * 86400_000).toISOString();
      sub = { id: rid("subs"), checkoutId: ck.id, status: "TRIALING", periodStart: new Date(now).toISOString(), periodEnd: trialEnd, nextChargeAt: trialEnd, trialEndsAt: trialEnd };
      subs.set(sub.id, sub); ck.status = "PAID";
    }
    const event = subscriptionEvent(body.type ?? "subscription.trial_started", sub, { eventId: body.eventId, at: body.at ? new Date(body.at) : undefined });
    if (body.deliver === false) return send(res, 200, { subscriptionId: sub.id, event });
    const copies = Math.max(1, body.copies ?? 1);
    const results = await Promise.all(Array.from({ length: copies }, () => deliver(event, body)));
    return send(res, 200, { subscriptionId: sub.id, eventId: event.id, results });
  }
  // Entrega arbitrária (fora de ordem, atrasada, reentrega)
  if (url.pathname === "/_sim/deliver" && req.method === "POST") {
    const body = await readJson(req);
    const sub = subs.get(body.subscriptionId);
    if (!sub) return send(res, 404, { error: "subscription not found" });
    if (body.status) sub.status = body.status;
    const event = subscriptionEvent(body.type, sub, { eventId: body.eventId, at: body.at ? new Date(body.at) : undefined, cancelPolicy: body.cancelPolicy });
    if (body.delayMs) await sleep(body.delayMs);
    return send(res, 200, { eventId: event.id, result: await deliver(event, body) });
  }
  send(res, 404, { error: "not found" });
}).listen(PORT, "127.0.0.1");

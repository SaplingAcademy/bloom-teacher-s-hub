/**
 * Backend LOCAL do teste de carga. Expõe por HTTP exatamente os módulos server-side que as server
 * functions do TanStack Start e a rota /api/webhooks/abacatepay chamam em produção (mesmos arquivos de
 * src/, sem cópia): checkout, visão da assinatura, webhook e exportação de dados.
 * O que NÃO é igual à Vercel: a camada de transporte das server functions (seroval/_serverFn) e o
 * modelo de instâncias serverless (aqui: N processos Node de longa duração, ver LOAD_WORKERS).
 * fetch para api.abacatepay.com é redirecionado ao simulador; qualquer outro host da AbacatePay é
 * recusado (nunca há chamada real ao gateway).
 */
import cluster from "node:cluster";
import http from "node:http";

const SIM = process.env.ABACATEPAY_SIM_URL ?? "http://127.0.0.1:54400";
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname === "api.abacatepay.com") {
    return realFetch(`${SIM}${url.pathname}${url.search}`, init ?? (input instanceof Request ? input : undefined));
  }
  if (url.hostname.endsWith("abacatepay.com")) throw new Error("LOAD_TEST_BLOCKED_REAL_PROVIDER");
  return realFetch(input, init);
}) as typeof fetch;

const { startProCheckout, getBillingOverview, CheckoutError } = await import(
  "../../src/lib/billing/abacatepay-checkout.server"
);
const { handleAbacatePayWebhook } = await import("../../src/lib/billing/abacatepay-webhook.server");
const { exportTablePage, exportFileList, exportFileUrls } = await import(
  "../../src/lib/account/data-export.server"
);

const { deleteMyAccount } = await import("../../src/lib/account/account-deletion.server");

const json = (res: http.ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) => {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra });
  res.end(JSON.stringify(body));
};
const code = (error: unknown, fallback: string) =>
  error instanceof CheckoutError ? error.code : error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : fallback;

async function readBody(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
  const path = new URL(req.url ?? "/", "http://local").pathname;
  const body = await readBody(req);
  const auth = req.headers.authorization;
  try {
    if (path === "/api/webhooks/abacatepay" && req.method === "POST") {
      const request = new Request(`http://127.0.0.1${req.url}`, {
        method: "POST",
        headers: req.headers as Record<string, string>,
        body,
      });
      const response = await handleAbacatePayWebhook(request);
      res.writeHead(response.status, { "Content-Type": "application/json" });
      res.end(await response.text());
      return;
    }
    if (path === "/_fn/getBillingOverview") {
      try {
        return json(res, 200, { result: await getBillingOverview(auth) });
      } catch (e) {
        return json(res, 500, { error: code(e, "CHECKOUT_UNAVAILABLE") });
      }
    }
    if (path === "/_fn/startProCheckout") {
      const input = JSON.parse(body.toString() || "{}");
      if (input.method !== "PIX" && input.method !== "CARD") return json(res, 500, { error: "CHECKOUT_INVALID_METHOD" });
      let timing = "";
      try {
        const result = await startProCheckout(auth, input.method, "https://app.bloom.test", {
          reportTimings: (t) => (timing = JSON.stringify(t)),
        });
        return json(res, 200, { result }, timing ? { "X-Timings": timing } : {});
      } catch (e) {
        return json(res, 500, { error: code(e, "CHECKOUT_PROVIDER_ERROR") }, timing ? { "X-Timings": timing } : {});
      }
    }
    if (path === "/_fn/deleteMyAccount") {
      const input = JSON.parse(body.toString() || "{}");
      try {
        return json(res, 200, { result: await deleteMyAccount(auth, input.confirmation) });
      } catch (e) {
        return json(res, 500, { error: code(e, "ACCOUNT_DELETION_FAILED") });
      }
    }
    if (path === "/_fn/exportMyDataPage") {
      const input = JSON.parse(body.toString() || "{}");
      try {
        const page = await exportTablePage(auth, { table: input.table, cursor: input.cursor ?? null });
        return json(res, 200, { result: { rows: JSON.stringify(page.rows), status: page.status, next: page.next } });
      } catch (e) {
        return json(res, 500, { error: code(e, "DATA_EXPORT_FAILED") });
      }
    }
    if (path === "/_fn/exportMyDataFiles") {
      const input = JSON.parse(body.toString() || "{}");
      try {
        return json(res, 200, { result: await exportFileList(auth, input) });
      } catch (e) {
        return json(res, 500, { error: code(e, "DATA_EXPORT_FAILED") });
      }
    }
    if (path === "/_fn/exportMyDataFileUrls") {
      const input = JSON.parse(body.toString() || "{}");
      try {
        return json(res, 200, { result: await exportFileUrls(auth, input) });
      } catch (e) {
        return json(res, 500, { error: code(e, "DATA_EXPORT_FAILED") });
      }
    }
    if (path === "/health") return json(res, 200, { ok: true, pid: process.pid });
    json(res, 404, { error: "not_found" });
  } catch (error) {
    json(res, 500, { error: "UNHANDLED", detail: String((error as Error)?.message ?? error).slice(0, 200) });
  }
}

const workers = Number(process.env.LOAD_WORKERS ?? "1");
if (workers > 1 && cluster.isPrimary) {
  for (let i = 0; i < workers; i++) cluster.fork();
} else {
  http.createServer((req, res) => void handle(req, res)).listen(Number(process.env.PORT ?? "3100"), "127.0.0.1");
}

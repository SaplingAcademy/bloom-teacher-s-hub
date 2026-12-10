// Gateway LOCAL (papel do Kong do Supabase): /auth/v1 → GoTrue, /rest/v1 → PostgREST, /storage/v1 → Storage API.
// Conta requisições e latência por destino. Só para o teste de carga.
import http from "node:http";
const routes = { "/auth/v1": "http://127.0.0.1:59999", "/rest/v1": "http://127.0.0.1:53000", "/storage/v1": "http://127.0.0.1:55000" };
const stats = {};
let delayMs = 0; // atraso injetado (simula Supabase lento): POST /_gw/delay?ms=N
const agent = new http.Agent({ keepAlive: true, maxSockets: 512 });
http.createServer((req, res) => {
  if (req.url === "/_gw/stats") { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify(stats)); }
  if (req.url.startsWith("/_gw/delay")) { delayMs = Number(new URL(req.url, "http://gw").searchParams.get("ms") ?? 0); res.writeHead(200); return res.end(String(delayMs)); }
  const prefix = Object.keys(routes).find((p) => req.url.startsWith(p));
  if (!prefix) { res.writeHead(404); return res.end(); }
  const target = new URL(routes[prefix] + req.url.slice(prefix.length));
  const t0 = performance.now();
  const s = (stats[prefix] ??= { n: 0, status: {} });
  const go = () => {
  const up = http.request(target, { method: req.method, headers: { ...req.headers, host: target.host }, agent }, (r) => {
    s.n++; s.status[r.statusCode] = (s.status[r.statusCode] ?? 0) + 1;
    res.writeHead(r.statusCode, r.headers); r.pipe(res);
  });
  up.on("error", () => { s.status.gw_error = (s.status.gw_error ?? 0) + 1; res.writeHead(502); res.end(); });
  req.pipe(up);
  };
  delayMs ? setTimeout(go, delayMs) : go();
}).listen(54321, "127.0.0.1");

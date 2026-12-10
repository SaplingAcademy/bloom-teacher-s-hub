// Gera segredo JWT aleatório e as chaves anon/service_role do ambiente LOCAL de carga.
// Nada aqui é credencial real; tudo é descartado ao final.
import crypto from "node:crypto";
const secret = crypto.randomBytes(32).toString("hex");
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sign = (payload) => {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64(payload);
  const sig = crypto.createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
};
const exp = Math.floor(Date.now() / 1000) + 7 * 86400;
console.log(`JWT_SECRET=${secret}`);
console.log(`ANON_KEY=${sign({ role: "anon", iss: "supabase", exp })}`);
console.log(`SERVICE_ROLE_KEY=${sign({ role: "service_role", iss: "supabase", exp })}`);
console.log(`WEBHOOK_SECRET=${crypto.randomBytes(16).toString("hex")}`);
console.log(`PG_PASSWORD=${crypto.randomBytes(12).toString("hex")}`);

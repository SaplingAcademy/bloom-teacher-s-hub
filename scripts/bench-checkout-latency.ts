/**
 * Simulated latency of startProCheckout (no network, no real payment): every dependency only waits
 * a fixed time, so the result shows how many round trips run one after another on the server.
 * Defaults model Vercel ↔ Supabase (DB RTT 150 ms, Auth getUser 200 ms) and an AbacatePay create of
 * 1500 ms; override with env (BENCH_DB_MS, BENCH_AUTH_MS, BENCH_PROVIDER_MS, BENCH_IDENTIFY_MS).
 * These are NOT production measurements. Usage: bun scripts/bench-checkout-latency.ts [module]
 */
const modulePath = process.argv[2] ?? "../src/lib/billing/abacatepay-checkout.server.ts";
const mod = await import(modulePath);
const DB = Number(process.env.BENCH_DB_MS ?? 150);
const AUTH = Number(process.env.BENCH_AUTH_MS ?? 200);
const PROVIDER = Number(process.env.BENCH_PROVIDER_MS ?? 1500);
// identify = getUser (Auth) + has_role (DB): sequential before, parallel after (override per run)
const IDENTIFY = Number(process.env.BENCH_IDENTIFY_MS ?? AUTH + DB);
const wait = <T>(ms: number, value: T) => new Promise<T>((r) => setTimeout(() => r(value), ms));
const TEACHER = "11111111-1111-4111-8111-111111111111";
const PROD = process.env.BENCH_PROD === "1"; // production config: also runs the paid-access check
const cfg = mod.readCheckoutConfig({
  ...(PROD ? { ABACATEPAY_ALLOW_PRODUCTION: "true", VERCEL_ENV: "production" } : {}),
  BILLING_CHECKOUT_ENABLED: "true",
  BILLING_CHECKOUT_PUBLIC: "true",
  ABACATEPAY_API_KEY: PROD ? "abc_prod_bench" : "abc_dev_bench",
  ...(PROD
    ? {}
    : { ABACATEPAY_PIX_PRODUCT_ID: "prod_pix", ABACATEPAY_CARD_PRODUCT_ID: "prod_card" }),
  ABACATEPAY_CARD_TRIAL_PRODUCT_ID: "prod_trial",
  SUPABASE_SERVICE_ROLE_KEY: "x",
  VITE_SUPABASE_URL: "https://example.supabase.co",
  VITE_SUPABASE_PUBLISHABLE_KEY: "y",
});
if (!cfg.ok) throw new Error("bench config: " + cfg.problems.join(","));
const deps = {
  config: cfg,
  reportTimings: () => undefined,
  now: () => new Date(),
  identify: () => wait(IDENTIFY, { userId: TEACHER, isSuperAdmin: false }),
  legalAcceptance: () => wait(DB, { required: true, accepted: true }),
  teacherAccess: () => wait(DB, { source: "none", hasAccess: false }),
  currentSubscription: () => wait(DB, null),
  trialEligible: () => wait(DB, true),
  claimCheckout: () =>
    wait(DB, { action: "create", lease: "22222222-2222-4222-8222-222222222222" }),
  createCheckout: () =>
    wait(PROVIDER, {
      data: {
        id: "bill_bench",
        url: "https://app.abacatepay.com/pay/bill_bench",
        amount: 8900,
        status: "PENDING",
        devMode: !PROD,
        customerId: null,
      },
    }),
  registerCheckout: () => wait(DB, undefined),
  releaseClaim: () => wait(DB, undefined),
  sleep: (ms: number) => wait(ms, undefined),
};
const runs: number[] = [];
for (let i = 0; i < 3; i++) {
  const t0 = performance.now();
  await mod.startProCheckout("Bearer bench", "CARD", "https://bloom.test", deps);
  runs.push(Math.round(performance.now() - t0));
}
console.log(
  JSON.stringify({
    prod: PROD,
    db_ms: DB,
    auth_ms: AUTH,
    identify_ms: IDENTIFY,
    provider_ms: PROVIDER,
    runs_ms: runs,
  }),
);

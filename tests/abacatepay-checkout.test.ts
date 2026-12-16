import { describe, expect, it, vi } from "vitest";
import {
  CheckoutError,
  buildSubscriptionCheckoutRequest,
  cancelProSubscription,
  CHECKOUT_CLAIM_RETRIES,
  getBillingOverview,
  isTemporaryAuthFailure,
  parseCheckoutClaim,
  parseCreatedCheckout,
  readCheckoutConfig,
  startProCheckout,
  summarizeSubscription,
  type CheckoutClaim,
  type CheckoutConfig,
  type CheckoutDeps,
  type CurrentSubscription,
} from "@/lib/billing/abacatepay-checkout.server";
import { BLOOM_PRO_PRODUCTION_PRODUCT_IDS } from "@/lib/billing/pro-plan";
import {
  checkoutErrorKey,
  resolveCheckoutReturnState,
  RETURN_POLL_MAX_ATTEMPTS,
} from "@/lib/billing/checkout-return";

const TEACHER = "11111111-1111-4111-8111-111111111111";
const LEASE = "22222222-2222-4222-8222-222222222222";
const env = {
  BILLING_CHECKOUT_ENABLED: "true",
  ABACATEPAY_API_KEY: "abc_dev_chave_de_teste",
  ABACATEPAY_PIX_PRODUCT_ID: "prod_pix",
  ABACATEPAY_CARD_PRODUCT_ID: "prod_card",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-de-teste",
  VITE_SUPABASE_URL: "https://example.supabase.co",
  VITE_SUPABASE_PUBLISHABLE_KEY: "publishable-de-teste",
  BILLING_CHECKOUT_TESTER_IDS: TEACHER,
};
const config = (readCheckoutConfig(env) as { ok: true; config: CheckoutConfig }).config;
const prodEnv = {
  ...env,
  ABACATEPAY_API_KEY: "abc_prod_chave_real",
  ABACATEPAY_PIX_PRODUCT_ID: undefined,
  ABACATEPAY_CARD_PRODUCT_ID: undefined,
  ABACATEPAY_ALLOW_PRODUCTION: "true",
  VERCEL_ENV: "production",
};
const prodConfig = (readCheckoutConfig(prodEnv) as { ok: true; config: CheckoutConfig }).config;

/** Shape of the documented POST /v2/subscriptions/create response, in Modo Teste. */
const created = (overrides: Record<string, unknown> = {}) => ({
  data: {
    id: "bill_abc123xyz",
    externalId: "x",
    url: "https://app.abacatepay.com/pay/bill_abc123xyz",
    amount: 7880,
    status: "PENDING",
    devMode: true,
    customerId: null,
    ...overrides,
  },
  error: null,
  success: true,
});

function deps(overrides: Partial<CheckoutDeps> = {}) {
  return {
    config: { ok: true as const, config },
    now: () => new Date("2027-01-01T12:00:00Z"),
    identify: vi.fn(async () => ({ userId: TEACHER, isSuperAdmin: false })),
    teacherAccess: vi.fn(async () => ({ source: "none" as const, hasAccess: false })),
    legalAcceptance: vi.fn(
      async (): Promise<{ required: boolean; accepted: boolean } | "not_deployed"> => ({
        required: true,
        accepted: true,
      }),
    ),
    createCheckout: vi.fn(async () => created({ amount: 8900 })),
    registerCheckout: vi.fn(async () => undefined),
    claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => ({ action: "create", lease: LEASE })),
    // database contract of migration 20270105120000 (checked before any cancellation/creation)
    checkoutContract: vi.fn(async (): Promise<number | null> => 20270105),
    releaseClaim: vi.fn(async () => undefined),
    sleep: vi.fn(async () => undefined),
    trialEligible: vi.fn(async () => false),
    currentSubscription: vi.fn(async (): Promise<CurrentSubscription | null> => null),
    setCancelRequest: vi.fn(async () => true),
    cancelAtProvider: vi.fn(
      async (): Promise<
        { ok: true } | { ok: false; definite: boolean; alreadyInactive: boolean }
      > => ({ ok: true }),
    ),
    ...overrides,
  };
}
const prodDeps = (overrides: Partial<CheckoutDeps> = {}) =>
  deps({
    config: { ok: true, config: prodConfig },
    createCheckout: vi.fn(async () => created({ devMode: false, amount: 8900 })),
    ...overrides,
  });
const activeSub = (overrides: Partial<CurrentSubscription> = {}): CurrentSubscription => ({
  id: "44444444-4444-4444-8444-444444444444",
  providerSubscriptionId: "subs_abc",
  status: "active",
  method: "PIX",
  currentPeriodEnd: "2027-01-20T00:00:00.000Z",
  graceUntil: null,
  cancelRequestedAt: null,
  ...overrides,
});
const AUTH = "Bearer sessao-do-professor";
const code = async (promise: Promise<unknown>) =>
  promise.then(
    () => "ok",
    (e: unknown) => (e as CheckoutError).code,
  );

describe("readCheckoutConfig", () => {
  it("reports names of missing settings, never values", () => {
    expect(readCheckoutConfig(env).ok).toBe(true);
    const empty = readCheckoutConfig({});
    expect(empty.ok ? [] : empty.problems).toEqual(
      expect.arrayContaining([
        "ABACATEPAY_API_KEY",
        "ABACATEPAY_PIX_PRODUCT_ID",
        "ABACATEPAY_CARD_PRODUCT_ID",
        "SUPABASE_SERVICE_ROLE_KEY",
      ]),
    );
    expect(readCheckoutConfig({ ...env, ABACATEPAY_CARD_PRODUCT_ID: "prod_pix" }).ok).toBe(false);
    expect(readCheckoutConfig({ ...env, ABACATEPAY_API_KEY: "sk_outra" }).ok).toBe(false);
  });

  it("never mixes sandbox and production keys, products or environments", () => {
    expect(config.devMode).toBe(true);
    // sandbox key with a production product
    const mixed = readCheckoutConfig({
      ...env,
      ABACATEPAY_PIX_PRODUCT_ID: BLOOM_PRO_PRODUCTION_PRODUCT_IDS.PIX,
    });
    expect(mixed.ok).toBe(false);
    // production uses the fixed production products, only when allowed on Vercel Production
    expect(prodConfig.devMode).toBe(false);
    expect(prodConfig.productIds).toEqual(BLOOM_PRO_PRODUCTION_PRODUCT_IDS);
    const preview = readCheckoutConfig({ ...prodEnv, VERCEL_ENV: "preview" });
    expect(preview.ok).toBe(false);
    expect(JSON.stringify(preview)).not.toContain("abc_prod_chave_real");
    expect(readCheckoutConfig({ ...prodEnv, ABACATEPAY_ALLOW_PRODUCTION: undefined }).ok).toBe(
      false,
    );
    // production key with a sandbox product id
    expect(readCheckoutConfig({ ...prodEnv, ABACATEPAY_PIX_PRODUCT_ID: "prod_pix" }).ok).toBe(
      false,
    );
  });
});

describe("buildSubscriptionCheckoutRequest", () => {
  it("uses the product of the chosen method, return URLs and a reusable externalId", () => {
    const now = new Date("2027-01-01T12:00:00Z");
    const pix = buildSubscriptionCheckoutRequest({
      method: "PIX",
      teacherId: TEACHER,
      productId: "prod_pix",
      appUrl: "https://bloom.example",
      now,
    });
    expect(pix).toMatchObject({
      items: [{ id: "prod_pix", quantity: 1 }],
      methods: ["PIX"],
      completionUrl: "https://bloom.example/assinatura/retorno",
      returnUrl: "https://bloom.example/assinatura",
    });
    expect(pix).not.toHaveProperty("retryPolicy");
    const card = buildSubscriptionCheckoutRequest({
      method: "CARD",
      teacherId: TEACHER,
      productId: "prod_card",
      appUrl: "https://bloom.example",
      now,
    });
    expect(card).toMatchObject({
      items: [{ id: "prod_card", quantity: 1 }],
      methods: ["CARD"],
      retryPolicy: { maxRetry: 3, retryEvery: 1 },
    });
    const later = buildSubscriptionCheckoutRequest({
      method: "PIX",
      teacherId: TEACHER,
      productId: "prod_pix",
      appUrl: "https://bloom.example",
      now: new Date("2027-01-01T12:10:00Z"),
    });
    expect(later.externalId).toBe(pix.externalId);
  });
});

describe("parseCreatedCheckout", () => {
  it("accepts a sandbox checkout with the Bloom price", () => {
    expect(parseCreatedCheckout(created(), "PIX", true)).toEqual({
      checkoutId: "bill_abc123xyz",
      url: "https://app.abacatepay.com/pay/bill_abc123xyz",
      amountCents: 7880,
      customerId: null,
    });
    expect(parseCreatedCheckout(created({ amount: 8900 }), "CARD", true).amountCents).toBe(8900);
    expect(parseCreatedCheckout(created({ devMode: false }), "PIX", false).amountCents).toBe(7880);
  });
  it("refuses the other environment, wrong price, foreign URLs and non-pending checkouts", () => {
    const fail = (body: unknown, m: "PIX" | "CARD" = "PIX", devMode = true) => {
      try {
        parseCreatedCheckout(body, m, devMode);
        return "ok";
      } catch (e) {
        return (e as CheckoutError).code;
      }
    };
    expect(fail(created({ devMode: false }))).toBe("CHECKOUT_UNAVAILABLE");
    expect(fail(created(), "PIX", false)).toBe("CHECKOUT_UNAVAILABLE");
    expect(fail(created({ amount: 2990 }))).toBe("CHECKOUT_PRICE_MISMATCH");
    expect(fail(created(), "CARD")).toBe("CHECKOUT_PRICE_MISMATCH");
    expect(fail(created({ url: "https://evil.example/pay" }))).toBe("CHECKOUT_PROVIDER_ERROR");
    expect(fail(created({ url: "http://app.abacatepay.com/pay/x" }))).toBe(
      "CHECKOUT_PROVIDER_ERROR",
    );
    expect(fail(created({ status: "EXPIRED" }))).toBe("CHECKOUT_NOT_PENDING");
    expect(fail({ data: null, error: "No products found" })).toBe("CHECKOUT_PROVIDER_ERROR");
  });
});

describe("startProCheckout", () => {
  it("creates, registers for the session teacher and only then returns the URL", async () => {
    const d = deps();
    const order: string[] = [];
    d.createCheckout.mockImplementation(
      async () => (order.push("create"), created({ amount: 8900 })),
    );
    d.registerCheckout.mockImplementation(async () => void order.push("register"));
    await expect(startProCheckout(AUTH, "CARD", "https://bloom.example", d)).resolves.toEqual({
      url: "https://app.abacatepay.com/pay/bill_abc123xyz",
    });
    expect(order).toEqual(["create", "register"]);
    expect(d.createCheckout.mock.calls[0][0]).toMatchObject({
      items: [{ id: "prod_card", quantity: 1 }],
    });
    expect(d.registerCheckout.mock.calls[0][0]).toMatchObject({
      teacherId: TEACHER,
      method: "CARD",
      withTrial: false,
      checkout: { checkoutId: "bill_abc123xyz", amountCents: 8900 },
    });
  });

  it("requires a session and a tester; refuses invalid methods", async () => {
    expect(await code(startProCheckout(undefined, "CARD", null, deps()))).toBe(
      "CHECKOUT_AUTH_REQUIRED",
    );
    expect(await code(startProCheckout(AUTH, "BOLETO", null, deps()))).toBe(
      "CHECKOUT_INVALID_METHOD",
    );
    const stranger = deps({
      identify: vi.fn(async () => ({
        userId: "22222222-2222-4222-8222-222222222222",
        isSuperAdmin: false,
      })),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", stranger))).toBe(
      "CHECKOUT_UNAVAILABLE",
    );
    expect(stranger.createCheckout).not.toHaveBeenCalled();
    const admin = deps({
      identify: vi.fn(async () => ({
        userId: "33333333-3333-4333-8333-333333333333",
        isSuperAdmin: true,
      })),
    });
    expect(
      await code(
        startProCheckout(AUTH, "CARD", "https://bloom.example", {
          ...admin,
          createCheckout: vi.fn(async () => created({ amount: 8900 })),
        }),
      ),
    ).toBe("ok");
  });

  it("stays off unless enabled, and public only with BILLING_CHECKOUT_PUBLIC", async () => {
    const off = deps({ config: readCheckoutConfig({ ...env, BILLING_CHECKOUT_ENABLED: "false" }) });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", off))).toBe(
      "CHECKOUT_UNAVAILABLE",
    );
    expect(off.createCheckout).not.toHaveBeenCalled();
    const broken = deps({ config: { ok: false, problems: ["x"] } });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", broken))).toBe(
      "CHECKOUT_UNAVAILABLE",
    );
    expect(broken.identify).not.toHaveBeenCalled();
    const stranger = vi.fn(async () => ({
      userId: "22222222-2222-4222-8222-222222222222",
      isSuperAdmin: false,
    }));
    const open = deps({
      config: readCheckoutConfig({ ...env, BILLING_CHECKOUT_PUBLIC: "true" }),
      identify: stranger,
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", open))).toBe("ok");
  });

  it("registers production checkouts as production, with the production product", async () => {
    const d = prodDeps();
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", d))).toBe("ok");
    expect(d.createCheckout.mock.calls[0][0]).toMatchObject({
      items: [{ id: BLOOM_PRO_PRODUCTION_PRODUCT_IDS.CARD, quantity: 1 }],
    });
    const sandboxReply = prodDeps({ createCheckout: vi.fn(async () => created({ amount: 8900 })) });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", sandboxReply))).toBe(
      "CHECKOUT_UNAVAILABLE",
    );
    expect(sandboxReply.registerCheckout).not.toHaveBeenCalled();
  });

  it("sandbox: manual Pro testers may test, but no duplicate active test subscription", async () => {
    const manual = deps({
      teacherAccess: vi.fn(async () => ({ source: "manual" as const, hasAccess: true })),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", manual))).toBe("ok");
    const dup = deps({ currentSubscription: vi.fn(async () => activeSub()) });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", dup))).toBe(
      "CHECKOUT_ALREADY_SUBSCRIBED",
    );
  });

  it("production: preserves manual Pro and blocks a second paid subscription", async () => {
    const manual = prodDeps({
      teacherAccess: vi.fn(async () => ({ source: "manual" as const, hasAccess: true })),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", manual))).toBe(
      "CHECKOUT_ALREADY_PRO",
    );
    const paid = prodDeps({
      teacherAccess: vi.fn(async () => ({ source: "paid" as const, hasAccess: true })),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", paid))).toBe(
      "CHECKOUT_ALREADY_SUBSCRIBED",
    );
    expect(manual.createCheckout).not.toHaveBeenCalled();
    const lapsed = prodDeps({
      teacherAccess: vi.fn(async () => ({ source: "paid" as const, hasAccess: false })),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", lapsed))).toBe("ok");
  });

  it("new subscriptions are card only; Pix Automático stays for existing subscribers", async () => {
    const d = deps();
    expect(await code(startProCheckout(AUTH, "PIX", "https://bloom.example", d))).toBe(
      "CHECKOUT_INVALID_METHOD",
    );
    expect(d.createCheckout).not.toHaveBeenCalled();
  });

  it("a first subscription uses the 4-day trial product and registers it as a trial", async () => {
    const trialConfig = readCheckoutConfig({
      ...env,
      ABACATEPAY_CARD_TRIAL_PRODUCT_ID: "prod_trial",
    });
    const d = deps({ config: trialConfig, trialEligible: vi.fn(async () => true) });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", d))).toBe("ok");
    const body = d.createCheckout.mock.calls[0][0] as {
      items: unknown;
      externalId: string;
      metadata: Record<string, unknown>;
    };
    expect(body.items).toEqual([{ id: "prod_trial", quantity: 1 }]);
    expect(body.externalId).toContain("-card-trial-");
    expect(body.metadata.bloom_trial).toBe(true);
    expect(d.registerCheckout.mock.calls[0][0]).toMatchObject({ withTrial: true, method: "CARD" });
    // trial already used: the regular card product, charged right away
    const used = deps({ config: trialConfig, trialEligible: vi.fn(async () => false) });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", used))).toBe("ok");
    expect(used.createCheckout.mock.calls[0][0]).toMatchObject({
      items: [{ id: "prod_card", quantity: 1 }],
    });
    expect(used.registerCheckout.mock.calls[0][0]).toMatchObject({ withTrial: false });
    // eligible but no trial product configured: never sells without the trial
    const missing = deps({ trialEligible: vi.fn(async () => true) });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", missing))).toBe(
      "CHECKOUT_UNAVAILABLE",
    );
    expect(missing.createCheckout).not.toHaveBeenCalled();
    // a running trial blocks a second checkout
    const trialing = deps({
      config: trialConfig,
      currentSubscription: vi.fn(async () =>
        activeSub({ status: "trialing", method: "CARD", trialEndsAt: "2027-01-03T12:00:00Z" }),
      ),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", trialing))).toBe(
      "CHECKOUT_ALREADY_SUBSCRIBED",
    );
  });

  it("validates the trial product id", () => {
    const bad = (v: string) =>
      readCheckoutConfig({ ...env, ABACATEPAY_CARD_TRIAL_PRODUCT_ID: v }).ok;
    expect(bad("prod_trial")).toBe(true);
    expect(bad("trial")).toBe(false);
    expect(bad("prod_card")).toBe(false);
    expect(bad(BLOOM_PRO_PRODUCTION_PRODUCT_IDS.CARD)).toBe(false);
  });

  it("never returns a URL that was not registered", async () => {
    const d = deps({
      registerCheckout: vi.fn(async () => {
        throw new CheckoutError("CHECKOUT_REGISTER_FAILED");
      }),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", d))).toBe(
      "CHECKOUT_REGISTER_FAILED",
    );
    const prod = deps({
      createCheckout: vi.fn(async () => created({ devMode: false, amount: 8900 })),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", prod))).toBe(
      "CHECKOUT_UNAVAILABLE",
    );
    expect(prod.registerCheckout).not.toHaveBeenCalled();
  });
});

describe("subscription overview and cancellation", () => {
  it("explains why the checkout is not offered and shows the current subscription", async () => {
    await expect(getBillingOverview(AUTH, deps())).resolves.toMatchObject({
      mode: "sandbox",
      subscription: null,
      checkout: { available: true, method: "CARD", priceCents: 8900, trialDays: 0 },
    });
    await expect(
      getBillingOverview(
        AUTH,
        prodDeps({
          teacherAccess: vi.fn(async () => ({ source: "manual" as const, hasAccess: true })),
        }),
      ),
    ).resolves.toMatchObject({
      mode: "production",
      checkout: { available: false, reason: "already_pro" },
    });
    await expect(
      getBillingOverview(AUTH, deps({ config: { ok: false, problems: ["x"] } })),
    ).resolves.toMatchObject({ checkout: { available: false, reason: "unavailable" } });
    // a paying teacher sees the subscription even while the checkout is closed
    const closed = await getBillingOverview(
      AUTH,
      prodDeps({
        config: readCheckoutConfig({ ...prodEnv, BILLING_CHECKOUT_ENABLED: "false" }),
        currentSubscription: vi.fn(async () => activeSub()),
      }),
    );
    expect(closed.subscription).toMatchObject({ status: "active", canCancel: true });
    expect(closed.checkout).toEqual({ available: false, reason: "unavailable" });
  });

  it("summarizes access like the database (grace only for Pix, cancelled until period end)", () => {
    const now = new Date("2027-01-01T12:00:00Z");
    expect(summarizeSubscription(activeSub(), now)).toMatchObject({
      status: "active",
      hasAccess: true,
    });
    const expired = { currentPeriodEnd: "2026-12-30T00:00:00.000Z" };
    expect(summarizeSubscription(activeSub(expired), now)).toMatchObject({
      status: "grace",
      hasAccess: true,
    });
    expect(summarizeSubscription(activeSub({ ...expired, method: "CARD" }), now)).toMatchObject({
      status: "suspended",
      hasAccess: false,
      canCancel: false,
    });
    expect(summarizeSubscription(activeSub({ status: "cancelled" }), now)).toMatchObject({
      status: "cancelled",
      hasAccess: true,
      cancelRequested: true,
      canCancel: false,
    });
  });

  it("marks the request before cancelling at AbacatePay and keeps the paid period", async () => {
    const order: string[] = [];
    const d = deps({
      currentSubscription: vi.fn(async () => activeSub()),
      setCancelRequest: vi.fn(async (input: { requested: boolean }) => {
        order.push(input.requested ? "mark" : "unmark");
        return true;
      }),
      cancelAtProvider: vi.fn(async () => (order.push("cancel"), { ok: true as const })),
    });
    await expect(cancelProSubscription(AUTH, d)).resolves.toEqual({
      accessUntil: "2027-01-20T00:00:00.000Z",
    });
    expect(order).toEqual(["mark", "cancel"]);
    expect(d.cancelAtProvider.mock.calls[0][0]).toBe("subs_abc");
  });

  it("refuses without a cancellable subscription and never calls AbacatePay", async () => {
    const none = deps();
    expect(await code(cancelProSubscription(AUTH, none))).toBe("CANCEL_NOT_ALLOWED");
    expect(await code(cancelProSubscription(undefined, none))).toBe("CHECKOUT_AUTH_REQUIRED");
    const suspended = deps({
      currentSubscription: vi.fn(async () =>
        activeSub({ method: "CARD", currentPeriodEnd: "2026-12-01T00:00:00.000Z" }),
      ),
    });
    expect(await code(cancelProSubscription(AUTH, suspended))).toBe("CANCEL_NOT_ALLOWED");
    expect(none.cancelAtProvider).not.toHaveBeenCalled();
    expect(suspended.cancelAtProvider).not.toHaveBeenCalled();
  });

  it("undoes the mark only when AbacatePay certainly refused", async () => {
    const refused = deps({
      currentSubscription: vi.fn(async () => activeSub()),
      cancelAtProvider: vi.fn(async () => ({
        ok: false as const,
        definite: true,
        alreadyInactive: false,
      })),
    });
    expect(await code(cancelProSubscription(AUTH, refused))).toBe("CANCEL_PROVIDER_ERROR");
    expect(refused.setCancelRequest.mock.calls.map((c) => c[0].requested)).toEqual([true, false]);
    const timeout = deps({
      currentSubscription: vi.fn(async () => activeSub()),
      cancelAtProvider: vi.fn(async () => ({
        ok: false as const,
        definite: false,
        alreadyInactive: false,
      })),
    });
    expect(await code(cancelProSubscription(AUTH, timeout))).toBe("CANCEL_PROVIDER_ERROR");
    expect(timeout.setCancelRequest.mock.calls.map((c) => c[0].requested)).toEqual([true]);
    const already = deps({
      currentSubscription: vi.fn(async () => activeSub()),
      cancelAtProvider: vi.fn(async () => ({
        ok: false as const,
        definite: true,
        alreadyInactive: true,
      })),
    });
    expect(await code(cancelProSubscription(AUTH, already))).toBe("ok");
  });
});

describe("return page rules", () => {
  it("confirms only a paid access read from the database, never the arrival on the page", () => {
    expect(resolveCheckoutReturnState(null, 0)).toBe("processing");
    expect(resolveCheckoutReturnState({ source: "none", has_access: false }, 3)).toBe("processing");
    expect(resolveCheckoutReturnState({ source: "paid", has_access: true }, 1)).toBe("confirmed");
    expect(resolveCheckoutReturnState({ source: "manual", has_access: true }, 1)).toBe(
      "processing",
    );
    expect(resolveCheckoutReturnState(null, RETURN_POLL_MAX_ATTEMPTS)).toBe("timeout");
  });

  it("reports a sandbox payment as a test confirmation, without commercial access", () => {
    const none = { source: "none", has_access: false };
    expect(resolveCheckoutReturnState(none, 1, { status: "active", dev_mode: true })).toBe(
      "sandbox_confirmed",
    );
    expect(resolveCheckoutReturnState(none, 1, { status: "pending", dev_mode: true })).toBe(
      "processing",
    );
    // a production row only confirms through commercial access (source paid)
    expect(resolveCheckoutReturnState(none, 1, { status: "active", dev_mode: false })).toBe(
      "processing",
    );
    expect(
      resolveCheckoutReturnState({ source: "paid", has_access: true }, 1, {
        status: "active",
        dev_mode: false,
      }),
    ).toBe("confirmed");
  });

  it("maps checkout errors to stable translation keys", () => {
    expect(checkoutErrorKey(new Error("CHECKOUT_ALREADY_PRO"))).toBe(
      "billingCheckout.errors.alreadyPro",
    );
    expect(checkoutErrorKey(new Error("qualquer coisa"))).toBe("billingCheckout.errors.generic");
  });
});

describe("trial overview and summary", () => {
  it("offers the 4-day trial only when eligible and configured", async () => {
    const trialConfig = readCheckoutConfig({
      ...env,
      ABACATEPAY_CARD_TRIAL_PRODUCT_ID: "prod_trial",
    });
    await expect(
      getBillingOverview(
        AUTH,
        deps({ config: trialConfig, trialEligible: vi.fn(async () => true) }),
      ),
    ).resolves.toMatchObject({ checkout: { available: true, priceCents: 8900, trialDays: 4 } });
    await expect(
      getBillingOverview(AUTH, deps({ trialEligible: vi.fn(async () => true) })),
    ).resolves.toMatchObject({ checkout: { available: false, reason: "unavailable" } });
  });

  it("summarizes a running trial (cancellable, Pro access) and a trial cancelled early", async () => {
    const now = new Date("2027-01-01T12:00:00Z");
    const trial = activeSub({
      status: "trialing",
      method: "CARD",
      currentPeriodEnd: null,
      trialEndsAt: "2027-01-03T12:00:00.000Z",
    });
    expect(summarizeSubscription(trial, now)).toMatchObject({
      inTrial: true,
      hasAccess: true,
      canCancel: true,
      accessUntil: "2027-01-03T12:00:00.000Z",
    });
    const cancelled = {
      ...trial,
      status: "cancelled" as const,
      cancelRequestedAt: "2027-01-01T13:00:00Z",
    };
    expect(summarizeSubscription(cancelled, now)).toMatchObject({
      inTrial: true,
      hasAccess: true,
      canCancel: false,
      cancelRequested: true,
    });
    // trial over without a paid charge: no Pro access (also after an early cancellation)
    expect(summarizeSubscription(trial, new Date("2027-01-04T00:00:00Z"))).toMatchObject({
      inTrial: false,
      hasAccess: false,
      canCancel: false,
    });
    expect(summarizeSubscription(cancelled, new Date("2027-01-04T00:00:00Z"))).toMatchObject({
      inTrial: false,
      hasAccess: false,
    });
  });
});

describe("one subscription per teacher (checkout claim)", () => {
  const trialDeps = (overrides: Partial<CheckoutDeps> = {}) =>
    deps({
      config: {
        ok: true,
        config: { ...config, trialProductId: "prod_trial" },
      },
      trialEligible: vi.fn(async () => true),
      ...overrides,
    });

  it("reserves the creation, registers with the lease and the checkout URL", async () => {
    const d = trialDeps();
    expect(await startProCheckout(AUTH, "CARD", "https://app.bloom.test", d)).toEqual({
      url: "https://app.abacatepay.com/pay/bill_abc123xyz",
    });
    expect(d.claimCheckout).toHaveBeenCalledWith(
      { teacherId: TEACHER, method: "CARD", withTrial: true },
      expect.anything(),
    );
    expect(d.registerCheckout.mock.calls[0][0]).toMatchObject({
      teacherId: TEACHER,
      lease: LEASE,
      withTrial: true,
      checkout: {
        checkoutId: "bill_abc123xyz",
        url: "https://app.abacatepay.com/pay/bill_abc123xyz",
      },
    });
    expect(d.createCheckout).toHaveBeenCalledTimes(1);
  });

  it("another tab or a repeated click reuses the pending checkout (no new checkout)", async () => {
    const d = trialDeps({
      claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => ({
        action: "reuse",
        checkoutId: "bill_pendente",
        url: "https://app.abacatepay.com/pay/bill_pendente",
      })),
    });
    expect(await startProCheckout(AUTH, "CARD", "https://app.bloom.test", d)).toEqual({
      url: "https://app.abacatepay.com/pay/bill_pendente",
    });
    expect(d.createCheckout).not.toHaveBeenCalled();
    expect(d.registerCheckout).not.toHaveBeenCalled();
  });

  it("two simultaneous clicks: the second waits for the first and gets the same page", async () => {
    const answers: CheckoutClaim[] = [
      { action: "busy" },
      { action: "busy" },
      { action: "reuse", checkoutId: "bill_1", url: "https://app.abacatepay.com/pay/bill_1" },
    ];
    const d = trialDeps({ claimCheckout: vi.fn(async () => answers.shift()!) });
    expect(await startProCheckout(AUTH, "CARD", "https://app.bloom.test", d)).toEqual({
      url: "https://app.abacatepay.com/pay/bill_1",
    });
    expect(d.sleep).toHaveBeenCalledTimes(2);
    expect(d.createCheckout).not.toHaveBeenCalled();
  });

  it("still busy after waiting: asks to retry, never creates a second checkout", async () => {
    const d = trialDeps({
      claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => ({ action: "busy" })),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://app.bloom.test", d))).toBe(
      "CHECKOUT_IN_PROGRESS",
    );
    expect(d.claimCheckout).toHaveBeenCalledTimes(CHECKOUT_CLAIM_RETRIES + 1);
    expect(d.createCheckout).not.toHaveBeenCalled();
    expect(checkoutErrorKey(new Error("CHECKOUT_IN_PROGRESS"))).toBe(
      "billingCheckout.errors.inProgress",
    );
  });

  it("a live subscription found by the database refuses the checkout", async () => {
    const d = trialDeps({
      claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => ({ action: "already_subscribed" })),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://app.bloom.test", d))).toBe(
      "CHECKOUT_ALREADY_SUBSCRIBED",
    );
    expect(d.createCheckout).not.toHaveBeenCalled();
  });

  it("releases the reservation when AbacatePay or the registration fails", async () => {
    const failing = trialDeps({
      createCheckout: vi.fn(async () => {
        throw new CheckoutError("CHECKOUT_PROVIDER_ERROR");
      }),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://app.bloom.test", failing))).toBe(
      "CHECKOUT_PROVIDER_ERROR",
    );
    expect(failing.releaseClaim).toHaveBeenCalledWith(
      { teacherId: TEACHER, lease: LEASE },
      expect.anything(),
    );
    const unregistered = trialDeps({
      registerCheckout: vi.fn(async () => {
        throw new CheckoutError("CHECKOUT_REGISTER_FAILED");
      }),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://app.bloom.test", unregistered))).toBe(
      "CHECKOUT_REGISTER_FAILED",
    );
    expect(unregistered.releaseClaim).toHaveBeenCalledTimes(1);
  });

  it("without the migration (legacy) keeps the previous flow and registration", async () => {
    const d = trialDeps({
      claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => ({ action: "legacy" })),
    });
    await startProCheckout(AUTH, "CARD", "https://app.bloom.test", d);
    expect(d.registerCheckout.mock.calls[0][0]).toMatchObject({ lease: null });
    expect(d.releaseClaim).not.toHaveBeenCalled();
  });

  it("parses the database decision strictly (never a foreign URL)", () => {
    expect(parseCheckoutClaim({ action: "create", lease: LEASE })).toEqual({
      action: "create",
      lease: LEASE,
    });
    expect(() =>
      parseCheckoutClaim({
        action: "reuse",
        checkout_id: "bill_x",
        url: "https://evil.example.com/x",
      }),
    ).toThrow();
    expect(() => parseCheckoutClaim({ action: "create", lease: "nope" })).toThrow();
    expect(() => parseCheckoutClaim(null)).toThrow();
  });

  it("price and trial stay R$ 89/month and 4 days", async () => {
    const d = trialDeps();
    const overview = await getBillingOverview(AUTH, d);
    expect(overview.checkout).toMatchObject({ available: true, priceCents: 8900, trialDays: 4 });
  });
});

describe("legal acceptance before the checkout (server-side)", () => {
  const legal = (status: { required: boolean; accepted: boolean } | "not_deployed") =>
    vi.fn(async (): Promise<{ required: boolean; accepted: boolean } | "not_deployed"> => status);

  it("creates the checkout for a teacher with the current acceptance", async () => {
    const d = deps({ legalAcceptance: legal({ required: true, accepted: true }) });
    await expect(startProCheckout(AUTH, "CARD", "https://bloom.example", d)).resolves.toEqual({
      url: "https://app.abacatepay.com/pay/bill_abc123xyz",
    });
    // asked for the session teacher, never for an id sent by the browser
    expect(d.legalAcceptance.mock.calls[0][0]).toBe(TEACHER);
  });

  it("refuses a teacher without the acceptance before claiming or creating anything", async () => {
    const d = deps({ legalAcceptance: legal({ required: true, accepted: false }) });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", d))).toBe(
      "CHECKOUT_LEGAL_ACCEPTANCE_REQUIRED",
    );
    expect(d.claimCheckout).not.toHaveBeenCalled();
    expect(d.createCheckout).not.toHaveBeenCalled();
    expect(d.registerCheckout).not.toHaveBeenCalled();
    expect(d.releaseClaim).not.toHaveBeenCalled();
    // trial eligibility is only READ in parallel with the other checks; nothing is reserved
    // also for super_admin/testers and in production
    const admin = prodDeps({
      identify: vi.fn(async () => ({ userId: TEACHER, isSuperAdmin: true })),
      legalAcceptance: legal({ required: true, accepted: false }),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", admin))).toBe(
      "CHECKOUT_LEGAL_ACCEPTANCE_REQUIRED",
    );
    expect(admin.createCheckout).not.toHaveBeenCalled();
  });

  it("lets an older account the database exempts subscribe without a new acceptance", async () => {
    const d = deps({ legalAcceptance: legal({ required: false, accepted: false }) });
    await expect(startProCheckout(AUTH, "CARD", "https://bloom.example", d)).resolves.toEqual({
      url: "https://app.abacatepay.com/pay/bill_abc123xyz",
    });
  });

  it("requires nothing without the legal migration, and fails closed on read errors", async () => {
    const missing = deps({ legalAcceptance: legal("not_deployed") });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", missing))).toBe("ok");
    const broken = deps({
      legalAcceptance: vi.fn(async () => {
        throw new CheckoutError("CHECKOUT_UNAVAILABLE");
      }),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", broken))).toBe(
      "CHECKOUT_UNAVAILABLE",
    );
    expect(broken.createCheckout).not.toHaveBeenCalled();
  });

  it("the overview explains the pending acceptance instead of offering the checkout", async () => {
    await expect(
      getBillingOverview(
        AUTH,
        deps({ legalAcceptance: legal({ required: true, accepted: false }) }),
      ),
    ).resolves.toMatchObject({ checkout: { available: false, reason: "legal_required" } });
    await expect(
      getBillingOverview(
        AUTH,
        deps({ legalAcceptance: legal({ required: false, accepted: false }) }),
      ),
    ).resolves.toMatchObject({ checkout: { available: true } });
  });

  it("maps the refusal to a clear message in pt and en", async () => {
    const { checkoutErrorKey } = await import("@/lib/billing/checkout-return");
    expect(checkoutErrorKey(new Error("CHECKOUT_LEGAL_ACCEPTANCE_REQUIRED"))).toBe(
      "billingCheckout.errors.legalRequired",
    );
    const { t } = await import("@/lib/i18n");
    for (const lang of ["pt", "en"] as const) {
      for (const key of [
        "billingCheckout.errors.legalRequired",
        "billingCheckout.states.legal_required",
      ]) {
        const text = t(key, lang);
        expect(text).not.toBe(key);
        expect(text).toMatch(/Termos de Uso|Terms of Use/);
      }
    }
  });
});

describe("temporary Supabase Auth failure during checkout", () => {
  it("classifies network, 429 and 5xx as temporary; invalid sessions are not", () => {
    expect(isTemporaryAuthFailure({ name: "AuthRetryableFetchError", status: 0 })).toBe(true);
    expect(isTemporaryAuthFailure({ status: 429 })).toBe(true);
    expect(isTemporaryAuthFailure({ status: 500 })).toBe(true);
    expect(isTemporaryAuthFailure({ status: 503 })).toBe(true);
    expect(isTemporaryAuthFailure({})).toBe(true);
    for (const status of [400, 401, 403, 404, 422])
      expect(isTemporaryAuthFailure({ name: "AuthApiError", status })).toBe(false);
    expect(isTemporaryAuthFailure(null)).toBe(false);
  });

  it("answers CHECKOUT_AUTH_UNAVAILABLE before claiming or creating anything", async () => {
    const d = deps({
      identify: vi.fn(async () => {
        throw new CheckoutError("CHECKOUT_AUTH_UNAVAILABLE");
      }),
    });
    await expect(startProCheckout(AUTH, "CARD", "https://bloom.example", d)).rejects.toMatchObject({
      code: "CHECKOUT_AUTH_UNAVAILABLE",
    });
    expect(d.claimCheckout).not.toHaveBeenCalled();
    expect(d.createCheckout).not.toHaveBeenCalled();
    expect(d.registerCheckout).not.toHaveBeenCalled();
    await expect(getBillingOverview(AUTH, d)).rejects.toMatchObject({
      code: "CHECKOUT_AUTH_UNAVAILABLE",
    });
  });
});

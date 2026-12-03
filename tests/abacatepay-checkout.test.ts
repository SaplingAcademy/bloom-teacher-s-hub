import { describe, expect, it, vi } from "vitest";
import {
  CheckoutError,
  buildSubscriptionCheckoutRequest,
  getCheckoutAvailability,
  parseCreatedCheckout,
  readCheckoutConfig,
  startProCheckout,
  type CheckoutConfig,
  type CheckoutDeps,
} from "@/lib/billing/abacatepay-checkout.server";
import {
  checkoutErrorKey,
  resolveCheckoutReturnState,
  RETURN_POLL_MAX_ATTEMPTS,
} from "@/lib/billing/checkout-return";

const TEACHER = "11111111-1111-4111-8111-111111111111";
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
    createCheckout: vi.fn(async () => created()),
    registerCheckout: vi.fn(async () => undefined),
    ...overrides,
  };
}
const AUTH = "Bearer sessao-do-professor";
const code = async (promise: Promise<unknown>) =>
  promise.then(
    () => "ok",
    (e: unknown) => (e as CheckoutError).code,
  );

describe("readCheckoutConfig", () => {
  it("accepts only a sandbox key and reports names of missing settings, never values", () => {
    expect(readCheckoutConfig(env).ok).toBe(true);
    const prod = readCheckoutConfig({ ...env, ABACATEPAY_API_KEY: "abc_prod_secreta" });
    expect(prod.ok).toBe(false);
    expect(JSON.stringify(prod)).not.toContain("abc_prod_secreta");
    const empty = readCheckoutConfig({});
    expect(empty.ok ? [] : empty.problems).toEqual(
      expect.arrayContaining([
        "BILLING_CHECKOUT_ENABLED",
        "ABACATEPAY_API_KEY",
        "ABACATEPAY_PIX_PRODUCT_ID",
        "ABACATEPAY_CARD_PRODUCT_ID",
        "SUPABASE_SERVICE_ROLE_KEY",
      ]),
    );
    expect(readCheckoutConfig({ ...env, ABACATEPAY_CARD_PRODUCT_ID: "prod_pix" }).ok).toBe(false);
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
    expect(parseCreatedCheckout(created(), "PIX")).toEqual({
      checkoutId: "bill_abc123xyz",
      url: "https://app.abacatepay.com/pay/bill_abc123xyz",
      amountCents: 7880,
      customerId: null,
    });
    expect(parseCreatedCheckout(created({ amount: 8900 }), "CARD").amountCents).toBe(8900);
  });
  it("refuses production, wrong price, foreign URLs and non-pending checkouts", () => {
    const fail = (body: unknown, m: "PIX" | "CARD" = "PIX") => {
      try {
        parseCreatedCheckout(body, m);
        return "ok";
      } catch (e) {
        return (e as CheckoutError).code;
      }
    };
    expect(fail(created({ devMode: false }))).toBe("CHECKOUT_UNAVAILABLE");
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
    d.createCheckout.mockImplementation(async () => (order.push("create"), created()));
    d.registerCheckout.mockImplementation(async () => void order.push("register"));
    await expect(startProCheckout(AUTH, "PIX", "https://bloom.example", d)).resolves.toEqual({
      url: "https://app.abacatepay.com/pay/bill_abc123xyz",
    });
    expect(order).toEqual(["create", "register"]);
    expect(d.createCheckout.mock.calls[0][0]).toMatchObject({
      items: [{ id: "prod_pix", quantity: 1 }],
    });
    expect(d.registerCheckout.mock.calls[0][0]).toMatchObject({
      teacherId: TEACHER,
      method: "PIX",
      checkout: { checkoutId: "bill_abc123xyz", amountCents: 7880 },
    });
  });

  it("requires a session and a tester; refuses invalid methods", async () => {
    expect(await code(startProCheckout(undefined, "PIX", null, deps()))).toBe(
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
    expect(await code(startProCheckout(AUTH, "PIX", "https://bloom.example", stranger))).toBe(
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

  it("stays off without configuration", async () => {
    const off = deps({ config: readCheckoutConfig({ ...env, BILLING_CHECKOUT_ENABLED: "false" }) });
    expect(await code(startProCheckout(AUTH, "PIX", "https://bloom.example", off))).toBe(
      "CHECKOUT_UNAVAILABLE",
    );
    expect(off.identify).not.toHaveBeenCalled();
  });

  it("preserves manual Pro and blocks a second paid subscription", async () => {
    const manual = deps({
      teacherAccess: vi.fn(async () => ({ source: "manual" as const, hasAccess: true })),
    });
    expect(await code(startProCheckout(AUTH, "PIX", "https://bloom.example", manual))).toBe(
      "CHECKOUT_ALREADY_PRO",
    );
    const paid = deps({
      teacherAccess: vi.fn(async () => ({ source: "paid" as const, hasAccess: true })),
    });
    expect(await code(startProCheckout(AUTH, "PIX", "https://bloom.example", paid))).toBe(
      "CHECKOUT_ALREADY_SUBSCRIBED",
    );
    expect(manual.createCheckout).not.toHaveBeenCalled();
    const lapsed = deps({
      teacherAccess: vi.fn(async () => ({ source: "paid" as const, hasAccess: false })),
    });
    expect(await code(startProCheckout(AUTH, "PIX", "https://bloom.example", lapsed))).toBe("ok");
  });

  it("never returns a URL that was not registered", async () => {
    const d = deps({
      registerCheckout: vi.fn(async () => {
        throw new CheckoutError("CHECKOUT_REGISTER_FAILED");
      }),
    });
    expect(await code(startProCheckout(AUTH, "PIX", "https://bloom.example", d))).toBe(
      "CHECKOUT_REGISTER_FAILED",
    );
    const prod = deps({ createCheckout: vi.fn(async () => created({ devMode: false })) });
    expect(await code(startProCheckout(AUTH, "PIX", "https://bloom.example", prod))).toBe(
      "CHECKOUT_UNAVAILABLE",
    );
    expect(prod.registerCheckout).not.toHaveBeenCalled();
  });
});

describe("availability and return page rules", () => {
  it("explains why the checkout is not offered", async () => {
    await expect(getCheckoutAvailability(AUTH, deps())).resolves.toMatchObject({
      available: true,
      prices: { PIX: 7880, CARD: 8900 },
    });
    await expect(
      getCheckoutAvailability(
        AUTH,
        deps({
          teacherAccess: vi.fn(async () => ({ source: "manual" as const, hasAccess: true })),
        }),
      ),
    ).resolves.toEqual({ available: false, reason: "already_pro" });
    await expect(
      getCheckoutAvailability(AUTH, deps({ config: { ok: false, problems: ["x"] } })),
    ).resolves.toEqual({ available: false, reason: "unavailable" });
  });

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

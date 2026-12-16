import { describe, expect, it, vi } from "vitest";

// Supabase client mock: getUser and has_role each take 60 ms and record when they started.
const calls: { name: string; at: number; args?: unknown }[] = [];
let userId = "11111111-1111-4111-8111-111111111111";
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => {
        calls.push({ name: "getUser", at: performance.now() });
        await new Promise((r) => setTimeout(r, 60));
        return userId
          ? { data: { user: { id: userId } }, error: null }
          : { data: { user: null }, error: { message: "bad" } };
      },
    },
    rpc: async (fn: string, args: unknown) => {
      calls.push({ name: fn, at: performance.now(), args });
      await new Promise((r) => setTimeout(r, 60));
      return { data: false, error: null };
    },
  }),
}));

import {
  CHECKOUT_CLAIM_RETRY_MS,
  CheckoutError,
  identifyFromBearer,
  readCheckoutConfig,
  serverTimingHeader,
  startProCheckout,
  unverifiedJwtSubject,
  type CheckoutClaim,
  type CheckoutConfig,
  type CheckoutDeps,
  type CheckoutTimings,
} from "@/lib/billing/abacatepay-checkout.server";
import { withCheckoutTimeout } from "@/lib/billing/checkout-return";

const A = "11111111-1111-4111-8111-111111111111";
const B = "55555555-5555-4555-8555-555555555555";
const config = (
  readCheckoutConfig({
    BILLING_CHECKOUT_ENABLED: "true",
    BILLING_CHECKOUT_PUBLIC: "true",
    ABACATEPAY_API_KEY: "abc_dev_teste",
    ABACATEPAY_PIX_PRODUCT_ID: "prod_pix",
    ABACATEPAY_CARD_PRODUCT_ID: "prod_card",
    ABACATEPAY_CARD_TRIAL_PRODUCT_ID: "prod_trial",
    SUPABASE_SERVICE_ROLE_KEY: "srv",
    VITE_SUPABASE_URL: "https://example.supabase.co",
    VITE_SUPABASE_PUBLISHABLE_KEY: "pub",
  }) as { ok: true; config: CheckoutConfig }
).config;
const jwt = (sub: string) =>
  `h.${Buffer.from(JSON.stringify({ sub, role: "authenticated" })).toString("base64url")}.s`;
const wait = <T>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const created = (id = "bill_perf") => ({
  data: {
    id,
    url: `https://app.abacatepay.com/pay/${id}`,
    amount: 8900,
    status: "PENDING",
    devMode: true,
    customerId: null,
  },
});

function deps(overrides: Partial<CheckoutDeps> = {}) {
  const reported: CheckoutTimings[] = [];
  const d = {
    config: { ok: true as const, config },
    now: () => new Date("2027-01-01T12:00:00Z"),
    reportTimings: (t: CheckoutTimings) => reported.push(t),
    identify: vi.fn(async (bearer: string) => ({
      userId: bearer === "tok-b" ? B : A,
      isSuperAdmin: false,
    })),
    legalAcceptance: vi.fn(() => wait(40, { required: true, accepted: true })),
    teacherAccess: vi.fn(() => wait(40, { source: "none" as const, hasAccess: false })),
    currentSubscription: vi.fn(() => wait(40, null)),
    trialEligible: vi.fn(() => wait(40, true)),
    claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => ({
      action: "create",
      lease: "22222222-2222-4222-8222-222222222222",
    })),
    // database contract of migration 20270105120000 (checked before any cancellation/creation)
    checkoutContract: vi.fn(async (): Promise<number | null> => 20270105),
    releaseClaim: vi.fn(async () => undefined),
    createCheckout: vi.fn(async () => created()),
    registerCheckout: vi.fn(async () => undefined),
    sleep: vi.fn(async () => undefined),
    setCancelRequest: vi.fn(async () => true),
    cancelAtProvider: vi.fn(async () => ({ ok: true as const })),
    ...overrides,
  };
  return { d, reported };
}
const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: unknown) => (e instanceof CheckoutError ? e.code : (e as Error).message),
  );

describe("checkout performance and safety", () => {
  it("normal checkout with the 4-day trial: the four checks run together, rules unchanged", async () => {
    const { d, reported } = deps();
    await expect(
      startProCheckout("Bearer tok-a", "CARD", "https://bloom.test", d),
    ).resolves.toEqual({
      url: "https://app.abacatepay.com/pay/bill_perf",
    });
    const body = d.createCheckout.mock.calls[0][0] as { items: { id: string }[] };
    expect(JSON.stringify(body)).toContain("prod_trial");
    expect(d.registerCheckout).toHaveBeenCalledTimes(1);
    const t = reported[0];
    expect(t.outcome).toBe("created");
    // 4 reads of 40 ms each: in parallel (~40 ms), not one after another (~160 ms)
    expect(t.checks).toBeLessThan(110);
  });

  it("checkout without trial (trial already used) uses the regular card product", async () => {
    const { d } = deps({ trialEligible: vi.fn(() => wait(5, false)) });
    await startProCheckout("Bearer tok-a", "CARD", "https://bloom.test", d);
    expect(JSON.stringify(d.createCheckout.mock.calls[0][0])).toContain("prod_card");
  });

  it("account without legal acceptance: refused before any claim or AbacatePay call", async () => {
    const { d, reported } = deps({
      legalAcceptance: vi.fn(() => wait(5, { required: true, accepted: false })),
    });
    expect(await code(startProCheckout("Bearer tok-a", "CARD", "https://bloom.test", d))).toBe(
      "CHECKOUT_LEGAL_ACCEPTANCE_REQUIRED",
    );
    expect(d.claimCheckout).not.toHaveBeenCalled();
    expect(d.createCheckout).not.toHaveBeenCalled();
    expect(reported[0].outcome).toBe("refused");
  });

  it("legal failure keeps precedence over other check results (same order as before)", async () => {
    const { d } = deps({
      legalAcceptance: vi.fn(() => wait(30, { required: true, accepted: false })),
      currentSubscription: vi.fn(() =>
        wait(1, {
          id: "x",
          providerSubscriptionId: "s",
          status: "trialing" as const,
          method: "CARD" as const,
          currentPeriodEnd: null,
          graceUntil: null,
          cancelRequestedAt: null,
        }),
      ),
    });
    expect(await code(startProCheckout("Bearer tok-a", "CARD", "https://bloom.test", d))).toBe(
      "CHECKOUT_LEGAL_ACCEPTANCE_REQUIRED",
    );
  });

  it("subscription already active or in trial: refused, nothing claimed", async () => {
    const { d } = deps({
      currentSubscription: vi.fn(() =>
        wait(5, {
          id: "x",
          providerSubscriptionId: "s",
          status: "trialing" as const,
          method: "CARD" as const,
          currentPeriodEnd: null,
          graceUntil: null,
          cancelRequestedAt: null,
        }),
      ),
    });
    expect(await code(startProCheckout("Bearer tok-a", "CARD", "https://bloom.test", d))).toBe(
      "CHECKOUT_ALREADY_SUBSCRIBED",
    );
    expect(d.claimCheckout).not.toHaveBeenCalled();
  });

  it("existing pending checkout: reused immediately, no new AbacatePay call", async () => {
    const { d, reported } = deps({
      claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => ({
        action: "reuse",
        url: "https://app.abacatepay.com/pay/bill_old",
      })),
    });
    expect(await startProCheckout("Bearer tok-a", "CARD", "https://bloom.test", d)).toEqual({
      url: "https://app.abacatepay.com/pay/bill_old",
    });
    expect(d.createCheckout).not.toHaveBeenCalled();
    expect(reported[0].outcome).toBe("reused");
    expect(reported[0].provider).toBe(0);
  });

  it("duplicate request while another is creating: waits on the DB lock and reuses its checkout", async () => {
    let n = 0;
    const { d, reported } = deps({
      claimCheckout: vi.fn(async (): Promise<CheckoutClaim> =>
        ++n < 3
          ? { action: "busy" }
          : { action: "reuse", url: "https://app.abacatepay.com/pay/bill_first" },
      ),
    });
    expect(await startProCheckout("Bearer tok-a", "CARD", "https://bloom.test", d)).toEqual({
      url: "https://app.abacatepay.com/pay/bill_first",
    });
    expect(d.sleep).toHaveBeenCalledWith(CHECKOUT_CLAIM_RETRY_MS);
    expect(CHECKOUT_CLAIM_RETRY_MS).toBe(250);
    expect(reported[0].claimRetries).toBe(2);
    expect(d.createCheckout).not.toHaveBeenCalled();
  });

  it("AbacatePay error: reservation released, clear error code", async () => {
    const { d, reported } = deps({
      createCheckout: vi.fn(async () =>
        Promise.reject(new CheckoutError("CHECKOUT_PROVIDER_ERROR")),
      ),
    });
    expect(await code(startProCheckout("Bearer tok-a", "CARD", "https://bloom.test", d))).toBe(
      "CHECKOUT_PROVIDER_ERROR",
    );
    expect(d.releaseClaim).toHaveBeenCalledTimes(1);
    expect(d.registerCheckout).not.toHaveBeenCalled();
    expect(reported[0].outcome).toBe("failed");
  });

  it("AbacatePay timeout: reservation released, nothing registered", async () => {
    const timeout = Object.assign(new Error("The operation was aborted due to timeout"), {
      name: "TimeoutError",
    });
    const { d } = deps({ createCheckout: vi.fn(async () => Promise.reject(timeout)) });
    expect(await code(startProCheckout("Bearer tok-a", "CARD", "https://bloom.test", d))).toContain(
      "timeout",
    );
    expect(d.releaseClaim).toHaveBeenCalledTimes(1);
    expect(d.registerCheckout).not.toHaveBeenCalled();
  });

  it("different teachers at the same time: each claims and registers only their own checkout", async () => {
    const { d } = deps({
      createCheckout: vi.fn(async (body: unknown) =>
        created(JSON.stringify(body).includes(A) ? "bill_teacher_a" : "bill_teacher_b"),
      ),
    });
    const [ra, rb] = await Promise.all([
      startProCheckout("Bearer tok-a", "CARD", "https://bloom.test", d),
      startProCheckout("Bearer tok-b", "CARD", "https://bloom.test", d),
    ]);
    expect(ra.url).not.toBe(rb.url);
    const claimed = d.claimCheckout.mock.calls
      .map((c) => (c[0] as { teacherId: string }).teacherId)
      .sort();
    expect(claimed).toEqual([A, B].sort());
    const registered = d.registerCheckout.mock.calls
      .map((c) => (c[0] as { teacherId: string }).teacherId)
      .sort();
    expect(registered).toEqual([A, B].sort());
    for (const call of d.registerCheckout.mock.calls) {
      const input = call[0] as { teacherId: string; checkout: { url: string } };
      expect(input.checkout.url).toBe(input.teacherId === A ? ra.url : rb.url);
    }
  });

  it("timings carry durations only (no ids, tokens or URLs)", async () => {
    const { d, reported } = deps();
    await startProCheckout("Bearer tok-a", "CARD", "https://bloom.test", d);
    const text = JSON.stringify(reported[0]) + serverTimingHeader(reported[0]);
    expect(text).not.toContain(A);
    expect(text).not.toContain("tok-a");
    expect(text).not.toContain("abacatepay");
    expect(Object.keys(reported[0]).sort()).toEqual(
      [
        "auth",
        "checks",
        "claim",
        "claimRetries",
        "cold",
        "outcome",
        "provider",
        "register",
        "total",
      ].sort(),
    );
  });

  it("identification: getUser and has_role run together; role used only for the confirmed user", async () => {
    calls.length = 0;
    userId = A;
    const t0 = performance.now();
    expect(await identifyFromBearer(jwt(A), config)).toEqual({ userId: A, isSuperAdmin: false });
    expect(performance.now() - t0).toBeLessThan(110); // one round trip, not two
    expect(Math.abs(calls[0].at - calls[1].at)).toBeLessThan(20);
    // token whose sub differs from the confirmed user: has_role is asked again for the real id
    calls.length = 0;
    expect(await identifyFromBearer(jwt(B), config)).toEqual({ userId: A, isSuperAdmin: false });
    expect(
      calls
        .filter((c) => c.name === "has_role")
        .map((c) => (c.args as { _user_id: string })._user_id),
    ).toEqual([B, A]);
    // invalid session: nothing
    userId = "";
    expect(await identifyFromBearer(jwt(A), config)).toBeNull();
    userId = A;
    expect(unverifiedJwtSubject("not-a-jwt")).toBeNull();
    expect(unverifiedJwtSubject(jwt(A))).toBe(A);
  });

  it("browser timeout: clear error, later answers ignored", async () => {
    await expect(withCheckoutTimeout(new Promise(() => undefined), 20)).rejects.toThrow(
      "CHECKOUT_TIMEOUT",
    );
    await expect(withCheckoutTimeout(Promise.resolve(1), 20)).resolves.toBe(1);
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  CHECKOUT_CLAIM_RETRIES,
  buildSubscriptionCheckoutRequest,
  getBillingOverview,
  parseSwitchClaim,
  readCheckoutConfig,
  startPixSwitch,
  startProCheckout,
  type CheckoutConfig,
  type CheckoutDeps,
  type CheckoutError,
  type CurrentSubscription,
  type SwitchClaim,
} from "@/lib/billing/abacatepay-checkout.server";
import {
  PIX_SWITCH_MIN_HOURS_BEFORE_CHARGE,
  firstChargeAt,
  parsePaymentPreference,
  pixSwitchView,
  shouldAskPreference,
  trialEndReminder,
  trialReminderMarker,
} from "@/lib/billing/payment-switch";
import { checkoutErrorKey } from "@/lib/billing/checkout-return";

/**
 * Card → Pix Automático switch during the card trial (server + pure rules). The database part
 * (claim, webhook confirmation, duplicates, cancellation queue) is covered by
 * tests/sql/billing_pix_switch.run.sh on a disposable Postgres. No AbacatePay call is made here.
 */
const TEACHER = "11111111-1111-4111-8111-111111111111";
const LEASE = "22222222-2222-4222-8222-222222222222";
const CARD_ROW = "44444444-4444-4444-8444-444444444444";
const NOW = new Date("2027-01-01T12:00:00Z");
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

const env = {
  BILLING_CHECKOUT_ENABLED: "true",
  ABACATEPAY_API_KEY: "abc_dev_chave_de_teste",
  ABACATEPAY_PIX_PRODUCT_ID: "prod_pix",
  ABACATEPAY_CARD_PRODUCT_ID: "prod_card",
  ABACATEPAY_CARD_TRIAL_PRODUCT_ID: "prod_card_trial",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-de-teste",
  VITE_SUPABASE_URL: "https://example.supabase.co",
  VITE_SUPABASE_PUBLISHABLE_KEY: "publishable-de-teste",
  BILLING_CHECKOUT_TESTER_IDS: TEACHER,
  BILLING_PIX_SWITCH_ENABLED: "true",
};
const cfg = (e: Record<string, string | undefined>) =>
  (readCheckoutConfig(e) as { ok: true; config: CheckoutConfig }).config;

/** Card trial confirmed by the webhook, nothing charged; first charge `hours` from NOW. */
const cardTrial = (hours = 60, overrides: Partial<CurrentSubscription> = {}): CurrentSubscription => ({
  id: CARD_ROW,
  providerSubscriptionId: "subs_card",
  status: "trialing",
  method: "CARD",
  currentPeriodEnd: null,
  graceUntil: null,
  cancelRequestedAt: null,
  trialEndsAt: iso(NOW.getTime() + hours * HOUR),
  nextChargeAt: iso(NOW.getTime() + hours * HOUR),
  activatedAt: null,
  ...overrides,
});

const pixCheckout = {
  data: {
    id: "bill_pixswitch01",
    url: "https://app.abacatepay.com/pay/bill_pixswitch01",
    amount: 7880,
    status: "PENDING",
    devMode: true,
    customerId: "cust_1",
  },
};

function deps(overrides: Partial<CheckoutDeps> = {}) {
  return {
    config: { ok: true as const, config: cfg(env) },
    now: () => NOW,
    identify: vi.fn(async () => ({ userId: TEACHER, isSuperAdmin: false })),
    teacherAccess: vi.fn(async () => ({ source: "paid" as const, hasAccess: true })),
    legalAcceptance: vi.fn(
      async (): Promise<{ required: boolean; accepted: boolean } | "not_deployed"> =>
        "not_deployed",
    ),
    createCheckout: vi.fn(async () => pixCheckout),
    registerCheckout: vi.fn(async () => undefined),
    claimCheckout: vi.fn(async () => ({ action: "already_subscribed" as const })),
    releaseClaim: vi.fn(async () => undefined),
    sleep: vi.fn(async () => undefined),
    trialEligible: vi.fn(async () => false),
    currentSubscription: vi.fn(async (): Promise<CurrentSubscription | null> => cardTrial()),
    setCancelRequest: vi.fn(async () => true),
    cancelAtProvider: vi.fn(async () => ({ ok: true as const })),
    claimMethodSwitch: vi.fn(
      async (): Promise<SwitchClaim> => ({
        action: "create",
        lease: LEASE,
        fromSubscriptionId: CARD_ROW,
      }),
    ),
    registerSwitchCheckout: vi.fn(async () => undefined),
    ...overrides,
  };
}
const AUTH = "Bearer sessao";
const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: unknown) => (e as CheckoutError).code,
  );

describe("pure rules (payment-switch.ts)", () => {
  const view = (sub: CurrentSubscription | null, enabled = true, now = NOW) =>
    pixSwitchView(sub, now, { enabled, trialDays: 4 });

  it("unpaid card trial more than 24 h before the first charge: available, with the real date", () => {
    const v = view(cardTrial(60));
    expect(v.status).toBe("available");
    expect(v.firstChargeAt).toBe(iso(NOW.getTime() + 60 * HOUR));
    expect(v.switchDeadline).toBe(iso(NOW.getTime() + (60 - PIX_SWITCH_MIN_HOURS_BEFORE_CHARGE) * HOUR));
  });

  it("less than 24 h before the first charge: too late (never offered)", () => {
    expect(view(cardTrial(23)).status).toBe("too_late");
    expect(view(cardTrial(24)).status).toBe("too_late");
  });

  it("switch disabled on the server: only the charge date, no offer", () => {
    expect(view(cardTrial(60), false).status).toBe("unavailable");
    expect(view(cardTrial(60), false).firstChargeAt).not.toBeNull();
  });

  it("nothing for paid, Pix, cancelled, already charged or expired subscriptions", () => {
    expect(view(null).status).toBe("none");
    expect(view(cardTrial(60, { method: "PIX" })).status).toBe("none");
    expect(view(cardTrial(60, { status: "active" })).status).toBe("none");
    expect(view(cardTrial(60, { activatedAt: iso(NOW.getTime()) })).status).toBe("none");
    expect(view(cardTrial(60, { cancelRequestedAt: iso(NOW.getTime()) })).status).toBe("none");
    expect(view(cardTrial(-1)).status).toBe("none");
    expect(view(cardTrial(60, { providerSubscriptionId: null })).status).toBe("none");
  });

  it("first charge = AbacatePay nextChargeAt, else the trial end; deadline uses the earliest", () => {
    const sub = cardTrial(60, { nextChargeAt: iso(NOW.getTime() + 30 * HOUR) });
    expect(firstChargeAt(sub)).toBe(iso(NOW.getTime() + 30 * HOUR));
    expect(view(sub).switchDeadline).toBe(iso(NOW.getTime() + 6 * HOUR));
    expect(firstChargeAt(cardTrial(60, { nextChargeAt: null }))).toBe(iso(NOW.getTime() + 60 * HOUR));
  });

  it("trial days 1, 2, 3 and 4 from the webhook-confirmed trial end", () => {
    // 4-day trial ending in 90 h → day 1; 49 h → day 2; 47 h → day 3; 10 h → day 4
    expect(view(cardTrial(90)).trialDay).toBe(1);
    expect(view(cardTrial(49)).trialDay).toBe(2);
    expect(view(cardTrial(47)).trialDay).toBe(3);
    expect(view(cardTrial(10)).trialDay).toBe(4);
    expect(view(cardTrial(10)).trialDays).toBe(4);
  });

  it("the switch window always closes before day 4 (24 h safety margin on a 4-day trial)", () => {
    for (const hours of [23.9, 12, 1]) expect(view(cardTrial(hours)).status).toBe("too_late");
    expect(view(cardTrial(24.5)).status).toBe("available"); // still day 3
    expect(view(cardTrial(24.5)).trialDay).toBe(3);
  });
});

describe("startPixSwitch (server)", () => {
  it("creates ONE Pix checkout without trial, tied to the card trial, never touching the card", async () => {
    const d = deps();
    expect(await startPixSwitch(AUTH, "https://bloom.test", d)).toEqual({
      url: pixCheckout.data.url,
    });
    const body = (d.createCheckout.mock.calls[0] as unknown[])[0] as ReturnType<
      typeof buildSubscriptionCheckoutRequest
    >;
    expect(body.methods).toEqual(["PIX"]);
    expect(body.items).toEqual([{ id: "prod_pix", quantity: 1 }]);
    expect(body.externalId).toMatch(new RegExp(`^bloom-pro-${TEACHER}-pix-switch-\\d+$`));
    expect(body.metadata).toMatchObject({ bloom_method: "PIX", bloom_trial: false, bloom_switch: true });
    expect("retryPolicy" in body).toBe(false);
    expect(d.registerSwitchCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ teacherId: TEACHER, fromSubscriptionId: CARD_ROW, lease: LEASE }),
      expect.anything(),
    );
    expect(d.cancelAtProvider).not.toHaveBeenCalled();
    expect(d.setCancelRequest).not.toHaveBeenCalled();
    expect(d.registerCheckout).not.toHaveBeenCalled();
  });

  it("repeated click / other tab: the same pending Pix checkout", async () => {
    const d = deps({
      claimMethodSwitch: vi.fn(async (): Promise<SwitchClaim> => ({
        action: "reuse",
        checkoutId: "bill_pixswitch01",
        url: "https://app.abacatepay.com/pay/bill_pixswitch01",
      })),
    });
    expect((await startPixSwitch(AUTH, "https://bloom.test", d)).url).toBe(pixCheckout.data.url);
    expect(d.createCheckout).not.toHaveBeenCalled();
  });

  it("concurrent request still creating: waits, then asks to retry", async () => {
    const d = deps({ claimMethodSwitch: vi.fn(async (): Promise<SwitchClaim> => ({ action: "busy" })) });
    expect(await code(startPixSwitch(AUTH, "https://bloom.test", d))).toBe("CHECKOUT_IN_PROGRESS");
    expect(d.claimMethodSwitch).toHaveBeenCalledTimes(CHECKOUT_CLAIM_RETRIES + 1);
    expect(d.createCheckout).not.toHaveBeenCalled();
  });

  it("off unless BILLING_PIX_SWITCH_ENABLED=true (and the checkout gate)", async () => {
    const off = deps({ config: { ok: true, config: cfg({ ...env, BILLING_PIX_SWITCH_ENABLED: undefined }) } });
    expect(await code(startPixSwitch(AUTH, "https://bloom.test", off))).toBe("SWITCH_UNAVAILABLE");
    const notTester = deps({ identify: vi.fn(async () => ({ userId: LEASE, isSuperAdmin: false })) });
    expect(await code(startPixSwitch(AUTH, "https://bloom.test", notTester))).toBe("SWITCH_UNAVAILABLE");
    expect(off.claimMethodSwitch).not.toHaveBeenCalled();
  });

  it("near the first charge, after a charge, after a cancellation: refused before any claim", async () => {
    for (const [sub, expected] of [
      [cardTrial(20), "SWITCH_TOO_LATE"],
      [cardTrial(60, { activatedAt: NOW.toISOString(), status: "active" }), "SWITCH_NOT_ELIGIBLE"],
      [cardTrial(60, { cancelRequestedAt: NOW.toISOString() }), "SWITCH_NOT_ELIGIBLE"],
      [null, "SWITCH_NOT_ELIGIBLE"],
    ] as const) {
      const d = deps({ currentSubscription: vi.fn(async () => sub) });
      expect(await code(startPixSwitch(AUTH, "https://bloom.test", d))).toBe(expected);
      expect(d.claimMethodSwitch).not.toHaveBeenCalled();
      expect(d.createCheckout).not.toHaveBeenCalled();
    }
  });

  it("the database has the last word (too late / another subscription / migration missing)", async () => {
    for (const [claim, expected] of [
      [{ action: "not_eligible", reason: "too_late" }, "SWITCH_TOO_LATE"],
      [{ action: "not_eligible", reason: "other_subscription" }, "SWITCH_NOT_ELIGIBLE"],
      [{ action: "legacy" }, "SWITCH_UNAVAILABLE"],
    ] as const) {
      const d = deps({ claimMethodSwitch: vi.fn(async () => claim as SwitchClaim) });
      expect(await code(startPixSwitch(AUTH, "https://bloom.test", d))).toBe(expected);
      expect(d.createCheckout).not.toHaveBeenCalled();
    }
  });

  it("checkout failure: reservation released, nothing registered, card untouched", async () => {
    const d = deps({ createCheckout: vi.fn(async () => Promise.reject(new Error("down"))) });
    await expect(startPixSwitch(AUTH, "https://bloom.test", d)).rejects.toThrow("down");
    expect(d.releaseClaim).toHaveBeenCalledWith({ teacherId: TEACHER, lease: LEASE }, expect.anything());
    expect(d.registerSwitchCheckout).not.toHaveBeenCalled();
    expect(d.cancelAtProvider).not.toHaveBeenCalled();
  });

  it("wrong amount or environment from the provider: never registered", async () => {
    const wrongPrice = deps({ createCheckout: vi.fn(async () => ({ data: { ...pixCheckout.data, amount: 8900 } })) });
    expect(await code(startPixSwitch(AUTH, "https://bloom.test", wrongPrice))).toBe("CHECKOUT_PRICE_MISMATCH");
    const prodCheckout = deps({ createCheckout: vi.fn(async () => ({ data: { ...pixCheckout.data, devMode: false } })) });
    expect(await code(startPixSwitch(AUTH, "https://bloom.test", prodCheckout))).toBe("CHECKOUT_UNAVAILABLE");
    expect(wrongPrice.registerSwitchCheckout).not.toHaveBeenCalled();
  });

  it("legal acceptance still owed: no switch checkout", async () => {
    const d = deps({ legalAcceptance: vi.fn(async () => ({ required: true, accepted: false })) });
    expect(await code(startPixSwitch(AUTH, "https://bloom.test", d))).toBe("CHECKOUT_LEGAL_ACCEPTANCE_REQUIRED");
  });

  it("the normal checkout stays card only and refused during the trial", async () => {
    expect(await code(startProCheckout(AUTH, "PIX", null, deps()))).toBe("CHECKOUT_INVALID_METHOD");
    expect(await code(startProCheckout(AUTH, "CARD", null, deps()))).toBe("CHECKOUT_ALREADY_SUBSCRIBED");
  });

  it("claim parsing is strict", () => {
    expect(() => parseSwitchClaim({ action: "create", lease: "x" })).toThrow();
    expect(() =>
      parseSwitchClaim({ action: "reuse", checkout_id: "bill_1", url: "https://evil.example.com/p" }),
    ).toThrow();
    expect(parseSwitchClaim({ action: "not_eligible", reason: "weird" })).toEqual({
      action: "not_eligible",
      reason: "no_card_trial",
    });
  });

  it("error codes have messages", () => {
    for (const c of ["SWITCH_UNAVAILABLE", "SWITCH_NOT_ELIGIBLE", "SWITCH_TOO_LATE"])
      expect(checkoutErrorKey(new Error(c))).toBe(`billingSwitch.errors.${c}`);
  });
});

describe("overview", () => {
  it("card trial: real first-charge date and the switch offer", async () => {
    const o = await getBillingOverview(AUTH, deps());
    expect(o.paymentSwitch).toMatchObject({
      status: "available",
      firstChargeAt: iso(NOW.getTime() + 60 * HOUR),
      pixPriceCents: 7880,
      cardPriceCents: 8900,
    });
  });

  it("switch flag off: date only", async () => {
    const o = await getBillingOverview(
      AUTH,
      deps({ config: { ok: true, config: cfg({ ...env, BILLING_PIX_SWITCH_ENABLED: "false" }) } }),
    );
    expect(o.paymentSwitch.status).toBe("unavailable");
    expect(o.paymentSwitch.firstChargeAt).not.toBeNull();
  });

  it("no subscription / paid Pix: nothing", async () => {
    expect((await getBillingOverview(AUTH, deps({ currentSubscription: vi.fn(async () => null) }))).paymentSwitch.status).toBe("none");
    const pix = cardTrial(60, { method: "PIX", status: "active", activatedAt: NOW.toISOString(), currentPeriodEnd: iso(NOW.getTime() + 600 * HOUR) });
    expect((await getBillingOverview(AUTH, deps({ currentSubscription: vi.fn(async () => pix) }))).paymentSwitch.status).toBe("none");
  });
});

describe("early payment preference and last-day reminder (pure rules)", () => {
  const view = (hours: number, enabled = true) =>
    pixSwitchView(cardTrial(hours), NOW, { enabled, trialDays: 4 });

  it("asked once on days 1, 2 and 3 while nothing is saved; never on day 4", () => {
    expect(shouldAskPreference(view(90), null)).toBe(true);
    expect(shouldAskPreference(view(49), null)).toBe(true);
    expect(shouldAskPreference(view(47), null)).toBe(true);
    expect(shouldAskPreference(view(47, false), null)).toBe(true); // preference works even with the switch off
    expect(shouldAskPreference(view(10), null)).toBe(false);
    expect(shouldAskPreference(view(47), "CARD")).toBe(false);
    expect(shouldAskPreference(view(47), "PIX")).toBe(false);
  });

  it("not asked for paid subscriptions, expired trials or after a cancellation", () => {
    const none = pixSwitchView(null, NOW, { enabled: true, trialDays: 4 });
    expect(shouldAskPreference(none, null)).toBe(false);
    expect(shouldAskPreference(pixSwitchView(cardTrial(-1), NOW, { enabled: true, trialDays: 4 }), null)).toBe(false);
    expect(shouldAskPreference(pixSwitchView(cardTrial(60, { status: "active", activatedAt: NOW.toISOString() }), NOW, { enabled: true, trialDays: 4 }), null)).toBe(false);
  });

  it("reminder only on the last day, by preference", () => {
    const r = (trialDay: number, preference: "CARD" | "PIX" | null, switchStatus: "available" | "too_late" | "unavailable" | null = "too_late") =>
      trialEndReminder({ trialDay, trialDays: 4, preference, switchStatus });
    for (const day of [1, 2, 3]) expect(r(day, "CARD")).toBeNull();
    expect(r(4, "CARD")).toBe("card");
    expect(r(4, null)).toBe("none_chosen");
    expect(r(4, "PIX", "too_late")).toBe("pix_too_late");
    expect(r(4, "PIX", "unavailable")).toBe("pix_too_late");
    expect(r(4, "PIX", null)).toBe("pix_too_late"); // unknown → never an impossible action
    expect(r(4, "PIX", "available")).toBe("pix_switch");
    expect(trialEndReminder({ trialDay: null, trialDays: null, preference: "PIX", switchStatus: "available" })).toBeNull();
  });

  it("new login → new marker (shown again); same session → same marker", () => {
    const end = "2027-01-02T10:00:00.000Z";
    expect(trialReminderMarker("2027-01-01T08:00:00Z", end)).toBe(trialReminderMarker("2027-01-01T08:00:00Z", end));
    expect(trialReminderMarker("2027-01-01T08:00:00Z", end)).not.toBe(trialReminderMarker("2027-01-01T20:00:00Z", end));
  });

  it("only card or Pix are valid preferences", () => {
    expect(parsePaymentPreference("CARD")).toBe("CARD");
    expect(parsePaymentPreference("PIX")).toBe("PIX");
    expect(parsePaymentPreference("BOLETO")).toBeNull();
    expect(parsePaymentPreference(null)).toBeNull();
  });
});

describe("overview hides the flow for manual Pro", () => {
  it("manual Pro, super_admin or an unreadable access: nothing", async () => {
    const manual = deps({ teacherAccess: vi.fn(async () => ({ source: "manual" as const, hasAccess: true })) });
    expect((await getBillingOverview(AUTH, manual)).paymentSwitch.status).toBe("none");
    const admin = deps({ identify: vi.fn(async () => ({ userId: TEACHER, isSuperAdmin: true })) });
    expect((await getBillingOverview(AUTH, admin)).paymentSwitch.status).toBe("none");
    const broken = deps({ teacherAccess: vi.fn(async () => Promise.reject(new Error("db"))) });
    expect((await getBillingOverview(AUTH, broken)).paymentSwitch.status).toBe("none");
  });
});

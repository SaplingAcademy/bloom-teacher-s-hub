import { describe, expect, it, vi } from "vitest";
import {
  getBillingOverview,
  readCheckoutConfig,
  startProCheckout,
  type CheckoutClaim,
  type CheckoutConfig,
  type CheckoutDeps,
  type CheckoutError,
  type CurrentSubscription,
} from "@/lib/billing/abacatepay-checkout.server";
import { checkoutErrorKey } from "@/lib/billing/checkout-return";
import type { GatewaySubscription } from "@/lib/billing/reconcile";
import {
  decideRegularization,
  isEndedUnpaidTrial,
  PAYMENT_PROCESSING_WINDOW_MS,
  regularizationCancelEvent,
  type RegularizationRow,
} from "@/lib/billing/regularization";
import { subscriptionLineKey, subscriptionStatusKey } from "@/lib/billing/subscription-view";
import { uiTranslations } from "@/lib/i18n-ui";

const TEACHER = "11111111-1111-4111-8111-111111111111";
const LEASE = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2027-01-10T12:00:00Z");
const TRIAL_END = "2027-01-08T12:00:00.000Z"; // ended 2 days ago
const config = (
  readCheckoutConfig({
    BILLING_CHECKOUT_ENABLED: "true",
    ABACATEPAY_API_KEY: "abc_dev_chave_de_teste",
    ABACATEPAY_PIX_PRODUCT_ID: "prod_pix",
    ABACATEPAY_CARD_PRODUCT_ID: "prod_card",
    ABACATEPAY_CARD_TRIAL_PRODUCT_ID: "prod_trial",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-de-teste",
    VITE_SUPABASE_URL: "https://example.supabase.co",
    VITE_SUPABASE_PUBLISHABLE_KEY: "publishable-de-teste",
    BILLING_CHECKOUT_TESTER_IDS: TEACHER,
  }) as { ok: true; config: CheckoutConfig }
).config;

const endedTrial = (overrides: Partial<CurrentSubscription> = {}): CurrentSubscription => ({
  id: "44444444-4444-4444-8444-444444444444",
  providerSubscriptionId: "subs_trial",
  providerCheckoutId: "bill_trial",
  status: "trialing",
  method: "CARD",
  currentPeriodEnd: null,
  graceUntil: null,
  cancelRequestedAt: null,
  trialEndsAt: TRIAL_END,
  activatedAt: null,
  lastPaymentFailedAt: null,
  ...overrides,
});
const gw = (overrides: Partial<GatewaySubscription> = {}): GatewaySubscription => ({
  id: "subs_trial",
  status: "ACTIVE",
  devMode: true,
  checkoutId: "bill_trial",
  method: "CARD",
  amountCents: 8900,
  trialEndsAt: TRIAL_END,
  periodStart: null,
  periodEnd: TRIAL_END,
  nextChargeAt: TRIAL_END,
  canceledAt: null,
  cancelPolicy: null,
  cancelledDueTo: null,
  updatedAt: "2027-01-08T12:00:00.000Z",
  ...overrides,
});
const cancelledGw = (overrides: Partial<GatewaySubscription> = {}) =>
  gw({
    status: "CANCELLED",
    canceledAt: "2027-01-10T11:59:00.000Z",
    cancelPolicy: "NOW",
    ...overrides,
  });

const created = (method: "PIX" | "CARD") => ({
  data: {
    id: "bill_new",
    url: "https://app.abacatepay.com/pay/bill_new",
    amount: method === "PIX" ? 7880 : 8900,
    status: "PENDING",
    devMode: true,
    customerId: null,
  },
});

function deps(overrides: Partial<CheckoutDeps> = {}, order: string[] = []) {
  return {
    config: { ok: true as const, config },
    now: () => NOW,
    identify: vi.fn(async () => ({ userId: TEACHER, isSuperAdmin: false })),
    teacherAccess: vi.fn(async () => ({ source: "paid" as const, hasAccess: false })),
    legalAcceptance: vi.fn(async () => ({ required: true, accepted: true })),
    createCheckout: vi.fn(async (body: { items: { id: string }[] }) => {
      order.push("create");
      return created(body.items[0].id === "prod_pix" ? "PIX" : "CARD");
    }),
    registerCheckout: vi.fn(async () => {
      order.push("register");
    }),
    claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => {
      order.push("claim");
      return { action: "create", lease: LEASE };
    }),
    releaseClaim: vi.fn(async () => undefined),
    sleep: vi.fn(async () => undefined),
    trialEligible: vi.fn(async () => false),
    currentSubscription: vi.fn(async (): Promise<CurrentSubscription | null> => endedTrial()),
    setCancelRequest: vi.fn(async () => true),
    cancelAtProvider: vi.fn(async () => {
      order.push("cancel");
      return { ok: true as const };
    }),
    gatewaySubscription: vi.fn(async (): Promise<GatewaySubscription | "not_found"> => {
      order.push("read");
      return gw();
    }),
    applyRegularizationEvent: vi.fn(async () => {
      order.push("sync");
      return { outcome: "cancelled" };
    }),
    reportTimings: () => undefined,
    ...overrides,
  };
}
const AUTH = "Bearer sessao";
const code = (promise: Promise<unknown>) =>
  promise.then(
    () => "ok",
    (e: unknown) => (e as CheckoutError).code,
  );
const regularize = (method: "PIX" | "CARD", d: ReturnType<typeof deps>, confirmCancel = false) =>
  startProCheckout(AUTH, method, "https://bloom.example", d, { regularize: true, confirmCancel });

const row = (overrides: Partial<RegularizationRow> = {}): RegularizationRow => ({
  status: "trialing",
  activatedAt: null,
  trialEndsAt: TRIAL_END,
  lastPaymentFailedAt: null,
  providerSubscriptionId: "subs_trial",
  providerCheckoutId: "bill_trial",
  ...overrides,
});

describe("regularization decision (pure)", () => {
  it("applies only to a trial that ended without any confirmed payment", () => {
    expect(isEndedUnpaidTrial(row(), NOW)).toBe(true);
    expect(isEndedUnpaidTrial(row({ status: "cancelled" }), NOW)).toBe(true);
    expect(isEndedUnpaidTrial(row({ trialEndsAt: "2027-01-11T00:00:00Z" }), NOW)).toBe(false);
    expect(isEndedUnpaidTrial(row({ activatedAt: "2027-01-08T12:00:00Z" }), NOW)).toBe(false);
    expect(isEndedUnpaidTrial(row({ status: "active" }), NOW)).toBe(false);
    expect(isEndedUnpaidTrial(row({ trialEndsAt: null }), NOW)).toBe(false);
  });

  it("reads the real AbacatePay state", () => {
    expect(decideRegularization(row(), cancelledGw(), true, NOW)).toBe("ready");
    // a paid cycle after the trial: the payment exists, never a second subscription
    expect(
      decideRegularization(row(), gw({ periodEnd: "2027-02-08T12:00:00Z" }), true, NOW),
    ).toBe("payment_confirmed");
    // failure seen, a later retry scheduled, or the window passed: overdue
    expect(decideRegularization(row({ lastPaymentFailedAt: TRIAL_END }), gw(), true, NOW)).toBe(
      "needs_cancel",
    );
    expect(
      decideRegularization(row(), gw({ nextChargeAt: "2027-01-11T12:00:00Z" }), true, NOW),
    ).toBe("needs_cancel");
    expect(decideRegularization(row(), gw(), true, NOW)).toBe("needs_cancel");
    // right after the trial, no failure seen: the first charge may be processing
    const justEnded = new Date(Date.parse(TRIAL_END) + PAYMENT_PROCESSING_WINDOW_MS - 60_000);
    expect(decideRegularization(row(), gw(), true, justEnded)).toBe("processing");
  });

  it("fails closed on anything it cannot trust", () => {
    expect(decideRegularization(row(), "error", true, NOW)).toBe("unavailable");
    expect(decideRegularization(row(), "not_found", true, NOW)).toBe("unavailable");
    expect(decideRegularization(row(), gw({ devMode: false }), true, NOW)).toBe("unavailable");
    expect(decideRegularization(row(), gw({ id: "subs_other" }), true, NOW)).toBe("unavailable");
    expect(decideRegularization(row(), gw({ checkoutId: "bill_other" }), true, NOW)).toBe(
      "unavailable",
    );
    expect(decideRegularization(row(), gw({ status: "UNKNOWN" }), true, NOW)).toBe("unavailable");
    expect(decideRegularization(row({ providerSubscriptionId: null }), gw(), true, NOW)).toBe(
      "unavailable",
    );
    expect(
      decideRegularization(row({ trialEndsAt: "2027-01-11T00:00:00Z" }), cancelledGw(), true, NOW),
    ).toBe("unavailable");
  });

  it("records the gateway's cancellation as a deterministic event without any paid period", () => {
    const event = regularizationCancelEvent(row(), cancelledGw(), true, NOW)!;
    expect(event).toMatchObject({
      event_id: "regularize:cancelled:subs_trial:2027-01-10T11:59:00.000Z",
      event_type: "subscription.cancelled",
      checkout_id: "bill_trial",
      subscription_id: "subs_trial",
      cancel_policy: "NOW",
      period_start: null,
      period_end: null,
      payment_amount_cents: null,
    });
    expect(regularizationCancelEvent(row(), cancelledGw(), true, NOW)).toEqual(event);
    // an undocumented policy is never guessed, unless Bloom itself just cancelled (documented NOW)
    expect(regularizationCancelEvent(row(), cancelledGw({ cancelPolicy: "LATER" }), true, NOW)).toBeNull();
    expect(
      regularizationCancelEvent(row(), cancelledGw({ cancelPolicy: "LATER" }), true, NOW, "NOW")
        ?.cancel_policy,
    ).toBe("NOW");
    expect(
      regularizationCancelEvent(row(), cancelledGw({ cancelPolicy: null }), true, NOW)?.cancel_policy,
    ).toBeNull();
    expect(
      regularizationCancelEvent(row(), cancelledGw({ cancelPolicy: null }), true, NOW, "NOW")
        ?.cancel_policy,
    ).toBe("NOW");
    expect(regularizationCancelEvent(row(), gw(), true, NOW)).toBeNull();
  });
});

describe("regularization checkout (server)", () => {
  it("a normal checkout never goes on over a trial that ended unpaid", async () => {
    const d = deps();
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", d))).toBe(
      "CHECKOUT_REGULARIZATION_REQUIRED",
    );
    expect(d.gatewaySubscription).not.toHaveBeenCalled();
    expect(d.claimCheckout).not.toHaveBeenCalled();
    expect(d.createCheckout).not.toHaveBeenCalled();
    // Pix stays reserved to the regularization
    expect(await code(startProCheckout(AUTH, "PIX", "https://bloom.example", deps()))).toBe(
      "CHECKOUT_INVALID_METHOD",
    );
  });

  it("payment processing or already confirmed: nothing is cancelled or created", async () => {
    const processing = deps({ now: () => new Date(Date.parse(TRIAL_END) + 60 * 60_000) });
    expect(await code(regularize("CARD", processing, true))).toBe("CHECKOUT_PAYMENT_PROCESSING");
    const paid = deps({
      gatewaySubscription: vi.fn(async () => gw({ periodEnd: "2027-02-08T12:00:00Z" })),
    });
    expect(await code(regularize("PIX", paid, true))).toBe("CHECKOUT_PAYMENT_CONFIRMED");
    for (const d of [processing, paid]) {
      expect(d.cancelAtProvider).not.toHaveBeenCalled();
      expect(d.applyRegularizationEvent).not.toHaveBeenCalled();
      expect(d.claimCheckout).not.toHaveBeenCalled();
      expect(d.createCheckout).not.toHaveBeenCalled();
    }
  });

  it("an overdue subscription is cancelled only with the teacher's authorization", async () => {
    const d = deps();
    expect(await code(regularize("PIX", d))).toBe("CHECKOUT_CANCEL_CONFIRMATION_REQUIRED");
    expect(d.cancelAtProvider).not.toHaveBeenCalled();
    expect(d.claimCheckout).not.toHaveBeenCalled();
  });

  it("authorized: cancel → read back CANCELLED → sync → claim → Pix checkout without trial", async () => {
    const order: string[] = [];
    let reads = 0;
    const d = deps(
      {
        gatewaySubscription: vi.fn(async () => {
          order.push("read");
          return reads++ === 0 ? gw() : cancelledGw({ cancelPolicy: null });
        }),
      },
      order,
    );
    await expect(regularize("PIX", d, true)).resolves.toEqual({
      url: "https://app.abacatepay.com/pay/bill_new",
    });
    expect(order).toEqual(["read", "cancel", "read", "sync", "claim", "create", "register"]);
    expect(d.cancelAtProvider).toHaveBeenCalledWith("subs_trial", config);
    expect(d.applyRegularizationEvent.mock.calls[0][0]).toMatchObject({
      event_type: "subscription.cancelled",
      cancel_policy: "NOW",
      period_end: null,
    });
    expect(d.claimCheckout).toHaveBeenCalledWith(
      { teacherId: TEACHER, method: "PIX", withTrial: false },
      config,
    );
    const body = d.createCheckout.mock.calls[0][0] as {
      items: { id: string }[];
      methods: string[];
      metadata: { bloom_trial: boolean };
    };
    expect(body.items[0].id).toBe("prod_pix");
    expect(body.methods).toEqual(["PIX"]);
    expect(body.metadata.bloom_trial).toBe(false);
    expect(d.registerCheckout.mock.calls[0][0]).toMatchObject({ method: "PIX", withTrial: false });
    expect(d.trialEligible).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), true);
  });

  it("never creates anything when the cancellation is not confirmed by AbacatePay", async () => {
    const stillActive = deps();
    expect(await code(regularize("CARD", stillActive, true))).toBe(
      "CHECKOUT_PREVIOUS_NOT_CANCELLED",
    );
    const refused = deps({
      cancelAtProvider: vi.fn(async () => ({
        ok: false as const,
        definite: true,
        alreadyInactive: false,
      })),
    });
    expect(await code(regularize("CARD", refused, true))).toBe("CHECKOUT_PREVIOUS_NOT_CANCELLED");
    const unreadable = deps({
      gatewaySubscription: vi.fn(async () => {
        throw new Error("network");
      }),
    });
    expect(await code(regularize("CARD", unreadable, true))).toBe("CHECKOUT_UNAVAILABLE");
    const notSynced = deps({
      gatewaySubscription: vi.fn(async () => cancelledGw()),
      applyRegularizationEvent: vi.fn(async () => ({ outcome: "subscription_mismatch" })),
    });
    expect(await code(regularize("CARD", notSynced, true))).toBe("CHECKOUT_UNAVAILABLE");
    for (const d of [stillActive, refused, unreadable, notSynced]) {
      expect(d.claimCheckout).not.toHaveBeenCalled();
      expect(d.createCheckout).not.toHaveBeenCalled();
    }
    expect(unreadable.cancelAtProvider).not.toHaveBeenCalled();
  });

  it("already cancelled at AbacatePay: no new cancellation; synced once, then card checkout", async () => {
    const d = deps({ gatewaySubscription: vi.fn(async () => cancelledGw()) });
    expect(await code(regularize("CARD", d))).toBe("ok");
    expect(d.cancelAtProvider).not.toHaveBeenCalled();
    expect(d.applyRegularizationEvent).toHaveBeenCalledTimes(1);
    expect((d.createCheckout.mock.calls[0][0] as { items: { id: string }[] }).items[0].id).toBe(
      "prod_card",
    );
    // the row already cancelled by the webhook is not synced again
    const synced = deps({
      currentSubscription: vi.fn(async () => endedTrial({ status: "cancelled" })),
      gatewaySubscription: vi.fn(async () => cancelledGw()),
    });
    expect(await code(regularize("PIX", synced))).toBe("ok");
    expect(synced.applyRegularizationEvent).not.toHaveBeenCalled();
  });

  it("keeps the database decisions: one payable page, live subscriptions, running trials", async () => {
    const other = deps({
      gatewaySubscription: vi.fn(async () => cancelledGw()),
      claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => ({ action: "pending_other_checkout" })),
    });
    expect(await code(regularize("CARD", other))).toBe("CHECKOUT_PENDING_OTHER_METHOD");
    expect(other.createCheckout).not.toHaveBeenCalled();
    const stillTrialing = deps({
      gatewaySubscription: vi.fn(async () => cancelledGw()),
      claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => ({ action: "regularization_required" })),
    });
    expect(await code(regularize("CARD", stillTrialing))).toBe("CHECKOUT_REGULARIZATION_REQUIRED");
    const running = deps({
      currentSubscription: vi.fn(async () => endedTrial({ trialEndsAt: "2027-01-12T00:00:00Z" })),
    });
    expect(await code(regularize("CARD", running, true))).toBe("CHECKOUT_ALREADY_SUBSCRIBED");
    expect(running.gatewaySubscription).not.toHaveBeenCalled();
    const paid = deps({
      currentSubscription: vi.fn(async () =>
        endedTrial({
          status: "active",
          activatedAt: TRIAL_END,
          currentPeriodEnd: "2027-02-08T12:00:00Z",
        }),
      ),
    });
    expect(await code(regularize("CARD", paid, true))).toBe("CHECKOUT_ALREADY_SUBSCRIBED");
    expect(paid.gatewaySubscription).not.toHaveBeenCalled();
  });
});

describe("overview and page texts", () => {
  it("offers the regularization with the real gateway state and both methods (read only)", async () => {
    const d = deps();
    const overview = await getBillingOverview(AUTH, d);
    expect(overview.checkout).toEqual({ available: false, reason: "regularization" });
    expect(overview.regularization).toEqual({
      state: "needs_cancel",
      options: [
        { method: "CARD", priceCents: 8900 },
        { method: "PIX", priceCents: 7880 },
      ],
    });
    expect(d.cancelAtProvider).not.toHaveBeenCalled();
    expect(d.applyRegularizationEvent).not.toHaveBeenCalled();
    expect(d.claimCheckout).not.toHaveBeenCalled();
    const down = await getBillingOverview(
      AUTH,
      deps({
        gatewaySubscription: vi.fn(async () => {
          throw new Error("down");
        }),
      }),
    );
    expect(down.regularization?.state).toBe("unavailable");
    expect(
      (await getBillingOverview(AUTH, deps({ currentSubscription: vi.fn(async () => null) })))
        .regularization,
    ).toBeUndefined();
  });

  it("an ended trial is never labelled 'Teste grátis'", () => {
    const summary = {
      status: "trialing" as const,
      inTrial: false,
      method: "CARD" as const,
      hasAccess: false,
      accessUntil: TRIAL_END,
      cancelRequested: false,
      canCancel: false,
    };
    expect(subscriptionStatusKey(summary)).toBe("billingCheckout.subscription.status.trialEnded");
    expect(subscriptionLineKey(summary)).toBe("billingCheckout.subscription.trialEnded");
    expect(subscriptionStatusKey({ ...summary, inTrial: true, hasAccess: true })).toBe(
      "billingCheckout.subscription.status.trialing",
    );
  });

  it("every new code and text exists in pt and en", () => {
    for (const c of [
      "CHECKOUT_REGULARIZATION_REQUIRED",
      "CHECKOUT_PAYMENT_PROCESSING",
      "CHECKOUT_PAYMENT_CONFIRMED",
      "CHECKOUT_CANCEL_CONFIRMATION_REQUIRED",
      "CHECKOUT_PREVIOUS_NOT_CANCELLED",
      "CHECKOUT_PENDING_OTHER_METHOD",
    ])
      expect(checkoutErrorKey(new Error(c))).not.toBe("billingCheckout.errors.generic");
    const pick = (lang: "pt" | "en") =>
      (uiTranslations[lang] as unknown as { billingCheckout: Record<string, Record<string, unknown>> })
        .billingCheckout;
    expect(Object.keys(pick("pt").regularize).sort()).toEqual(Object.keys(pick("en").regularize).sort());
    expect(Object.keys(pick("pt").errors).sort()).toEqual(Object.keys(pick("en").errors).sort());
    expect(pick("pt").regularize.button).toBe("Regularizar pagamento");
  });
});

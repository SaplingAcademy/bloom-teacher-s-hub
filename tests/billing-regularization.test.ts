import { describe, expect, it, vi } from "vitest";
import {
  getBillingOverview,
  readCheckoutConfig,
  startProCheckout,
  summarizeSubscription,
  type CheckoutClaim,
  type CheckoutConfig,
  type CheckoutDeps,
  type CheckoutError,
  type CurrentSubscription,
} from "@/lib/billing/abacatepay-checkout.server";
import { checkoutErrorKey } from "@/lib/billing/checkout-return";
import { decideRetireAfter, decideRetireBefore } from "@/lib/billing/checkout-retirement";
import type { GatewayCheckout, GatewaySubscription } from "@/lib/billing/reconcile";
import {
  decideRegularization,
  isEndedUnpaidTrial,
  regularizationCancelEvent,
  type RegularizationRow,
} from "@/lib/billing/regularization";
import { subscriptionLineKey, subscriptionStatusKey } from "@/lib/billing/subscription-view";
import { uiTranslations } from "@/lib/i18n-ui";

const TEACHER = "11111111-1111-4111-8111-111111111111";
const LEASE = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2027-01-10T12:00:00Z");
const TRIAL_END = "2027-01-08T12:00:00.000Z"; // ended 2 days ago
const FAILED_AT = "2027-01-09T12:00:00.000Z"; // declined charge reported by a verified webhook
const NEXT_RETRY = "2027-01-11T12:00:00.000Z"; // next attempt, a day away
const PAID_END = "2027-02-08T12:00:00.000Z";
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
  lastPaymentFailedAt: FAILED_AT,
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
  nextChargeAt: NEXT_RETRY,
  canceledAt: null,
  cancelPolicy: null,
  cancelledDueTo: null,
  updatedAt: "2027-01-08T12:00:00.000Z",
  ...overrides,
});
const paidGw = (overrides: Partial<GatewaySubscription> = {}) =>
  gw({ periodStart: TRIAL_END, periodEnd: PAID_END, nextChargeAt: PAID_END, ...overrides });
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
    applyRegularizationEvent: vi.fn(async (_params: { event_type: string }) => {
      order.push("sync");
      return { outcome: "cancelled" };
    }),
    checkoutContract: vi.fn(async (): Promise<number | null> => {
      order.push("contract");
      return 20270105;
    }),
    gatewayCheckout: vi.fn(
      async (): Promise<{
        checkout: GatewayCheckout | null;
        subscriptions: GatewaySubscription[];
      }> => {
        order.push("checkout-read");
        return {
          checkout: { id: "bill_old", status: "PENDING", paidAmountCents: null, devMode: true },
          subscriptions: [],
        };
      },
    ),
    deleteCheckout: vi.fn(async () => {
      order.push("checkout-delete");
      return { ok: true };
    }),
    retirePendingCheckout: vi.fn(async () => {
      order.push("retire");
      return true;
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
    const failed = row({ lastPaymentFailedAt: FAILED_AT });
    expect(decideRegularization(row(), cancelledGw(), true, NOW)).toBe("ready");
    // confirmed failure (verified webhook) and the next attempt far away: cancellable with consent
    expect(decideRegularization(failed, gw(), true, NOW)).toBe("needs_cancel");
  });

  it("ACTIVE without enough confirmation, or with cycle dates: waits, never cancels or charges", () => {
    const failed = row({ lastPaymentFailedAt: FAILED_AT });
    // the real case: declined at AbacatePay, no payment_failed webhook → the API cannot prove it
    expect(decideRegularization(row(), gw(), true, NOW)).toBe("awaiting_confirmation");
    const justEnded = new Date(Date.parse(TRIAL_END) + 60_000);
    expect(decideRegularization(row(), gw(), true, justEnded)).toBe("awaiting_confirmation");
    // a failure from before the trial end is not a failure of the charge after it
    expect(
      decideRegularization(row({ lastPaymentFailedAt: "2027-01-07T00:00:00Z" }), gw(), true, NOW),
    ).toBe("awaiting_confirmation");
    // next attempt unknown, past (may be running) or imminent
    for (const nextChargeAt of [null, "2027-01-10T11:00:00Z", "2027-01-10T12:30:00Z"])
      expect(decideRegularization(failed, gw({ nextChargeAt }), true, NOW)).toBe(
        "awaiting_confirmation",
      );
    // cycle dates after the trial (possible payment): never cancelled, never charged again
    expect(decideRegularization(failed, paidGw(), true, NOW)).toBe("awaiting_confirmation");
    expect(decideRegularization(row(), paidGw(), true, NOW)).toBe("awaiting_confirmation");
  });

  it("CANCELLED at the API is final: ready unless there is a sign of a paid cycle", () => {
    // retries exhausted, no webhook at all: ready
    expect(
      decideRegularization(
        row(),
        cancelledGw({ cancelPolicy: null, cancelledDueTo: "max_payment_retries_exceeded" }),
        true,
        NOW,
      ),
    ).toBe("ready");
    // cycle dates moved but AbacatePay reports the documented "retries exhausted" in the 1st cycle
    expect(
      decideRegularization(
        row(),
        cancelledGw({ periodEnd: PAID_END, cancelledDueTo: "max_payment_retries_exceeded" }),
        true,
        NOW,
      ),
    ).toBe("ready");
    // cycle dates moved and no such cause: a payment may exist → wait
    expect(decideRegularization(row(), cancelledGw({ periodEnd: PAID_END }), true, NOW)).toBe(
      "awaiting_confirmation",
    );
    expect(
      decideRegularization(
        row(),
        cancelledGw({
          periodEnd: PAID_END,
          cancelledDueTo: "max_payment_retries_exceeded",
          canceledAt: "2027-03-01T00:00:00Z",
        }),
        true,
        new Date("2027-03-02T00:00:00Z"),
      ),
    ).toBe("awaiting_confirmation");
  });

  it("an older pending checkout is retired only when AbacatePay proves it unpayable", () => {
    const co = (status: string, devMode: boolean | null = true): GatewayCheckout => ({
      id: "bill_old",
      status,
      paidAmountCents: null,
      devMode,
    });
    expect(decideRetireBefore(co("PENDING"), [], true)).toBe("delete");
    expect(decideRetireBefore(co("EXPIRED"), [], true)).toBe("closed");
    expect(decideRetireBefore(co("PAID"), [], true)).toBe("paid");
    expect(decideRetireBefore(co("PENDING"), [gw()], true)).toBe("paid");
    expect(decideRetireBefore(co("PENDING"), [cancelledGw()], true)).toBe("unconfirmed");
    expect(decideRetireBefore(null, [], true)).toBe("unconfirmed");
    expect(decideRetireBefore(co("PENDING", false), [], true)).toBe("unconfirmed");
    expect(decideRetireBefore(co("WHATEVER"), [], true)).toBe("unconfirmed");
    expect(decideRetireAfter({ ok: true }, co("PENDING"), [])).toBe("retired");
    expect(decideRetireAfter({ ok: true }, co("PENDING"), [gw()])).toBe("paid");
    expect(decideRetireAfter({ ok: true }, co("PAID"), [])).toBe("paid");
    expect(decideRetireAfter({ ok: false }, co("CANCELLED"), [])).toBe("retired");
    expect(decideRetireAfter({ ok: false }, co("PENDING"), [])).toBe("unconfirmed");
    expect(decideRetireAfter({ ok: true }, "error", "error")).toBe("unconfirmed");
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
    expect(
      regularizationCancelEvent(row(), cancelledGw({ cancelPolicy: "LATER" }), true, NOW),
    ).toBeNull();
    expect(
      regularizationCancelEvent(row(), cancelledGw({ cancelPolicy: "LATER" }), true, NOW, "NOW")
        ?.cancel_policy,
    ).toBe("NOW");
    expect(
      regularizationCancelEvent(row(), cancelledGw({ cancelPolicy: null }), true, NOW)
        ?.cancel_policy,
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
    expect(order).toEqual([
      "contract",
      "read",
      "cancel",
      "read",
      "sync",
      "claim",
      "create",
      "register",
    ]);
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
    // paid right before the cancellation landed: never charged again
    let reads = 0;
    const paidMeanwhile = deps({
      gatewaySubscription: vi.fn(async () => (reads++ === 0 ? gw() : paidGw())),
    });
    expect(await code(regularize("CARD", paidMeanwhile, true))).toBe(
      "CHECKOUT_PAYMENT_UNCONFIRMED",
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
    for (const d of [stillActive, paidMeanwhile, refused, unreadable, notSynced]) {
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

  it("keeps the database decisions: live subscriptions, running trials", async () => {
    const stillTrialing = deps({
      gatewaySubscription: vi.fn(async () => cancelledGw()),
      claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => ({
        action: "regularization_required",
      })),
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

describe("real scenarios (PR #270 review)", () => {
  const untouched = (d: ReturnType<typeof deps>) => {
    expect(d.cancelAtProvider).not.toHaveBeenCalled();
    expect(d.applyRegularizationEvent).not.toHaveBeenCalled();
    expect(d.claimCheckout).not.toHaveBeenCalled();
    expect(d.createCheckout).not.toHaveBeenCalled();
  };

  it("trial ended, card declined, subscription still ACTIVE, no payment_failed webhook: waits", async () => {
    const noWebhook = () =>
      deps({ currentSubscription: vi.fn(async () => endedTrial({ lastPaymentFailedAt: null })) });
    const overview = await getBillingOverview(AUTH, noWebhook());
    expect(overview.regularization?.state).toBe("awaiting_confirmation");
    expect(overview.subscription?.paymentState).toBe("pending");
    for (const confirmCancel of [false, true]) {
      const d = noWebhook();
      expect(await code(regularize("CARD", d, confirmCancel))).toBe("CHECKOUT_PAYMENT_UNCONFIRMED");
      untouched(d);
    }
  });

  it("automatic cancellation after the retries, without any webhook: new checkout, no trial", async () => {
    const order: string[] = [];
    const d = deps(
      {
        currentSubscription: vi.fn(async () => endedTrial({ lastPaymentFailedAt: null })),
        gatewaySubscription: vi.fn(async () => {
          order.push("read");
          return cancelledGw({
            cancelPolicy: null,
            cancelledDueTo: "max_payment_retries_exceeded",
          });
        }),
      },
      order,
    );
    expect((await getBillingOverview(AUTH, d)).regularization?.state).toBe("ready");
    order.length = 0;
    expect(await code(regularize("CARD", d))).toBe("ok");
    expect(order).toEqual(["contract", "read", "sync", "claim", "create", "register"]);
    expect(d.cancelAtProvider).not.toHaveBeenCalled();
    expect(d.applyRegularizationEvent.mock.calls[0][0]).toMatchObject({
      event_type: "subscription.cancelled",
      cancelled_due_to: "max_payment_retries_exceeded",
      period_start: null,
      period_end: null,
    });
    expect(d.claimCheckout).toHaveBeenCalledWith(
      { teacherId: TEACHER, method: "CARD", withTrial: false },
      config,
    );
  });

  it("approved payment: cycle dates or ACTIVE never restore access nor allow a second charge", async () => {
    for (const d of [
      deps({ gatewaySubscription: vi.fn(async () => paidGw()) }),
      deps({
        currentSubscription: vi.fn(async () => endedTrial({ lastPaymentFailedAt: null })),
        gatewaySubscription: vi.fn(async () => paidGw()),
      }),
    ]) {
      expect((await getBillingOverview(AUTH, d)).regularization?.state).toBe(
        "awaiting_confirmation",
      );
      expect(await code(regularize("PIX", d, true))).toBe("CHECKOUT_PAYMENT_UNCONFIRMED");
      untouched(d);
    }
    // once the signed webhook activates the row, it is a paid subscription: nothing to regularize
    const paid = deps({
      currentSubscription: vi.fn(async () =>
        endedTrial({ status: "active", activatedAt: FAILED_AT, currentPeriodEnd: PAID_END }),
      ),
    });
    expect(await code(regularize("CARD", paid, true))).toBe("CHECKOUT_ALREADY_SUBSCRIBED");
    expect((await getBillingOverview(AUTH, paid)).regularization).toBeUndefined();
    untouched(paid);
  });

  it("duplicate subscription attempt: refused by the database decision, nothing created", async () => {
    const live = deps({
      gatewaySubscription: vi.fn(async () => cancelledGw()),
      claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => ({ action: "already_subscribed" })),
    });
    expect(await code(regularize("CARD", live))).toBe("CHECKOUT_ALREADY_SUBSCRIBED");
    expect(live.createCheckout).not.toHaveBeenCalled();
    const secondTrial = deps({
      currentSubscription: vi.fn(async () => null),
      trialEligible: vi.fn(async () => true),
      claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => ({ action: "trial_used" })),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", secondTrial))).toBe(
      "CHECKOUT_UNAVAILABLE",
    );
    expect(secondTrial.createCheckout).not.toHaveBeenCalled();
  });

  it("migration not applied: stops before any cancellation, claim or creation", async () => {
    for (const contract of [
      vi.fn(async () => null),
      vi.fn(async () => 20261214),
      vi.fn(async () => {
        throw new Error("db down");
      }),
    ]) {
      const regularizing = deps({ checkoutContract: contract });
      expect(await code(regularize("CARD", regularizing, true))).toBe(
        "CHECKOUT_MIGRATION_REQUIRED",
      );
      expect(regularizing.gatewaySubscription).not.toHaveBeenCalled();
      untouched(regularizing);
      const first = deps({
        checkoutContract: contract,
        currentSubscription: vi.fn(async () => null),
        trialEligible: vi.fn(async () => true),
      });
      expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", first))).toBe(
        "CHECKOUT_MIGRATION_REQUIRED",
      );
      untouched(first);
    }
  });
});

describe("never two payable checkouts (end of the 30-minute window)", () => {
  const retireThenCreate = (order: string[], overrides: Partial<CheckoutDeps> = {}) => {
    let claims = 0;
    return deps(
      {
        gatewaySubscription: vi.fn(async () => cancelledGw()),
        currentSubscription: vi.fn(async () => endedTrial({ status: "cancelled" })),
        claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => {
          order.push("claim");
          return claims++ === 0
            ? { action: "retire_required", checkoutId: "bill_old" }
            : { action: "create", lease: LEASE };
        }),
        ...overrides,
      },
      order,
    );
  };

  it("an older payable link is deleted at AbacatePay, read back and retired before creating", async () => {
    const order: string[] = [];
    const d = retireThenCreate(order);
    expect(await code(regularize("CARD", d))).toBe("ok");
    expect(order).toEqual([
      "contract",
      "claim",
      "checkout-read",
      "checkout-delete",
      "checkout-read",
      "retire",
      "claim",
      "create",
      "register",
    ]);
    expect(d.deleteCheckout).toHaveBeenCalledWith("bill_old", config);
    expect(d.retirePendingCheckout).toHaveBeenCalledWith(
      { teacherId: TEACHER, checkoutId: "bill_old" },
      config,
    );
    // the same rule protects the normal first checkout
    const order2: string[] = [];
    const first = retireThenCreate(order2, {
      currentSubscription: vi.fn(async () => null),
      trialEligible: vi.fn(async () => true),
    });
    expect(await code(startProCheckout(AUTH, "CARD", "https://bloom.example", first))).toBe("ok");
    expect(first.retirePendingCheckout).toHaveBeenCalledTimes(1);
  });

  it("paid, possibly paid or unreadable: refused, nothing created", async () => {
    const sub = gw({ id: "subs_old", checkoutId: "bill_old" });
    const paidBefore = retireThenCreate([], {
      gatewayCheckout: vi.fn(async () => ({
        checkout: { id: "bill_old", status: "PENDING", paidAmountCents: null, devMode: true },
        subscriptions: [sub],
      })),
    });
    expect(await code(regularize("CARD", paidBefore))).toBe("CHECKOUT_PAYMENT_PROCESSING");
    expect(paidBefore.deleteCheckout).not.toHaveBeenCalled();
    let reads = 0;
    const paidDuring = retireThenCreate([], {
      gatewayCheckout: vi.fn(async () => ({
        checkout: { id: "bill_old", status: "PENDING", paidAmountCents: null, devMode: true },
        subscriptions: reads++ === 0 ? [] : [sub],
      })),
    });
    expect(await code(regularize("CARD", paidDuring))).toBe("CHECKOUT_PAYMENT_PROCESSING");
    const unreadable = retireThenCreate([], {
      gatewayCheckout: vi.fn(async () => {
        throw new Error("down");
      }),
    });
    expect(await code(regularize("CARD", unreadable))).toBe("CHECKOUT_PREVIOUS_PENDING");
    const notDeleted = retireThenCreate([], {
      deleteCheckout: vi.fn(async () => ({ ok: false })),
    });
    expect(await code(regularize("CARD", notDeleted))).toBe("CHECKOUT_PREVIOUS_PENDING");
    const endless = deps({
      gatewaySubscription: vi.fn(async () => cancelledGw()),
      currentSubscription: vi.fn(async () => endedTrial({ status: "cancelled" })),
      claimCheckout: vi.fn(async (): Promise<CheckoutClaim> => ({
        action: "retire_required",
        checkoutId: "bill_old",
      })),
    });
    expect(await code(regularize("CARD", endless))).toBe("CHECKOUT_PREVIOUS_PENDING");
    for (const d of [paidBefore, paidDuring, unreadable, notDeleted, endless]) {
      expect(d.createCheckout).not.toHaveBeenCalled();
      expect(d.registerCheckout).not.toHaveBeenCalled();
    }
    for (const d of [paidBefore, paidDuring, unreadable, notDeleted])
      expect(d.retirePendingCheckout).not.toHaveBeenCalled();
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
    const noMigration = await getBillingOverview(
      AUTH,
      deps({ checkoutContract: vi.fn(async () => null) }),
    );
    expect(noMigration.regularization?.state).toBe("unavailable");
    expect(
      (await getBillingOverview(AUTH, deps({ currentSubscription: vi.fn(async () => null) })))
        .regularization,
    ).toBeUndefined();
  });

  it("an ended trial is never labelled 'Teste grátis': 'Pagamento pendente' or 'Pagamento não aprovado'", () => {
    const pending = summarizeSubscription(endedTrial({ lastPaymentFailedAt: null }), NOW);
    expect(pending.paymentState).toBe("pending");
    expect(pending.accessUntil).toBe(TRIAL_END);
    expect(subscriptionStatusKey(pending)).toBe("billingCheckout.subscription.status.trialEnded");
    expect(subscriptionLineKey(pending)).toBe("billingCheckout.subscription.trialEnded");
    const declined = summarizeSubscription(endedTrial(), NOW);
    expect(declined.paymentState).toBe("failed");
    expect(subscriptionStatusKey(declined)).toBe(
      "billingCheckout.subscription.status.paymentDeclined",
    );
    expect(subscriptionLineKey(declined)).toBe("billingCheckout.subscription.paymentDeclined");
    // a failure before the trial end does not count; AbacatePay cancelled it after the retries
    expect(
      summarizeSubscription(endedTrial({ lastPaymentFailedAt: "2027-01-07T00:00:00Z" }), NOW)
        .paymentState,
    ).toBe("pending");
    expect(summarizeSubscription(endedTrial({ status: "cancelled" }), NOW).paymentState).toBe(
      "failed",
    );
    // the teacher cancelled during the trial, a running trial, a paid row: no payment label
    expect(
      summarizeSubscription(endedTrial({ status: "cancelled", cancelRequestedAt: TRIAL_END }), NOW)
        .paymentState,
    ).toBeNull();
    expect(
      summarizeSubscription(endedTrial({ trialEndsAt: "2027-01-12T00:00:00Z" }), NOW).paymentState,
    ).toBeNull();
    expect(
      summarizeSubscription(
        endedTrial({ status: "active", activatedAt: TRIAL_END, currentPeriodEnd: PAID_END }),
        NOW,
      ).paymentState,
    ).toBeNull();
    const summary = { ...pending, paymentState: null };
    expect(subscriptionStatusKey({ ...summary, inTrial: true, hasAccess: true })).toBe(
      "billingCheckout.subscription.status.trialing",
    );
  });

  it("every new code and text exists in pt and en", () => {
    for (const c of [
      "CHECKOUT_REGULARIZATION_REQUIRED",
      "CHECKOUT_PAYMENT_PROCESSING",
      "CHECKOUT_CANCEL_CONFIRMATION_REQUIRED",
      "CHECKOUT_PREVIOUS_NOT_CANCELLED",
      "CHECKOUT_PREVIOUS_PENDING",
      "CHECKOUT_PAYMENT_UNCONFIRMED",
      "CHECKOUT_MIGRATION_REQUIRED",
    ])
      expect(checkoutErrorKey(new Error(c))).not.toBe("billingCheckout.errors.generic");
    const pick = (lang: "pt" | "en") =>
      (
        uiTranslations[lang] as unknown as {
          billingCheckout: Record<string, Record<string, unknown>>;
        }
      ).billingCheckout;
    expect(Object.keys(pick("pt").regularize).sort()).toEqual(
      Object.keys(pick("en").regularize).sort(),
    );
    expect(Object.keys(pick("pt").errors).sort()).toEqual(Object.keys(pick("en").errors).sort());
    expect(pick("pt").regularize.button).toBe("Regularizar pagamento");
    const status = (lang: "pt" | "en") =>
      (pick(lang).subscription as { status: Record<string, string> }).status;
    expect(status("pt").trialEnded).toBe("Pagamento pendente");
    expect(status("pt").paymentDeclined).toBe("Pagamento não aprovado");
    expect(status("en").trialEnded).toBe("Payment pending");
    expect(status("en").paymentDeclined).toBe("Payment not approved");
    const waiting =
      "Estamos aguardando a confirmação do seu pagamento. Você poderá regularizar sua assinatura assim que essa verificação for concluída.";
    expect(pick("pt").regularize.awaiting).toBe(waiting);
    expect(pick("pt").errors.paymentUnconfirmed).toBe(waiting);
  });
});

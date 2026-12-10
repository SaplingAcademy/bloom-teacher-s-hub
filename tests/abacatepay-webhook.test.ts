import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import fixtures from "./fixtures/abacatepay/subscription-events.json";
import {
  ABACATEPAY_WEBHOOK_SIGNING_KEY,
  normalizeAbacatePayEvent,
  parseSubscriptionPeriod,
  redactPayload,
  toApplyEventParams,
  verifyWebhookSecret,
  verifyWebhookSignature,
} from "@/lib/billing/abacatepay-webhook";
import {
  apiKeyMatchesEnvironment,
  handleAbacatePayWebhook,
  readBillingServerConfig,
  type BillingServerConfig,
} from "@/lib/billing/abacatepay-webhook.server";

const events = fixtures.events;
const SECRET = "s".repeat(40);
const sign = (raw: string) =>
  createHmac("sha256", ABACATEPAY_WEBHOOK_SIGNING_KEY).update(raw).digest("base64");

/** Official examples are production deliveries (devMode false); tests run them as Modo Teste. */
const asTestMode = <T extends { devMode: boolean }>(event: T): T => ({ ...event, devMode: true });

/** No official Pix payment_failed example exists: derived from the official Pix renewal plus the documented rejectCode. */
const derivedPixPaymentFailed = {
  ...events.renewed_pix,
  id: "log_derivado_pix_falha",
  event: "subscription.payment_failed",
  data: {
    ...events.renewed_pix.data,
    payment: { ...events.renewed_pix.data.payment, status: "FAILED" },
    rejectCode: "AP13",
  },
};

const config: BillingServerConfig = {
  webhookSecret: SECRET,
  apiKey: "abc_dev_chave_de_teste",
  supabaseUrl: "https://example.supabase.co",
  serviceRoleKey: "service-role-de-teste",
  allowProduction: false,
};

function delivery(
  body: unknown,
  opts: { secret?: string | null; signature?: string; query?: boolean } = {},
) {
  const raw = JSON.stringify(body);
  const secret = opts.secret === undefined ? SECRET : opts.secret;
  const headers = new Headers({
    "Content-Type": "application/json",
    "X-Webhook-Signature": opts.signature ?? sign(raw),
  });
  if (secret && !opts.query) headers.set("X-Webhook-Secret", secret);
  const url = `https://bloom.example/api/webhooks/abacatepay${opts.query && secret ? `?webhookSecret=${secret}` : ""}`;
  return new Request(url, { method: "POST", headers, body: raw });
}

const period = {
  checkoutId: events.completed_pix.data.checkout.id,
  periodStart: "2026-10-01T12:05:10.000Z",
  periodEnd: "2026-11-01T12:05:10.000Z",
  nextChargeAt: "2026-11-01T12:05:10.000Z",
  trialEndsAt: null,
};

describe("AbacatePay webhook authenticity", () => {
  it("accepts the secret only in constant-time equality and with at least 32 characters", () => {
    expect(verifyWebhookSecret(SECRET, SECRET)).toBe(true);
    expect(verifyWebhookSecret(SECRET.slice(1), SECRET)).toBe(false);
    expect(verifyWebhookSecret("", SECRET)).toBe(false);
    expect(verifyWebhookSecret("curto", "curto")).toBe(false);
    expect(verifyWebhookSecret(SECRET, undefined)).toBe(false);
  });

  it("verifies the HMAC over the raw body, so a re-serialized or altered body fails", () => {
    const raw = JSON.stringify(events.completed_pix);
    expect(verifyWebhookSignature(raw, sign(raw))).toBe(true);
    expect(verifyWebhookSignature(JSON.stringify(events.completed_pix, null, 2), sign(raw))).toBe(
      false,
    );
    expect(verifyWebhookSignature(raw.replace("2990", "1"), sign(raw))).toBe(false);
    expect(verifyWebhookSignature(raw, null)).toBe(false);
  });
});

describe("normalizeAbacatePayEvent with the official examples", () => {
  it("reads every official subscription event", () => {
    for (const body of Object.values(events)) {
      const result = normalizeAbacatePayEvent(body);
      expect(result.kind).toBe("event");
    }
  });

  it("maps a Pix contract to checkout, subscription and method, never to a teacher from the payload", () => {
    const result = normalizeAbacatePayEvent(events.completed_pix);
    if (result.kind !== "event") throw new Error("expected event");
    expect(result.event).toMatchObject({
      eventId: "log_Ws2eD4rF6tG8yH0uJ2iK4oL6",
      type: "subscription.completed",
      checkoutId: "bill_Pq1wE3rT5yU7iO9pA1sD3fG5",
      subscriptionId: "subs_Lk9jH7gF5dS3aZ1xC9vB7nM5",
      method: "PIX",
      devMode: false,
    });
    expect(Object.keys(result.event)).not.toContain("teacherId");
  });

  it("orders a card failure by the payment time, not the stale subscription updatedAt", () => {
    const result = normalizeAbacatePayEvent(events.payment_failed_card);
    if (result.kind !== "event") throw new Error("expected event");
    expect(result.event.occurredAt).toBe("2026-11-01T12:00:05.118Z");
  });

  it("keeps cancellation details (portal NEXT_CYCLE and max retries)", () => {
    const portal = normalizeAbacatePayEvent(events.cancelled_pix_portal);
    const retries = normalizeAbacatePayEvent(events.cancelled_card_max_retries);
    if (portal.kind !== "event" || retries.kind !== "event") throw new Error("expected events");
    expect(portal.event).toMatchObject({
      cancelPolicy: "NEXT_CYCLE",
      canceledAt: "2026-11-12T16:45:21.000Z",
    });
    expect(retries.event.cancelledDueTo).toBe("max_payment_retries_exceeded");
  });

  it("flags a pending plan change and the derived Pix refusal code", () => {
    const pending = normalizeAbacatePayEvent(events.plan_changed_pending);
    const applied = normalizeAbacatePayEvent(events.plan_changed_applied);
    const pix = normalizeAbacatePayEvent(derivedPixPaymentFailed);
    if (pending.kind !== "event" || applied.kind !== "event" || pix.kind !== "event")
      throw new Error("expected events");
    expect(pending.event.planChangeStatus).toBe("PENDING");
    expect(applied.event.planChangeStatus).toBeNull();
    expect(pix.event).toMatchObject({
      type: "subscription.payment_failed",
      rejectCode: "AP13",
      method: "PIX",
    });
  });

  it("ignores checkout.completed (subscription payments) and unknown events; rejects malformed bodies", () => {
    expect(
      normalizeAbacatePayEvent({ ...events.completed_pix, event: "checkout.completed" }),
    ).toMatchObject({ kind: "ignored", reason: "handled_by_subscription_events" });
    expect(
      normalizeAbacatePayEvent({ ...events.completed_pix, event: "payout.done" }),
    ).toMatchObject({ kind: "ignored" });
    expect(normalizeAbacatePayEvent(null).kind).toBe("invalid");
    expect(normalizeAbacatePayEvent({ ...events.completed_pix, id: "" }).kind).toBe("invalid");
    expect(normalizeAbacatePayEvent({ ...events.completed_pix, devMode: undefined }).kind).toBe(
      "invalid",
    );
    expect(normalizeAbacatePayEvent({ ...events.completed_pix, data: {} }).kind).toBe("invalid");
  });

  it("tolerates new fields without a rigid schema", () => {
    expect(
      normalizeAbacatePayEvent({ ...events.renewed_card, novoCampo: { qualquer: 1 } }).kind,
    ).toBe("event");
  });

  it("builds RPC parameters with the period and an audit payload without personal data", () => {
    const result = normalizeAbacatePayEvent(events.completed_pix);
    if (result.kind !== "event") throw new Error("expected event");
    const params = toApplyEventParams(result.event, period, redactPayload(events.completed_pix));
    expect(params).toMatchObject({
      event_id: "log_Ws2eD4rF6tG8yH0uJ2iK4oL6",
      period_end: "2026-11-01T12:05:10.000Z",
      amount_cents: 2990,
    });
    expect(JSON.stringify(params.payload)).not.toContain("maria@exemplo.com");
    expect(JSON.stringify(params.payload)).not.toContain("payerInformation");
  });

  it("parses GET /subscriptions/get tolerantly", () => {
    expect(
      parseSubscriptionPeriod({
        data: {
          checkoutId: "bill_x",
          currentPeriodStart: "2026-10-01T00:00:00Z",
          currentPeriodEnd: "2026-11-01T00:00:00Z",
          nextChargeAt: "2026-11-01T00:00:00Z",
        },
        success: true,
      }),
    ).toEqual({
      checkoutId: "bill_x",
      periodStart: "2026-10-01T00:00:00.000Z",
      periodEnd: "2026-11-01T00:00:00.000Z",
      nextChargeAt: "2026-11-01T00:00:00.000Z",
      trialEndsAt: null,
    });
    expect(
      parseSubscriptionPeriod({
        data: { checkoutId: "bill_x", trialEndsAt: "2026-11-05T00:00:00Z" },
      })?.trialEndsAt,
    ).toBe("2026-11-05T00:00:00.000Z");
    expect(parseSubscriptionPeriod({ data: null, error: "Subscription not found" })).toBeNull();
  });
});

describe("handleAbacatePayWebhook", () => {
  const deps = (outcome = "activated") => ({
    config,
    fetchSubscription: vi.fn(async () => period),
    applyEvent: vi.fn(async () => ({ outcome })),
    duplicateCancelTarget: vi.fn(
      async (): Promise<{ duplicateId: string; providerSubscriptionId: string } | null> => null,
    ),
    cancelDuplicate: vi.fn(async (): Promise<{ ok: boolean; error?: string }> => ({ ok: true })),
    recordDuplicateCancel: vi.fn(async () => undefined),
  });

  it("stays off (503) without configuration", async () => {
    const res = await handleAbacatePayWebhook(delivery(asTestMode(events.completed_pix)), {
      config: null,
    });
    expect(res.status).toBe(503);
    expect(readBillingServerConfig({ ABACATEPAY_WEBHOOK_SECRET: SECRET })).toBeNull();
  });

  it("answers 401 and processes nothing with a wrong secret or signature", async () => {
    const d = deps();
    expect(
      (
        await handleAbacatePayWebhook(
          delivery(asTestMode(events.completed_pix), { secret: "x".repeat(40) }),
          d,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await handleAbacatePayWebhook(
          delivery(asTestMode(events.completed_pix), { secret: null }),
          d,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await handleAbacatePayWebhook(
          delivery(asTestMode(events.completed_pix), { signature: sign("outro corpo") }),
          d,
        )
      ).status,
    ).toBe(401);
    expect(d.applyEvent).not.toHaveBeenCalled();
    expect(d.fetchSubscription).not.toHaveBeenCalled();
  });

  it("accepts the secret from the query string and applies a verified Modo Teste event", async () => {
    const d = deps();
    const res = await handleAbacatePayWebhook(
      delivery(asTestMode(events.completed_pix), { query: true }),
      d,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, outcome: "activated" });
    expect(d.fetchSubscription).toHaveBeenCalledWith("subs_Lk9jH7gF5dS3aZ1xC9vB7nM5", config);
    expect(d.applyEvent.mock.calls[0][0]).toMatchObject({
      event_type: "subscription.completed",
      dev_mode: true,
      period_end: period.periodEnd,
    });
  });

  it("refuses production events while production is disabled, and keys never cross environments", async () => {
    const d = deps();
    expect((await handleAbacatePayWebhook(delivery(events.completed_pix), d)).status).toBe(403);
    const prodConfig = { ...config, allowProduction: true };
    expect(
      (await handleAbacatePayWebhook(delivery(events.completed_pix), { ...d, config: prodConfig }))
        .status,
    ).toBe(403);
    expect(d.applyEvent).not.toHaveBeenCalled();
    expect(apiKeyMatchesEnvironment("abc_dev_x", true)).toBe(true);
    expect(apiKeyMatchesEnvironment("abc_dev_x", false)).toBe(false);
    expect(apiKeyMatchesEnvironment("abc_prod_x", false)).toBe(true);
  });

  it("returns 200 for duplicates and ignored events, so AbacatePay stops retrying", async () => {
    const dup = await handleAbacatePayWebhook(
      delivery(asTestMode(events.renewed_pix)),
      deps("duplicate"),
    );
    expect(dup.status).toBe(200);
    expect(await dup.json()).toMatchObject({ outcome: "duplicate" });
    const ignored = await handleAbacatePayWebhook(
      delivery(asTestMode({ ...events.completed_pix, event: "checkout.completed" })),
      deps(),
    );
    expect(ignored.status).toBe(200);
  });

  it("reads the trial end for trial_started and passes it to the database", async () => {
    const d = deps("trial_started");
    d.fetchSubscription.mockImplementation(async () => ({
      ...period,
      checkoutId: events.trial_started_card.data.checkout.id,
      trialEndsAt: "2026-11-08T18:38:28.573Z",
    }));
    const res = await handleAbacatePayWebhook(delivery(asTestMode(events.trial_started_card)), d);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ outcome: "trial_started" });
    expect(d.fetchSubscription).toHaveBeenCalled();
    expect(d.applyEvent.mock.calls[0][0]).toMatchObject({
      event_type: "subscription.trial_started",
      trial_ends_at: "2026-11-08T18:38:28.573Z",
    });
  });

  it("passes the payment value so a R$ 0 card validation never activates Pro", async () => {
    // documented trial_started: payment.amount 0 and paidAmount null (card validation, nothing charged)
    const d = deps("trial_started");
    d.fetchSubscription.mockImplementation(async () => ({
      ...period,
      checkoutId: events.trial_started_card.data.checkout.id,
    }));
    await handleAbacatePayWebhook(delivery(asTestMode(events.trial_started_card)), d);
    expect(d.applyEvent.mock.calls[0][0]).toMatchObject({ payment_amount_cents: 0 });
    // a completed with a R$ 0 payment reaches the database with that value (and is ignored there)
    const zero = { ...structuredClone(events.trial_started_card), event: "subscription.completed" };
    const z = deps("ignored_zero_payment");
    z.fetchSubscription.mockImplementation(async () => ({
      ...period,
      checkoutId: events.trial_started_card.data.checkout.id,
    }));
    await handleAbacatePayWebhook(delivery(asTestMode(zero)), z);
    expect(z.applyEvent.mock.calls[0][0]).toMatchObject({
      event_type: "subscription.completed",
      payment_amount_cents: 0,
    });
  });

  it("does not read the period for a payment failure (grace is computed from the stored cycle)", async () => {
    const d = deps("grace_started");
    const res = await handleAbacatePayWebhook(delivery(asTestMode(derivedPixPaymentFailed)), d);
    expect(res.status).toBe(200);
    expect(d.fetchSubscription).not.toHaveBeenCalled();
  });

  it("asks for a retry (5xx) when the subscription read or the database fails", async () => {
    const readFails = {
      ...deps(),
      fetchSubscription: vi.fn(async () => {
        throw new Error("timeout");
      }),
    };
    expect(
      (await handleAbacatePayWebhook(delivery(asTestMode(events.renewed_card)), readFails)).status,
    ).toBe(502);
    const dbFails = {
      ...deps(),
      applyEvent: vi.fn(async () => {
        throw new Error("db down");
      }),
    };
    expect(
      (
        await handleAbacatePayWebhook(delivery(asTestMode(events.cancelled_card_now)), {
          ...dbFails,
          fetchSubscription: vi.fn(async () => ({
            ...period,
            checkoutId: events.cancelled_card_now.data.checkout.id,
          })),
        })
      ).status,
    ).toBe(500);
  });

  it("rejects a subscription that belongs to another checkout", async () => {
    const d = {
      ...deps(),
      fetchSubscription: vi.fn(async () => ({ ...period, checkoutId: "bill_outro" })),
    };
    expect(
      (await handleAbacatePayWebhook(delivery(asTestMode(events.completed_pix)), d)).status,
    ).toBe(400);
    expect(d.applyEvent).not.toHaveBeenCalled();
  });

  describe("second subscription of the same teacher (duplicate)", () => {
    const SUBS = "subs_Lk9jH7gF5dS3aZ1xC9vB7nM5";
    const target = { duplicateId: "dup-1", providerSubscriptionId: SUBS };

    it("cancels the duplicate at AbacatePay and records it; the response stays 200", async () => {
      const d = deps("duplicate_subscription");
      d.duplicateCancelTarget.mockResolvedValue(target);
      const res = await handleAbacatePayWebhook(delivery(asTestMode(events.completed_pix)), d);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ received: true, outcome: "duplicate_subscription" });
      expect(d.duplicateCancelTarget).toHaveBeenCalledWith(SUBS, true, config);
      expect(d.cancelDuplicate).toHaveBeenCalledWith(SUBS, config);
      expect(d.recordDuplicateCancel).toHaveBeenCalledWith(
        { duplicateId: "dup-1", ok: true, error: undefined },
        config,
      );
    });

    it("a failed cancellation is recorded and answers 502 so AbacatePay redelivers", async () => {
      const d = deps("duplicate_subscription");
      d.duplicateCancelTarget.mockResolvedValue(target);
      d.cancelDuplicate.mockResolvedValue({ ok: false, error: "http_500" });
      const res = await handleAbacatePayWebhook(delivery(asTestMode(events.completed_pix)), d);
      expect(res.status).toBe(502);
      expect(d.recordDuplicateCancel).toHaveBeenCalledWith(
        { duplicateId: "dup-1", ok: false, error: "http_500" },
        config,
      );
    });

    it("the redelivery retries the cancellation (event already stored = 'duplicate')", async () => {
      const d = deps("duplicate");
      d.duplicateCancelTarget.mockResolvedValue(target);
      const res = await handleAbacatePayWebhook(delivery(asTestMode(events.completed_pix)), d);
      expect(res.status).toBe(200);
      expect(d.cancelDuplicate).toHaveBeenCalledTimes(1);
    });

    it("a charge on an already cancelled duplicate: nothing left to cancel, 200", async () => {
      const d = deps("duplicate_charged");
      const res = await handleAbacatePayWebhook(delivery(asTestMode(events.completed_pix)), d);
      expect(res.status).toBe(200);
      expect(d.cancelDuplicate).not.toHaveBeenCalled();
    });

    it("normal events never cancel anything (the legitimate subscription is never targeted)", async () => {
      for (const outcome of ["activated", "renewed", "cancelled", "trial_started"]) {
        const d = deps(outcome);
        expect(
          (await handleAbacatePayWebhook(delivery(asTestMode(events.completed_pix)), d)).status,
        ).toBe(200);
        expect(d.duplicateCancelTarget).not.toHaveBeenCalled();
        expect(d.cancelDuplicate).not.toHaveBeenCalled();
      }
    });

    it("a redelivered normal event with the lookup unavailable (migration not applied) still answers 200", async () => {
      const d = deps("duplicate");
      d.duplicateCancelTarget.mockRejectedValue(new Error("function missing"));
      expect(
        (await handleAbacatePayWebhook(delivery(asTestMode(events.completed_pix)), d)).status,
      ).toBe(200);
      expect(d.cancelDuplicate).not.toHaveBeenCalled();
    });
  });
});

describe("cancelPolicy (documented values only: NOW, NEXT_CYCLE)", () => {
  const cancelled = (cancelPolicy: unknown) => ({
    ...events.cancelled_card_now,
    data: {
      ...events.cancelled_card_now.data,
      subscription: { ...events.cancelled_card_now.data.subscription, cancelPolicy },
    },
  });
  const deps = () => ({
    config,
    fetchSubscription: vi.fn(async () => ({
      ...period,
      checkoutId: events.cancelled_card_now.data.checkout.id,
    })),
    applyEvent: vi.fn(async () => ({ outcome: "cancelled" })),
    duplicateCancelTarget: vi.fn(async () => null),
    cancelDuplicate: vi.fn(async () => ({ ok: true })),
    recordDuplicateCancel: vi.fn(async () => undefined),
  });

  it("normalizes the documented values, case-insensitively", () => {
    for (const [raw, expected] of [
      ["NOW", "NOW"],
      ["next_cycle", "NEXT_CYCLE"],
      [" Now ", "NOW"],
      [null, null],
    ] as const) {
      const r = normalizeAbacatePayEvent(cancelled(raw));
      expect(r.kind).toBe("event");
      if (r.kind === "event") expect(r.event.cancelPolicy).toBe(expected);
    }
  });

  it("an undocumented policy on a cancellation is unsupported, never guessed", () => {
    expect(normalizeAbacatePayEvent(cancelled("IMMEDIATELY"))).toEqual({
      kind: "unsupported",
      reason: "unknown_cancel_policy",
      eventId: events.cancelled_card_now.id,
    });
  });

  it("an undocumented policy on another event is dropped, the event still applies", () => {
    const renewed = {
      ...events.renewed_card,
      data: {
        ...events.renewed_card.data,
        subscription: { ...events.renewed_card.data.subscription, cancelPolicy: "WHATEVER" },
      },
    };
    const r = normalizeAbacatePayEvent(renewed);
    expect(r.kind).toBe("event");
    if (r.kind === "event") expect(r.event.cancelPolicy).toBeNull();
  });

  it("webhook: unknown policy → 503 (redelivered), nothing read or applied, no payload logged", async () => {
    const d = deps();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = await handleAbacatePayWebhook(delivery(asTestMode(cancelled("IMMEDIATELY"))), d);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unsupported_event_value", reason: "unknown_cancel_policy" });
    expect(d.fetchSubscription).not.toHaveBeenCalled();
    expect(d.applyEvent).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      "[billing] unsupported event value",
      events.cancelled_card_now.id,
      "unknown_cancel_policy",
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain("@");
    warn.mockRestore();
  });

  it("webhook: a documented policy is applied as before", async () => {
    const d = deps();
    const res = await handleAbacatePayWebhook(delivery(asTestMode(cancelled("NEXT_CYCLE"))), d);
    expect(res.status).toBe(200);
    expect(d.applyEvent).toHaveBeenCalledTimes(1);
    expect(d.applyEvent.mock.calls[0][0]).toMatchObject({ cancel_policy: "NEXT_CYCLE" });
  });

  it("a forged delivery with an unknown policy is still refused first (401)", async () => {
    const d = deps();
    const res = await handleAbacatePayWebhook(
      delivery(asTestMode(cancelled("IMMEDIATELY")), { signature: "x" }),
      d,
    );
    expect(res.status).toBe(401);
  });
});

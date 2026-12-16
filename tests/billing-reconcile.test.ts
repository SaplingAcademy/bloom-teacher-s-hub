import { describe, expect, it, vi } from "vitest";
import {
  decideReconciliation,
  parseGatewayCheckout,
  parseGatewaySubscription,
  parseGatewaySubscriptionList,
  reconcileEventId,
  runStatus,
  type GatewaySubscription,
  type ReconcileCandidate,
} from "@/lib/billing/reconcile";
import {
  handleReconcileCron,
  readReconcileConfig,
  ReconcileReadError,
  runBillingReconciliation,
  type ReconcileConfig,
  type ReconcileConfigResult,
  type ReconcileDeps,
} from "@/lib/billing/reconcile.server";
import {
  BillingAdminError,
  reprocessBillingEvent,
  resolveBillingAlert,
  runBillingReconciliationAsAdmin,
  type BillingAdminDeps,
} from "@/lib/billing/reconcile-admin.server";

const NOW = new Date("2026-12-07T12:00:00.000Z");
const at = (days: number) => new Date(NOW.getTime() + days * 86_400_000).toISOString();

const candidate = (over: Partial<ReconcileCandidate> = {}): ReconcileCandidate => ({
  id: "11111111-1111-4111-8111-111111111111",
  teacher_id: "22222222-2222-4222-8222-222222222222",
  dev_mode: true,
  status: "active",
  method: "CARD",
  with_trial: false,
  provider_checkout_id: "bill_1",
  provider_subscription_id: "subs_1",
  current_period_end: at(0.1),
  trial_ends_at: null,
  cancel_requested_at: null,
  cancelled_at: null,
  last_event_at: at(-30),
  created_at: at(-30),
  duplicate_id: null,
  duplicate_cancel_status: null,
  duplicate_refund_status: null,
  ...over,
});

const gateway = (over: Partial<GatewaySubscription> = {}): GatewaySubscription => ({
  id: "subs_1",
  status: "ACTIVE",
  devMode: true,
  checkoutId: "bill_1",
  method: "CARD",
  amountCents: 8900,
  trialEndsAt: null,
  periodStart: at(0),
  periodEnd: at(30),
  nextChargeAt: at(30),
  canceledAt: null,
  cancelPolicy: null,
  cancelledDueTo: null,
  updatedAt: at(0),
  ...over,
});

/** Cancelled at AbacatePay (NOW): a fact the reconciliation may apply (it only reduces access). */
const cancelledGateway = (over: Partial<GatewaySubscription> = {}) =>
  gateway({
    status: "CANCELLED",
    cancelPolicy: "NOW",
    canceledAt: at(-0.5),
    updatedAt: at(-0.5),
    ...over,
  });

const sub = (over: Partial<GatewaySubscription> = {}) => ({
  kind: "subscription" as const,
  subscription: gateway(over),
});

describe("parse do gateway (tolerante)", () => {
  it("lê os campos documentados e ignora os desconhecidos", () => {
    const parsed = parseGatewaySubscription({
      id: "subs_x",
      status: "cancelled",
      devMode: false,
      checkoutId: "bill_x",
      method: "pix",
      amount: 8900,
      trialEndsAt: null,
      updatedAt: "2026-12-01T00:00:00Z",
      extra: { nested: true },
    });
    expect(parsed).toMatchObject({
      id: "subs_x",
      status: "CANCELLED",
      devMode: false,
      method: "PIX",
      periodEnd: null,
    });
    expect(parseGatewaySubscription({ id: "bill_x" })).toBeNull();
    expect(parseGatewaySubscription({ id: "subs_y", status: "WHATEVER" })?.status).toBe("UNKNOWN");
    expect(parseGatewaySubscriptionList({ data: [{ id: "subs_a" }, { id: "nope" }] })).toHaveLength(
      1,
    );
    expect(parseGatewaySubscriptionList({ data: {} })).toBeNull();
    expect(
      parseGatewayCheckout({ data: { id: "bill_1", status: "paid", paidAmount: 8900 } }),
    ).toEqual({
      id: "bill_1",
      status: "PAID",
      paidAmountCents: 8900,
      devMode: null,
    });
  });
});

describe("decisão da conciliação", () => {
  it("período novo no gateway (só datas/ACTIVE) nunca comprova pagamento: só pendência", () => {
    const d = decideReconciliation(candidate(), sub(), NOW);
    expect(d.result).toBe("payment_unconfirmed");
    expect(d.correction).toBeNull();
    expect(d.divergences.map((x) => x.reason)).toEqual(["gateway_period_without_payment_proof"]);
  });

  it("cancelamento no gateway sem webhook: aplicado; mesmo fato → mesmo id (idempotente)", () => {
    const d = decideReconciliation(candidate(), sub(cancelledGateway()), NOW);
    expect(d.result).toBe("cancellation_recovered");
    expect(d.correction).toMatchObject({
      event_type: "subscription.cancelled",
      subscription_id: "subs_1",
      checkout_id: "bill_1",
      cancel_policy: "NOW",
      source: "reconciliation",
    });
    expect(d.correction!.event_id).toBe(
      reconcileEventId("subscription.cancelled", "subs_1", at(-0.5)),
    );
    const later = decideReconciliation(
      candidate(),
      sub(cancelledGateway()),
      new Date(NOW.getTime() + 3_600_000),
    );
    expect(later.correction!.event_id).toBe(d.correction!.event_id);
  });

  it("sem período no gateway nada é concedido (somente pendência quando vencido)", () => {
    const d = decideReconciliation(
      candidate({ current_period_end: at(-3) }),
      sub({ periodEnd: null }),
      NOW,
    );
    expect(d.correction).toBeNull();
    expect(d.divergences.map((x) => x.reason)).toEqual(["overdue_no_gateway_period"]);
    expect(decideReconciliation(candidate(), sub({ periodEnd: null }), NOW).result).toBe(
      "consistent",
    );
  });

  it("período do gateway igual ao do Bloom: consistente", () => {
    expect(decideReconciliation(candidate({ current_period_end: at(30) }), sub(), NOW).result).toBe(
      "consistent",
    );
  });

  it("cancelamento não recebido: aplica o cancelamento confirmado", () => {
    const d = decideReconciliation(
      candidate(),
      sub({ status: "CANCELLED", canceledAt: at(-1), cancelPolicy: "NOW" }),
      NOW,
    );
    expect(d.correction).toMatchObject({
      event_type: "subscription.cancelled",
      canceled_at: at(-1),
      cancel_policy: "NOW",
    });
  });

  it("cancelamento com cancelPolicy não documentada: só pendência crítica, nada é aplicado", () => {
    const d = decideReconciliation(
      candidate(),
      sub({ status: "CANCELLED", canceledAt: at(-1), cancelPolicy: "IMMEDIATELY" }),
      NOW,
    );
    expect(d.correction).toBeNull();
    expect(d.divergences[0]).toMatchObject({
      reason: "unknown_cancel_policy",
      severity: "critical",
    });
  });

  it("cancelPolicy em minúsculas é normalizada antes de aplicar", () => {
    const d = decideReconciliation(
      candidate(),
      sub({ status: "CANCELLED", canceledAt: at(-1), cancelPolicy: "next_cycle" }),
      NOW,
    );
    expect(d.correction).toMatchObject({ cancel_policy: "NEXT_CYCLE" });
  });

  it("cancelada no Bloom e ativa no gateway: pendência crítica, nunca reativa", () => {
    const d = decideReconciliation(candidate({ status: "cancelled" }), sub(), NOW);
    expect(d.correction).toBeNull();
    expect(d.divergences[0]).toMatchObject({
      reason: "active_at_gateway_cancelled_in_bloom",
      severity: "critical",
    });
  });

  it("ambiente, assinatura ou checkout divergentes: nada é alterado", () => {
    for (const [over, reason] of [
      [{ devMode: false }, "environment_mismatch"],
      [{ id: "subs_outra" }, "subscription_mismatch"],
      [{ checkoutId: "bill_outro" }, "checkout_mismatch"],
    ] as const) {
      const d = decideReconciliation(candidate(), sub(over), NOW);
      expect(d.correction).toBeNull();
      expect(d.cancelDuplicate).toBe(false);
      expect(d.divergences[0].reason).toBe(reason);
    }
  });

  it("assinatura não encontrada no gateway: pendência, sem correção", () => {
    const d = decideReconciliation(candidate(), { kind: "not_found" }, NOW);
    expect(d.correction).toBeNull();
    expect(d.divergences[0].reason).toBe("not_found_at_gateway");
  });

  it("teste grátis encerrado com ciclo no gateway: nunca ativa por datas; sem ciclo: pendência", () => {
    const trialing = candidate({
      status: "trialing",
      trial_ends_at: at(-0.5),
      current_period_end: null,
    });
    const ended = decideReconciliation(trialing, sub(), NOW);
    expect(ended.correction).toBeNull();
    expect(ended.result).toBe("payment_unconfirmed");
    expect(ended.divergences[0].reason).toBe("gateway_period_without_payment_proof");
    const late = candidate({ status: "trialing", trial_ends_at: at(-2), current_period_end: null });
    expect(decideReconciliation(late, sub({ periodEnd: null }), NOW).divergences[0].reason).toBe(
      "trial_ended_without_charge",
    );
    const inTrial = candidate({ status: "trialing", trial_ends_at: at(2) });
    expect(decideReconciliation(inTrial, sub(), NOW).correction).toBeNull();
  });

  it("duplicata: ativa no gateway → retentativa do cancelamento (regra aprovada); cancelada → confirma", () => {
    const dup = candidate({ status: "duplicate", duplicate_cancel_status: "failed" });
    expect(decideReconciliation(dup, sub(), NOW).cancelDuplicate).toBe(true);
    const cancelled = decideReconciliation(dup, sub({ status: "CANCELLED" }), NOW);
    expect(cancelled.correction?.event_type).toBe("subscription.cancelled");
    expect(cancelled.cancelDuplicate).toBe(false);
    const requested = decideReconciliation(
      candidate({ status: "duplicate", duplicate_cancel_status: "cancel_requested" }),
      sub(),
      NOW,
    );
    expect(requested.cancelDuplicate).toBe(false);
    expect(requested.divergences[0]).toMatchObject({
      reason: "duplicate_still_active",
      severity: "critical",
    });
  });

  it("legítima nunca é cancelada pela conciliação", () => {
    for (const status of ["active", "trialing", "grace", "cancelled"] as const) {
      expect(decideReconciliation(candidate({ status }), sub(), NOW).cancelDuplicate).toBe(false);
    }
  });

  describe("checkout pendente", () => {
    const pending = candidate({
      status: "pending",
      provider_subscription_id: null,
      current_period_end: null,
    });
    const paid = { id: "bill_1", status: "PAID", paidAmountCents: 8900, devMode: true };

    it("pago com valor > 0 e ciclo atual: recupera a ativação com o valor pago", () => {
      const d = decideReconciliation(
        pending,
        { kind: "checkout", subscriptions: [gateway()], checkout: paid },
        NOW,
      );
      expect(d.correction).toMatchObject({
        event_type: "subscription.completed",
        payment_amount_cents: 8900,
        checkout_id: "bill_1",
      });
    });

    it("checkout não pago ou de R$ 0 sem teste: nada é concedido", () => {
      for (const checkout of [
        { ...paid, status: "PENDING" },
        { ...paid, paidAmountCents: 0 },
        null,
      ]) {
        const d = decideReconciliation(
          pending,
          { kind: "checkout", subscriptions: [gateway()], checkout },
          NOW,
        );
        expect(d.correction).toBeNull();
        expect(d.divergences[0].reason).toBe("unconfirmed_subscription");
      }
    });

    it("teste grátis só para checkout registrado com teste", () => {
      const sub = gateway({ trialEndsAt: at(4), periodEnd: null });
      const checkout = { ...paid, paidAmountCents: 0 };
      expect(
        decideReconciliation(
          { ...pending, with_trial: true },
          { kind: "checkout", subscriptions: [sub], checkout },
          NOW,
        ).correction,
      ).toMatchObject({ event_type: "subscription.trial_started", trial_ends_at: at(4) });
      expect(
        decideReconciliation(pending, { kind: "checkout", subscriptions: [sub], checkout }, NOW)
          .correction,
      ).toBeNull();
    });

    it("sem assinatura: segue pendente; várias: pendência crítica", () => {
      expect(
        decideReconciliation(pending, { kind: "checkout", subscriptions: [], checkout: null }, NOW)
          .result,
      ).toBe("still_pending");
      const many = decideReconciliation(
        pending,
        { kind: "checkout", subscriptions: [gateway(), gateway({ id: "subs_2" })], checkout: paid },
        NOW,
      );
      expect(many.correction).toBeNull();
      expect(many.divergences[0].severity).toBe("critical");
    });

    it("sandbox ≠ produção no checkout: não concede", () => {
      const d = decideReconciliation(
        pending,
        { kind: "checkout", subscriptions: [gateway()], checkout: { ...paid, devMode: false } },
        NOW,
      );
      expect(d.correction).toBeNull();
    });
  });

  it("status final da execução", () => {
    expect(runStatus(10, 0)).toBe("ok");
    expect(runStatus(10, 3)).toBe("partial");
    expect(runStatus(2, 2)).toBe("failed");
  });
});

describe("configuração", () => {
  const base = {
    BILLING_RECONCILE_ENABLED: "true",
    ABACATEPAY_WEBHOOK_SECRET: "s".repeat(40),
    ABACATEPAY_API_KEY: "abc_dev_x",
    SUPABASE_SERVICE_ROLE_KEY: "srk",
    VITE_SUPABASE_URL: "https://example.supabase.co",
  };
  it("desligada por padrão e modo report por padrão", () => {
    expect(readReconcileConfig({ ...base, BILLING_RECONCILE_ENABLED: undefined })).toEqual({
      ok: false,
      reason: "disabled",
    });
    const on = readReconcileConfig(base);
    expect(on.ok && on.config.mode).toBe("report");
    expect(on.ok && on.config.devMode).toBe(true);
    const apply = readReconcileConfig({ ...base, BILLING_RECONCILE_MODE: "apply" });
    expect(apply.ok && apply.config.mode).toBe("apply");
  });
  it("chave de produção só onde o webhook aceita produção", () => {
    expect(readReconcileConfig({ ...base, ABACATEPAY_API_KEY: "abc_prod_x" })).toEqual({
      ok: false,
      reason: "production_disabled",
    });
    const prod = readReconcileConfig({
      ...base,
      ABACATEPAY_API_KEY: "abc_prod_x",
      ABACATEPAY_ALLOW_PRODUCTION: "true",
      VERCEL_ENV: "production",
    });
    expect(prod.ok && prod.config.devMode).toBe(false);
    expect(readReconcileConfig({ ...base, ABACATEPAY_API_KEY: "outra" })).toEqual({
      ok: false,
      reason: "not_configured",
    });
  });
});

const reconcileConfig = (mode: "report" | "apply" = "apply"): ReconcileConfigResult => ({
  ok: true,
  config: {
    billing: {
      webhookSecret: "s".repeat(40),
      apiKey: "abc_dev_x",
      supabaseUrl: "https://example.supabase.co",
      serviceRoleKey: "srk",
      allowProduction: false,
    },
    mode,
    devMode: true,
    batch: 100,
    budgetMs: 45_000,
  } satisfies ReconcileConfig,
});

function deps(over: Partial<ReconcileDeps> = {}) {
  const d = {
    now: () => NOW,
    begin: vi.fn(async () => "run-1" as string | null),
    finish: vi.fn(async () => undefined),
    scan: vi.fn(async () => 0),
    candidates: vi.fn(async () => [candidate()]),
    recordCheck: vi.fn(async () => undefined),
    raiseAlert: vi.fn(async () => undefined),
    getSubscription: vi.fn(async () => cancelledGateway() as GatewaySubscription | "not_found"),
    listCheckoutSubscriptions: vi.fn(async () => [] as GatewaySubscription[]),
    getCheckout: vi.fn(async () => null),
    applyEvent: vi.fn(async () => ({ outcome: "cancelled" })),
    duplicateCancel: {
      duplicateCancelTarget: vi.fn(async () => ({
        duplicateId: "dup-1",
        providerSubscriptionId: "subs_1",
      })),
      cancelDuplicate: vi.fn(async () => ({ ok: true })),
      recordDuplicateCancel: vi.fn(async () => undefined),
    },
    ...over,
  };
  return d;
}

describe("execução da conciliação", () => {
  it("desligada: não toca em nada", async () => {
    const d = deps();
    const r = await runBillingReconciliation(
      { trigger: "cron" },
      { ...d, config: { ok: false, reason: "disabled" } },
    );
    expect(r.status).toBe("disabled");
    expect(d.begin).not.toHaveBeenCalled();
  });

  it("modo apply: aplica a correção, registra webhook perdido e a verificação", async () => {
    const d = deps();
    const r = await runBillingReconciliation(
      { trigger: "cron" },
      { ...d, config: reconcileConfig() },
    );
    expect(r).toMatchObject({ status: "ok", checked: 1, corrected: 1, errors: 0 });
    expect(d.applyEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event_type: "subscription.cancelled" }),
      expect.anything(),
    );
    expect(d.raiseAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "lost_webhook",
        details: expect.objectContaining({ outcome: "cancelled" }),
      }),
      expect.anything(),
    );
    expect(d.recordCheck).toHaveBeenCalledWith(
      expect.objectContaining({ result: "cancellation_recovered", error: false }),
      expect.anything(),
    );
    expect(d.finish).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ok", corrected: 1 }),
      expect.anything(),
    );
  });

  it("modo report (padrão): só propõe; nada é aplicado nem cancelado", async () => {
    const d = deps({
      candidates: vi.fn(async () => [
        candidate(),
        candidate({
          id: "dup",
          status: "duplicate",
          duplicate_cancel_status: "failed",
          provider_subscription_id: "subs_1",
        }),
      ]),
    });
    const r = await runBillingReconciliation(
      { trigger: "cron" },
      { ...d, config: reconcileConfig("report") },
    );
    expect(r).toMatchObject({ corrected: 0, proposed: 2 });
    expect(d.applyEvent).not.toHaveBeenCalled();
    expect(d.duplicateCancel.cancelDuplicate).not.toHaveBeenCalled();
  });

  it("evento duplicado/atrasado: outcome 'duplicate' conta como já corrigido", async () => {
    const d = deps({ applyEvent: vi.fn(async () => ({ outcome: "duplicate" })) });
    const r = await runBillingReconciliation(
      { trigger: "cron" },
      { ...d, config: reconcileConfig() },
    );
    expect(r.corrected).toBe(1);
  });

  it("correção recusada pelo banco (ex.: fora de ordem) vira divergência", async () => {
    const d = deps({ applyEvent: vi.fn(async () => ({ outcome: "ignored_stale" })) });
    await runBillingReconciliation({ trigger: "cron" }, { ...d, config: reconcileConfig() });
    expect(d.raiseAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "divergence",
        key: expect.stringContaining("correction_ignored_stale"),
      }),
      expect.anything(),
    );
  });

  it("falha temporária da API: marca a assinatura, segue com as outras, execução parcial", async () => {
    const d = deps({
      candidates: vi.fn(async () => [
        candidate(),
        candidate({ id: "b", provider_subscription_id: "subs_b" }),
      ]),
      getSubscription: vi.fn(async (id: string) => {
        if (id === "subs_1") throw new ReconcileReadError("http_503");
        return gateway({ id: "subs_b", periodEnd: null });
      }),
    });
    const r = await runBillingReconciliation(
      { trigger: "cron" },
      { ...d, config: reconcileConfig() },
    );
    expect(r).toMatchObject({ status: "partial", checked: 2, errors: 1 });
    expect(d.recordCheck).toHaveBeenCalledWith(
      expect.objectContaining({ result: "read_failed:http_503", error: true }),
      expect.anything(),
    );
    expect(d.applyEvent).not.toHaveBeenCalled();
  });

  it("falha da conciliação (banco indisponível no meio): encerra como failed", async () => {
    const d = deps({
      candidates: vi.fn(async () => {
        throw new Error("db down");
      }),
    });
    const r = await runBillingReconciliation(
      { trigger: "cron" },
      { ...d, config: reconcileConfig() },
    );
    expect(r.status).toBe("failed");
    expect(d.finish).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed" }),
      expect.anything(),
    );
  });

  it("duas execuções simultâneas: a segunda sai sem consultar nada", async () => {
    const d = deps({ begin: vi.fn(async () => null) });
    const r = await runBillingReconciliation(
      { trigger: "cron" },
      { ...d, config: reconcileConfig() },
    );
    expect(r.status).toBe("busy");
    expect(d.candidates).not.toHaveBeenCalled();
    expect(d.getSubscription).not.toHaveBeenCalled();
  });

  it("sandbox/produção: candidato de outro ambiente nunca é consultado", async () => {
    const d = deps({ candidates: vi.fn(async () => [candidate({ dev_mode: false })]) });
    const r = await runBillingReconciliation(
      { trigger: "cron" },
      { ...d, config: reconcileConfig() },
    );
    expect(r.checked).toBe(0);
    expect(d.getSubscription).not.toHaveBeenCalled();
  });

  it("isolamento: cada pendência usa só a assinatura que a gerou", async () => {
    const other = candidate({
      id: "33333333-3333-4333-8333-333333333333",
      teacher_id: "44444444-4444-4444-8444-444444444444",
      provider_subscription_id: "subs_x",
      provider_checkout_id: "bill_x",
    });
    const d = deps({
      candidates: vi.fn(async () => [candidate(), other]),
      getSubscription: vi.fn(async (id: string) =>
        id === "subs_x"
          ? gateway({ id: "subs_x", checkoutId: "bill_x", devMode: false })
          : cancelledGateway(),
      ),
    });
    await runBillingReconciliation({ trigger: "cron" }, { ...d, config: reconcileConfig() });
    const divergence = d.raiseAlert.mock.calls
      .map((c) => c[0])
      .find((a) => a.kind === "divergence")!;
    expect(divergence.subscriptionId).toBe(other.id);
    expect(divergence.key).toContain(other.id);
    expect(d.applyEvent).toHaveBeenCalledTimes(1);
  });

  it("pendente que vira duplicata: cancela só a duplicata pela regra existente", async () => {
    const pending = candidate({
      status: "pending",
      provider_subscription_id: null,
      current_period_end: null,
    });
    const d = deps({
      candidates: vi.fn(async () => [pending]),
      listCheckoutSubscriptions: vi.fn(async () => [gateway()]),
      getCheckout: vi.fn(async () => ({
        id: "bill_1",
        status: "PAID",
        paidAmountCents: 8900,
        devMode: true,
      })),
      applyEvent: vi.fn(async () => ({ outcome: "duplicate_subscription" })),
    });
    await runBillingReconciliation({ trigger: "cron" }, { ...d, config: reconcileConfig() });
    expect(d.duplicateCancel.duplicateCancelTarget).toHaveBeenCalledWith(
      "subs_1",
      true,
      expect.anything(),
    );
    expect(d.duplicateCancel.cancelDuplicate).toHaveBeenCalledTimes(1);
  });

  it("limite de tempo: para de iniciar consultas (o restante vai primeiro na próxima)", async () => {
    let t = NOW.getTime();
    const d = deps({
      now: () => new Date((t += 30_000)),
      candidates: vi.fn(async () => [candidate(), candidate({ id: "b" }), candidate({ id: "c" })]),
    });
    const r = await runBillingReconciliation(
      { trigger: "cron" },
      { ...d, config: reconcileConfig() },
    );
    expect(r.checked).toBeLessThan(3);
  });
});

describe("endpoint do cron", () => {
  const secret = "c".repeat(40);
  const req = (auth?: string) =>
    new Request("https://bloom.example/api/cron/billing-reconcile", {
      headers: auth ? { Authorization: auth } : {},
    });

  it("503 desligado ou sem CRON_SECRET forte", async () => {
    expect(
      (
        await handleReconcileCron(req(`Bearer ${secret}`), {
          config: { ok: false, reason: "disabled" },
          cronSecret: secret,
        })
      ).status,
    ).toBe(503);
    expect(
      (
        await handleReconcileCron(req("Bearer curto"), {
          config: reconcileConfig(),
          cronSecret: "curto",
        })
      ).status,
    ).toBe(503);
  });
  it("401 sem o segredo certo; 200 com contagens apenas", async () => {
    const d = deps();
    expect(
      (await handleReconcileCron(req(), { ...d, config: reconcileConfig(), cronSecret: secret }))
        .status,
    ).toBe(401);
    expect(
      (
        await handleReconcileCron(req("Bearer errado"), {
          ...d,
          config: reconcileConfig(),
          cronSecret: secret,
        })
      ).status,
    ).toBe(401);
    expect(d.begin).not.toHaveBeenCalled();
    const ok = await handleReconcileCron(req(`Bearer ${secret}`), {
      ...d,
      config: reconcileConfig(),
      cronSecret: secret,
    });
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(Object.keys(body).sort()).toEqual([
      "alerts",
      "checked",
      "corrected",
      "devMode",
      "errors",
      "mode",
      "proposed",
      "runId",
      "status",
    ]);
    expect(JSON.stringify(body)).not.toContain("abc_dev_x");
  });
});

describe("ações administrativas", () => {
  const adminConfig = {
    billing: {
      webhookSecret: "s".repeat(40),
      apiKey: "abc_dev_x",
      supabaseUrl: "https://example.supabase.co",
      serviceRoleKey: "srk",
      allowProduction: false,
    },
    publishableKey: "pk",
  };
  const admin = (
    isSuperAdmin: boolean,
    over: Partial<BillingAdminDeps> = {},
  ): Partial<BillingAdminDeps> => ({
    config: adminConfig,
    identify: vi.fn(async () => ({ userId: "55555555-5555-4555-8555-555555555555", isSuperAdmin })),
    rpc: vi.fn(async () => ({
      data: { outcome: "activated", previous_outcome: "unknown_checkout" },
      error: null,
    })),
    runReconciliation: vi.fn(async () => ({
      status: "ok" as const,
      mode: "report" as const,
      devMode: true,
      checked: 0,
      corrected: 0,
      proposed: 0,
      alerts: 0,
      errors: 0,
      runId: "r",
    })),
    ...over,
  });

  it("exige sessão e super_admin; o id do admin vem da sessão, nunca do navegador", async () => {
    await expect(
      reprocessBillingEvent(undefined, { eventId: "ev_1" }, admin(true)),
    ).rejects.toMatchObject({ code: "BILLING_ADMIN_AUTH_REQUIRED" });
    const teacher = admin(false);
    await expect(
      reprocessBillingEvent("Bearer t", { eventId: "ev_1" }, teacher),
    ).rejects.toMatchObject({ code: "BILLING_ADMIN_FORBIDDEN" });
    expect(teacher.rpc).not.toHaveBeenCalled();
    const ok = admin(true);
    await expect(
      reprocessBillingEvent("Bearer t", { eventId: "ev_1", note: "ok" }, ok),
    ).resolves.toEqual({ outcome: "activated", previousOutcome: "unknown_checkout" });
    expect(ok.rpc).toHaveBeenCalledWith(
      "billing_admin_reprocess_event",
      { p_event_id: "ev_1", p_admin_id: "55555555-5555-4555-8555-555555555555", p_note: "ok" },
      adminConfig,
    );
  });

  it("valida entradas e devolve códigos estáveis", async () => {
    await expect(
      reprocessBillingEvent("Bearer t", { eventId: "x; drop table" }, admin(true)),
    ).rejects.toBeInstanceOf(BillingAdminError);
    await expect(
      resolveBillingAlert("Bearer t", { alertId: "nope", note: "nota" }, admin(true)),
    ).rejects.toMatchObject({ code: "BILLING_ADMIN_INVALID_INPUT" });
    await expect(
      resolveBillingAlert(
        "Bearer t",
        { alertId: "55555555-5555-4555-8555-555555555555", note: "" },
        admin(true),
      ),
    ).rejects.toMatchObject({ code: "BILLING_ADMIN_INVALID_INPUT" });
    const missing = admin(true, {
      rpc: vi.fn(async () => ({
        data: null,
        error: { code: "P0001", message: "BILLING_EVENT_NOT_STORED" },
      })),
    });
    await expect(
      reprocessBillingEvent("Bearer t", { eventId: "ev_9" }, missing),
    ).rejects.toMatchObject({ code: "BILLING_ADMIN_EVENT_NOT_FOUND" });
    await expect(
      reprocessBillingEvent("Bearer t", { eventId: "ev_9" }, admin(true, { config: null })),
    ).rejects.toMatchObject({ code: "BILLING_ADMIN_UNAVAILABLE" });
  });

  it("execução manual pelo administrador é auditada", async () => {
    const ok = admin(true, { rpc: vi.fn(async () => ({ data: null, error: null })) });
    await runBillingReconciliationAsAdmin("Bearer t", ok);
    expect(ok.runReconciliation).toHaveBeenCalledWith("55555555-5555-4555-8555-555555555555");
    expect(ok.rpc).toHaveBeenCalledWith(
      "billing_admin_record_action",
      expect.objectContaining({ p_action: "run_reconcile" }),
      adminConfig,
    );
  });
});

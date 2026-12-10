import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  AccountDeletionError,
  auditErrorCode,
  deleteMyAccount,
  getAccountDeletionPreview,
  handleAccountDeletionCleanupCron,
  isCancelledAtGateway,
  type AccountDeletionDeps,
  type BillingRow,
} from "../src/lib/account/account-deletion.server";
import type { GatewaySubscription } from "../src/lib/billing/reconcile";

const NOW = new Date("2026-12-08T12:00:00Z");
const fresh = `x.${Buffer.from(JSON.stringify({ amr: [{ method: "password", timestamp: NOW.getTime() / 1000 - 60 }] })).toString("base64url")}.s`;
const stale = `x.${Buffer.from(JSON.stringify({ amr: [{ method: "password", timestamp: NOW.getTime() / 1000 - 7200 }] })).toString("base64url")}.s`;
const config = { devMode: false } as never;

const row = (over: Partial<BillingRow>): BillingRow => ({
  id: "sub-1",
  devMode: false,
  status: "active",
  providerSubscriptionId: "subs_1",
  providerCheckoutId: "bill_1",
  cancelRequestedAt: null,
  createdAt: "2026-10-01T00:00:00Z",
  trialEndsAt: null,
  currentPeriodEnd: "2026-12-20T00:00:00Z",
  ...over,
});
const gsub = (status: GatewaySubscription["status"], over: Partial<GatewaySubscription> = {}) =>
  ({ id: "subs_1", status, devMode: false, canceledAt: null, ...over }) as GatewaySubscription;
const checkout = (status: string) => ({
  id: "bill_1",
  status,
  paidAmountCents: null,
  devMode: false,
});

const QUEUE = [
  { request_id: "req-1", bucket_id: "contracts", name: "teacher-1/c/a.pdf" },
  { request_id: "req-1", bucket_id: "resources", name: "teacher-1/x.pdf" },
];

function setup(rows: BillingRow[] = [], over: Partial<AccountDeletionDeps> = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const order: string[] = [];
  const gateway = {
    // default: AbacatePay reports ACTIVE until the cancellation, then CANCELLED
    getSubscription: vi.fn(async () => gsub(cancelledAt ? "CANCELLED" : "ACTIVE")),
    listCheckoutSubscriptions: vi.fn(async () => [] as GatewaySubscription[]),
    getCheckout: vi.fn(async () => checkout("EXPIRED")),
  };
  let cancelledAt = false;
  const deps: AccountDeletionDeps = {
    now: () => NOW,
    identify: vi.fn().mockResolvedValue({ userId: "teacher-1" }),
    billingConfig: () => config,
    listBilling: vi.fn().mockResolvedValue(rows),
    cancelAtProvider: vi.fn(async () => {
      cancelledAt = true;
      order.push("cancel");
      return { ok: true } as const;
    }),
    deleteCheckout: vi.fn(async () => {
      order.push("delete-checkout");
      return { ok: true };
    }),
    gateway: () => gateway as never,
    removeFiles: vi.fn(async (bucket: string) => {
      order.push(`remove:${bucket}`);
      return true;
    }),
    log: vi.fn(),
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      order.push(fn);
      if (fn === "account_deletion_begin")
        return { data: { busy: false, request_id: "req-1", attempt: 1 }, error: null };
      if (fn === "account_deletion_storage_pending") return { data: QUEUE, error: null };
      if (fn === "account_deletion_execute")
        return { data: { completed: true, files_queued: 2 }, error: null };
      if (fn === "account_deletion_storage_done") return { data: 0, error: null };
      return { data: true, error: null };
    }),
    ...over,
  };
  return {
    deps,
    calls,
    gateway,
    order,
    names: () => calls.map((c) => `${c.fn}${c.args.p_status ? `:${c.args.p_status}` : ""}`),
  };
}

const run = (deps: AccountDeletionDeps, bearer = fresh, word: unknown = "EXCLUIR") =>
  deleteMyAccount(`Bearer ${bearer}`, word, deps);
const code = (promise: Promise<unknown>) =>
  promise.then(
    () => "ok",
    (e) => (e instanceof AccountDeletionError ? e.code : String(e)),
  );
const pendingCheckout = (over: Partial<BillingRow> = {}) =>
  row({
    id: "chk-1",
    status: "pending",
    providerSubscriptionId: null,
    createdAt: "2026-11-01T00:00:00Z", // 37 days old: the age never decides
    ...over,
  });

describe("deleteMyAccount — order", () => {
  it("without billing: begin → billing confirmed → ONE database transaction → files removed after the commit", async () => {
    const { deps, names, order } = setup();
    await expect(run(deps)).resolves.toEqual({ deleted: true });
    expect(names()).toEqual([
      "account_deletion_begin",
      "account_deletion_mark:billing_cleared",
      "account_deletion_execute",
      "account_deletion_storage_pending",
      "account_deletion_storage_done",
      "account_deletion_storage_done",
    ]);
    expect(order.indexOf("remove:contracts")).toBeGreaterThan(
      order.indexOf("account_deletion_execute"),
    );
    expect(deps.cancelAtProvider).not.toHaveBeenCalled();
  });

  it("only the signed-in account: the id comes from the validated session, never from the browser", async () => {
    const { deps, calls } = setup();
    await run(deps);
    expect(calls[0].args).toEqual({ p_teacher: "teacher-1" });
    expect(await code(deleteMyAccount(undefined, "EXCLUIR", deps))).toBe(
      "ACCOUNT_DELETION_AUTH_REQUIRED",
    );
    const { deps: invalid } = setup([], { identify: vi.fn().mockResolvedValue(null) });
    expect(await code(run(invalid))).toBe("ACCOUNT_DELETION_AUTH_REQUIRED");
  });

  it("requires the typed confirmation and a recent sign-in", async () => {
    const { deps, calls } = setup();
    expect(await code(run(deps, fresh, "sim"))).toBe("ACCOUNT_DELETION_CONFIRMATION_REQUIRED");
    expect(await code(run(deps, stale))).toBe("ACCOUNT_DELETION_REAUTH_REQUIRED");
    expect(calls).toHaveLength(0);
  });
});

describe("deleteMyAccount — subscriptions confirmed at AbacatePay", () => {
  it("active subscription: cancelled, read again as CANCELLED, ids recorded; Modo Teste row ignored", async () => {
    const { deps, calls, gateway, order } = setup([
      row({}),
      row({ id: "old", status: "cancelled" }),
      row({ id: "dev", devMode: true, providerSubscriptionId: "subs_dev" }),
    ]);
    await expect(run(deps)).resolves.toEqual({ deleted: true });
    expect(deps.cancelAtProvider).toHaveBeenCalledTimes(1);
    expect(deps.cancelAtProvider).toHaveBeenCalledWith("subs_1", config);
    expect(gateway.getSubscription).toHaveBeenCalledTimes(2);
    expect(order.indexOf("cancel")).toBeLessThan(order.indexOf("account_deletion_execute"));
    expect(calls[1].args.p_summary).toEqual({
      resolved: ["sub-1"],
      checkouts_resolved: [],
      dev_mode: false,
      cancelled: 1,
      already_cancelled: 0,
      checkouts_deleted: 0,
    });
  });

  it("already cancelled at the gateway: nothing is cancelled again", async () => {
    const { deps, calls, gateway } = setup([row({ cancelRequestedAt: "2026-12-01T00:00:00Z" })]);
    gateway.getSubscription.mockResolvedValue(
      gsub("ACTIVE", { canceledAt: "2026-12-01T00:00:00Z" }),
    );
    await expect(run(deps)).resolves.toEqual({ deleted: true });
    expect(deps.cancelAtProvider).not.toHaveBeenCalled();
    expect(calls[1].args.p_summary).toMatchObject({ resolved: ["sub-1"], already_cancelled: 1 });
  });

  it("cancellation not confirmed (gateway still ACTIVE or not found): stops, nothing deleted", async () => {
    for (const after of [gsub("ACTIVE"), "not_found" as const]) {
      const { deps, names, gateway } = setup([row({})]);
      gateway.getSubscription.mockResolvedValueOnce(gsub("ACTIVE")).mockResolvedValueOnce(after);
      expect(await code(run(deps))).toBe("BILLING_CANCEL_UNCONFIRMED");
      expect(names()).toEqual(["account_deletion_begin", "account_deletion_mark:failed"]);
      expect(deps.removeFiles).not.toHaveBeenCalled();
    }
  });

  it("cancellation refused by AbacatePay: stops with the failure audited", async () => {
    const { deps, calls } = setup([row({})], {
      cancelAtProvider: vi
        .fn()
        .mockResolvedValue({ ok: false, definite: false, alreadyInactive: false }),
    });
    expect(await code(run(deps))).toBe("BILLING_CANCEL_FAILED");
    expect(calls[1].args).toMatchObject({ p_status: "failed", p_error: "BILLING_CANCEL_FAILED" });
    expect(deps.removeFiles).not.toHaveBeenCalled();
  });

  it("AbacatePay unreachable: stops before cancelling anything", async () => {
    const { deps, gateway, names } = setup([row({})]);
    gateway.getSubscription.mockRejectedValue(new Error("network"));
    expect(await code(run(deps))).toBe("BILLING_STATUS_UNAVAILABLE");
    expect(deps.cancelAtProvider).not.toHaveBeenCalled();
    expect(names()).not.toContain("account_deletion_execute");
  });

  it("production subscription seen from a test environment or missing billing config: stops", async () => {
    const { deps: sandbox } = setup([row({})], {
      billingConfig: () => ({ devMode: true }) as never,
    });
    expect(await code(run(sandbox))).toBe("BILLING_OTHER_ENVIRONMENT");
    const { deps: noConfig } = setup([row({})], { billingConfig: () => null });
    expect(await code(run(noConfig))).toBe("BILLING_UNAVAILABLE");
  });
});

describe("deleteMyAccount — pending checkouts confirmed at AbacatePay", () => {
  it("abandoned checkout (PENDING forever at AbacatePay, no subscription): closed at the gateway, read again, account deleted", async () => {
    const { deps, gateway, calls, order } = setup([pendingCheckout()]);
    gateway.getCheckout.mockResolvedValue(checkout("PENDING"));
    await expect(run(deps)).resolves.toEqual({ deleted: true });
    expect(deps.deleteCheckout).toHaveBeenCalledWith("bill_1", config);
    expect(deps.cancelAtProvider).not.toHaveBeenCalled();
    // read again after closing it: no subscription appeared in the meantime
    expect(gateway.listCheckoutSubscriptions).toHaveBeenCalledTimes(2);
    expect(calls[1].args.p_summary).toMatchObject({ checkouts_resolved: ["chk-1"], checkouts_deleted: 1 });
    expect(order.indexOf("delete-checkout")).toBeLessThan(order.indexOf("account_deletion_execute"));
  });

  it("payment in progress (subscription already created at AbacatePay, webhook not arrived): waits, nothing closed", async () => {
    const { deps, gateway, names } = setup([pendingCheckout()]);
    gateway.getCheckout.mockResolvedValue(checkout("PENDING"));
    gateway.listCheckoutSubscriptions.mockResolvedValue([gsub("ACTIVE")]);
    expect(await code(run(deps))).toBe("BILLING_CHECKOUT_PENDING");
    expect(deps.deleteCheckout).not.toHaveBeenCalled();
    expect(names()).toEqual(["account_deletion_begin", "account_deletion_mark:failed"]);
  });

  it("paid while it was being closed: the second read sees the subscription and stops", async () => {
    const { deps, gateway, names } = setup([pendingCheckout()]);
    gateway.getCheckout.mockResolvedValue(checkout("PENDING"));
    gateway.listCheckoutSubscriptions.mockResolvedValueOnce([]).mockResolvedValueOnce([gsub("ACTIVE")]);
    expect(await code(run(deps))).toBe("BILLING_CHECKOUT_PENDING");
    expect(names()).not.toContain("account_deletion_execute");
  });

  it("closing refused: resolved only if AbacatePay no longer has it payable", async () => {
    const cases: [string, unknown][] = [
      ["BILLING_CHECKOUT_PENDING", checkout("PENDING")], // still payable
      ["BILLING_CHECKOUT_UNCONFIRMED", checkout("PAID")], // paid without subscription: unknown
      ["ok", checkout("EXPIRED")],
      ["ok", null], // already deleted at the gateway (not found)
    ];
    for (const [expected, second] of cases) {
      const { deps, gateway, names } = setup([pendingCheckout()]);
      gateway.getCheckout.mockResolvedValueOnce(checkout("PENDING")).mockResolvedValueOnce(second as never);
      (deps.deleteCheckout as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false });
      expect(await code(run(deps))).toBe(expected);
      expect(names().includes("account_deletion_execute")).toBe(expected === "ok");
    }
  });

  it("checkout of another environment is never closed from this key", async () => {
    const { deps, gateway } = setup([pendingCheckout()]);
    gateway.getCheckout.mockResolvedValue({ ...checkout("PENDING"), devMode: true });
    expect(await code(run(deps))).toBe("BILLING_CHECKOUT_UNCONFIRMED");
    expect(deps.deleteCheckout).not.toHaveBeenCalled();
  });

  it("checkout the gateway reports as EXPIRED/CANCELLED: resolved and recorded", async () => {
    const { deps, calls } = setup([pendingCheckout()]);
    await expect(run(deps)).resolves.toEqual({ deleted: true });
    expect(calls[1].args.p_summary).toMatchObject({ checkouts_resolved: ["chk-1"] });
  });

  it("paid at the gateway but not registered in Bloom, unknown state, missing checkout or read failure: stops", async () => {
    const cases: [
      string,
      (g: ReturnType<typeof setup>["gateway"]) => void,
      Partial<BillingRow>?,
    ][] = [
      [
        "BILLING_CHECKOUT_PENDING",
        (g) => {
          g.getCheckout.mockResolvedValue(checkout("PAID"));
          g.listCheckoutSubscriptions.mockResolvedValue([gsub("ACTIVE")]);
        },
      ],
      ["BILLING_CHECKOUT_UNCONFIRMED", (g) => g.getCheckout.mockResolvedValue(checkout("PAID"))],
      ["BILLING_CHECKOUT_UNCONFIRMED", (g) => g.getCheckout.mockResolvedValue(null as never)],
      ["BILLING_CHECKOUT_UNCONFIRMED", () => undefined, { providerCheckoutId: null }],
      ["BILLING_STATUS_UNAVAILABLE", (g) => g.getCheckout.mockRejectedValue(new Error("http_500"))],
    ];
    for (const [expected, arrange, over] of cases) {
      const { deps, gateway, names } = setup([pendingCheckout(over)]);
      arrange(gateway);
      expect(await code(run(deps))).toBe(expected);
      expect(deps.cancelAtProvider).not.toHaveBeenCalled();
      expect(names()).not.toContain("account_deletion_execute");
    }
  });
});

describe("deleteMyAccount — database and Storage", () => {
  it("database failure: rolled back, NO file removed, failure audited with a stable code", async () => {
    const exec = setup();
    const base = exec.deps.rpc;
    exec.deps.rpc = vi.fn(async (fn: string, args: Record<string, unknown>) =>
      fn === "account_deletion_execute"
        ? { data: null, error: { code: "23503", message: "update or delete violates foreign key" } }
        : base(fn, args),
    );
    expect(await code(run(exec.deps))).toBe("ACCOUNT_DELETION_FAILED");
    expect(exec.deps.removeFiles).not.toHaveBeenCalled();
    expect(exec.calls.at(-1)).toEqual({
      fn: "account_deletion_mark",
      args: { p_request: "req-1", p_status: "failed", p_error: "DB_23503" },
    });
  });

  it("Storage failure after the commit: account reported deleted, item kept in the queue with its code", async () => {
    const { deps, calls, names } = setup([], {
      removeFiles: vi.fn(async (bucket: string) => bucket !== "contracts"),
    });
    await expect(run(deps)).resolves.toEqual({ deleted: true });
    const done = calls.filter((c) => c.fn === "account_deletion_storage_done").map((c) => c.args);
    expect(done).toEqual([
      {
        p_request: "req-1",
        p_bucket: "contracts",
        p_names: ["teacher-1/c/a.pdf"],
        p_error: "STORAGE_REMOVE_FAILED",
      },
      { p_request: "req-1", p_bucket: "resources", p_names: ["teacher-1/x.pdf"], p_error: null },
    ]);
    expect(names()).not.toContain("account_deletion_mark:failed");
  });

  it("retry after a failure: the next attempt re-checks AbacatePay and does not cancel twice", async () => {
    const first = setup([row({})]);
    first.gateway.getSubscription
      .mockResolvedValueOnce(gsub("ACTIVE"))
      .mockResolvedValueOnce(gsub("ACTIVE")); // cancellation not reflected yet
    expect(await code(run(first.deps))).toBe("BILLING_CANCEL_UNCONFIRMED");
    const retry = setup([row({})]);
    retry.gateway.getSubscription.mockResolvedValue(gsub("CANCELLED"));
    await expect(run(retry.deps)).resolves.toEqual({ deleted: true });
    expect(retry.deps.cancelAtProvider).not.toHaveBeenCalled();
  });

  it("concurrent request and unavailable migration", async () => {
    const busy = setup([], {
      rpc: vi.fn().mockResolvedValue({ data: { busy: true }, error: null }),
    });
    expect(await code(run(busy.deps))).toBe("ACCOUNT_DELETION_IN_PROGRESS");
    const missing = setup([], {
      rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST202", message: "x" } }),
    });
    expect(await code(run(missing.deps))).toBe("ACCOUNT_DELETION_UNAVAILABLE");
    const admin = setup([], {
      rpc: vi.fn().mockResolvedValue({
        data: null,
        error: { code: "42501", message: "ACCOUNT_DELETION_ADMIN" },
      }),
    });
    expect(await code(run(admin.deps))).toBe("ACCOUNT_DELETION_NOT_ALLOWED");
  });
});

describe("cleanup retry endpoint", () => {
  const secret = "s".repeat(40);
  const req = (auth?: string) =>
    new Request("https://x/api/cron/account-deletion-cleanup", {
      headers: auth ? { authorization: auth } : {},
    });

  it("inert without a secret, refuses other callers, retries the whole queue with counts only", async () => {
    const { deps, calls } = setup();
    expect(
      (await handleAccountDeletionCleanupCron(req(), { ...deps, cronSecret: null })).status,
    ).toBe(503);
    expect(
      (await handleAccountDeletionCleanupCron(req("Bearer nope"), { ...deps, cronSecret: secret }))
        .status,
    ).toBe(401);
    const ok = await handleAccountDeletionCleanupCron(req(`Bearer ${secret}`), {
      ...deps,
      cronSecret: secret,
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ removed: 2, failed: 0 });
    expect(calls.find((c) => c.fn === "account_deletion_storage_pending")?.args).toEqual({
      p_request: null,
      p_limit: 1000,
    });
  });

  it("files that keep failing stay queued (500, retried on the next call)", async () => {
    const { deps } = setup([], { removeFiles: vi.fn().mockResolvedValue(false) });
    const res = await handleAccountDeletionCleanupCron(req(`Bearer ${secret}`), {
      ...deps,
      cronSecret: secret,
    });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ removed: 0, failed: 2 });
  });
});

describe("helpers", () => {
  it("audit codes keep only stable markers", () => {
    expect(auditErrorCode({ message: "ACCOUNT_DELETION_SWEEP_FAILED:invoices" })).toBe(
      "ACCOUNT_DELETION_SWEEP_FAILED:invoices",
    );
    expect(auditErrorCode({ code: "P0001", message: "texto com dado pessoal" })).toBe("DB_P0001");
  });

  it("a cancellation date at the gateway counts as cancelled", () => {
    expect(isCancelledAtGateway(gsub("CANCELLED"))).toBe(true);
    expect(isCancelledAtGateway(gsub("ACTIVE", { canceledAt: "2026-12-01T00:00:00Z" }))).toBe(true);
    expect(isCancelledAtGateway(gsub("ACTIVE"))).toBe(false);
  });

  it("preview flags any open checkout (informative; the server decides with AbacatePay)", async () => {
    const { deps } = setup([pendingCheckout()]);
    await expect(getAccountDeletionPreview(`Bearer ${fresh}`, deps)).resolves.toMatchObject({
      checkoutPending: true,
    });
  });

  it("preview reports the subscription state for the confirmation window", async () => {
    const { deps } = setup([row({ status: "trialing", trialEndsAt: "2026-12-10T00:00:00Z" })]);
    await expect(getAccountDeletionPreview(`Bearer ${fresh}`, deps)).resolves.toEqual({
      state: "trial",
      accessUntil: "2026-12-10T00:00:00Z",
      checkoutPending: false,
    });
    const { deps: none } = setup([row({ status: "cancelled" })]);
    await expect(getAccountDeletionPreview(`Bearer ${fresh}`, none)).resolves.toMatchObject({
      state: "none",
    });
  });

  it("the migration classifies the new tables, locks the functions and never uses a 24 h window", () => {
    const sql = readFileSync("docs/migrations/20261217120000_account_deletion_manual.sql", "utf8");
    expect(sql).toContain(
      "bloom_write_gate_exemptions (table_name, reason) values\n  ('account_deletion_requests'",
    );
    expect(sql).toContain(
      "bloom_write_gate_exemptions (table_name, reason) values\n  ('account_deletion_storage_queue'",
    );
    expect(sql).not.toMatch(/interval '24 hours'/);
    expect(sql).toContain(
      "revoke all on function public.account_deletion_execute(uuid) from public, anon, authenticated;",
    );
  });
});

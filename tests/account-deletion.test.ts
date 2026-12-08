import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  AccountDeletionError,
  auditErrorCode,
  deleteMyAccount,
  getAccountDeletionPreview,
  type AccountDeletionDeps,
  type BillingRow,
} from "../src/lib/account/account-deletion.server";

const NOW = new Date("2026-12-08T12:00:00Z");
const fresh = `x.${Buffer.from(JSON.stringify({ amr: [{ method: "password", timestamp: NOW.getTime() / 1000 - 60 }] })).toString("base64url")}.s`;
const stale = `x.${Buffer.from(JSON.stringify({ amr: [{ method: "password", timestamp: NOW.getTime() / 1000 - 7200 }] })).toString("base64url")}.s`;
const config = { devMode: false } as never;

const row = (over: Partial<BillingRow>): BillingRow => ({
  id: "sub-1",
  devMode: false,
  status: "active",
  providerSubscriptionId: "subs_1",
  cancelRequestedAt: null,
  createdAt: "2026-10-01T00:00:00Z",
  trialEndsAt: null,
  currentPeriodEnd: "2026-12-20T00:00:00Z",
  ...over,
});

function setup(rows: BillingRow[] = [], over: Partial<AccountDeletionDeps> = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const deps: AccountDeletionDeps = {
    now: () => NOW,
    identify: vi.fn().mockResolvedValue({ userId: "teacher-1" }),
    billingConfig: () => config,
    listBilling: vi.fn().mockResolvedValue(rows),
    cancelAtProvider: vi.fn().mockResolvedValue({ ok: true }),
    removeFiles: vi.fn().mockResolvedValue(true),
    log: vi.fn(),
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      if (fn === "account_deletion_begin")
        return { data: { busy: false, request_id: "req-1", attempt: 1 }, error: null };
      if (fn === "account_deletion_storage_objects")
        return {
          data: [
            { bucket_id: "contracts", name: "teacher-1/c/a.pdf" },
            { bucket_id: "resources", name: "teacher-1/x.pdf" },
          ],
          error: null,
        };
      if (fn === "account_deletion_execute") return { data: { completed: true }, error: null };
      return { data: true, error: null };
    }),
    ...over,
  };
  return {
    deps,
    calls,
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

describe("deleteMyAccount", () => {
  it("without a subscription: begin → billing → files → one atomic execution", async () => {
    const { deps, names } = setup();
    await expect(run(deps)).resolves.toEqual({ deleted: true });
    expect(names()).toEqual([
      "account_deletion_begin",
      "account_deletion_mark:billing_cleared",
      "account_deletion_storage_objects",
      "account_deletion_mark:storage_cleared",
      "account_deletion_execute",
    ]);
    expect(deps.removeFiles).toHaveBeenCalledWith("contracts", ["teacher-1/c/a.pdf"]);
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

  it("active subscription: cancelled at AbacatePay before anything is deleted, ids recorded", async () => {
    const { deps, calls } = setup([
      row({}),
      row({ id: "old", status: "cancelled" }),
      row({ id: "dev", devMode: true, providerSubscriptionId: "subs_dev" }),
    ]);
    await expect(run(deps)).resolves.toEqual({ deleted: true });
    expect(deps.cancelAtProvider).toHaveBeenCalledTimes(1);
    expect(deps.cancelAtProvider).toHaveBeenCalledWith("subs_1", config);
    expect(calls[1].args.p_summary).toEqual({
      resolved: ["sub-1"],
      dev_mode: false,
      cancelled: 1,
      already_inactive: 0,
    });
  });

  it("subscription already inactive at the provider counts as resolved (retries are safe)", async () => {
    const { deps, calls } = setup([row({ cancelRequestedAt: "2026-12-01T00:00:00Z" })], {
      cancelAtProvider: vi
        .fn()
        .mockResolvedValue({ ok: false, definite: true, alreadyInactive: true }),
    });
    await expect(run(deps)).resolves.toEqual({ deleted: true });
    expect(calls[1].args.p_summary).toMatchObject({ resolved: ["sub-1"], already_inactive: 1 });
  });

  it("AbacatePay failure stops the deletion: no files removed, no execution, failure audited", async () => {
    const { deps, names, calls } = setup([row({})], {
      cancelAtProvider: vi
        .fn()
        .mockResolvedValue({ ok: false, definite: false, alreadyInactive: false }),
    });
    expect(await code(run(deps))).toBe("BILLING_CANCEL_FAILED");
    expect(names()).toEqual(["account_deletion_begin", "account_deletion_mark:failed"]);
    expect(calls[1].args.p_error).toBe("BILLING_CANCEL_FAILED");
    expect(deps.removeFiles).not.toHaveBeenCalled();
  });

  it("production subscription seen from a test environment, missing billing config or recent checkout: stops", async () => {
    const { deps: sandbox } = setup([row({})], {
      billingConfig: () => ({ devMode: true }) as never,
    });
    expect(await code(run(sandbox))).toBe("BILLING_OTHER_ENVIRONMENT");
    const { deps: noConfig } = setup([row({})], { billingConfig: () => null });
    expect(await code(run(noConfig))).toBe("BILLING_UNAVAILABLE");
    const { deps: pending } = setup([
      row({ status: "pending", providerSubscriptionId: null, createdAt: "2026-12-08T10:00:00Z" }),
    ]);
    expect(await code(run(pending))).toBe("BILLING_CHECKOUT_PENDING");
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
      rpc: vi
        .fn()
        .mockResolvedValue({
          data: null,
          error: { code: "42501", message: "ACCOUNT_DELETION_ADMIN" },
        }),
    });
    expect(await code(run(admin.deps))).toBe("ACCOUNT_DELETION_NOT_ALLOWED");
  });

  it("partial failures never report success and are audited with a stable code", async () => {
    const storage = setup([], { removeFiles: vi.fn().mockResolvedValue(false) });
    expect(await code(run(storage.deps))).toBe("STORAGE_CLEANUP_FAILED");
    expect(storage.names()).not.toContain("account_deletion_execute");

    const exec = setup();
    const base = exec.deps.rpc;
    exec.deps.rpc = vi.fn(async (fn: string, args: Record<string, unknown>) =>
      fn === "account_deletion_execute"
        ? { data: null, error: { code: "23503", message: "update or delete violates foreign key" } }
        : base(fn, args),
    );
    expect(await code(run(exec.deps))).toBe("ACCOUNT_DELETION_FAILED");
    expect(exec.calls.at(-1)).toEqual({
      fn: "account_deletion_mark",
      args: { p_request: "req-1", p_status: "failed", p_error: "DB_23503" },
    });
  });

  it("audit codes keep only stable markers", () => {
    expect(auditErrorCode({ message: "ACCOUNT_DELETION_SWEEP_FAILED:invoices" })).toBe(
      "ACCOUNT_DELETION_SWEEP_FAILED:invoices",
    );
    expect(auditErrorCode({ code: "P0001", message: "texto com dado pessoal" })).toBe("DB_P0001");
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

  it("the migration classifies the new table and locks the functions to service_role", () => {
    const sql = readFileSync("docs/migrations/20261217120000_account_deletion_manual.sql", "utf8");
    expect(sql).toContain(
      "bloom_write_gate_exemptions (table_name, reason) values\n  ('account_deletion_requests'",
    );
    expect(sql).toContain(
      "revoke all on function public.account_deletion_execute(uuid) from public, anon, authenticated;",
    );
  });
});

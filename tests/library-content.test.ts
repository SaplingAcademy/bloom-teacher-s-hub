import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn(), gate: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getUser: mocks.getUser },
    // my_access_gate is the subscription gate; every other call is the library classification
    rpc: (fn: string, args?: unknown) => (fn === "my_access_gate" ? mocks.gate() : mocks.rpc(fn, args)),
  }),
}));
import { handleLibraryContent } from "@/lib/library-content.server";
import type { LibraryContentRequest } from "@/lib/library-content.functions";
const access = ({ data }: { data: LibraryContentRequest }) => handleLibraryContent(data);
const request: LibraryContentRequest = { accessToken: "test-only-not-a-real-token", resourceId: "admin-student-contract", operation: "open" };

beforeEach(() => {
  vi.stubEnv("BLOOM_SUPABASE_URL", "https://test.invalid");
  vi.stubEnv("BLOOM_SUPABASE_PUBLISHABLE_KEY", "test-publishable");
  mocks.getUser.mockReset().mockResolvedValue({ data: { user: { id: "teacher-test" } }, error: null });
  mocks.rpc.mockReset().mockResolvedValue({ data: "free", error: null });
  mocks.gate.mockReset().mockResolvedValue({ data: [{ gate: "ok", trial_ends_at: null }], error: null });
});
describe("Actual Library access boundary", () => {
  it("rejects unauthenticated direct calls before reading content", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: { message: "invalid" } });
    await expect(access({ data: request })).rejects.toThrow("LIBRARY_AUTH_REQUIRED");
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.gate).not.toHaveBeenCalled();
  });
  it("blocks accounts without a confirmed subscription or trial before reading content", async () => {
    mocks.gate.mockResolvedValue({ data: [{ gate: "subscription_required", trial_ends_at: null }], error: null });
    await expect(access({ data: request })).rejects.toThrow("ACCESS_SUBSCRIPTION_REQUIRED");
    await expect(access({ data: { ...request, operation: "generate" } })).rejects.toThrow("ACCESS_SUBSCRIPTION_REQUIRED");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("fails closed when the subscription gate cannot be read, open only when it is not deployed", async () => {
    mocks.gate.mockResolvedValue({ data: null, error: { code: "08006", message: "connection" } });
    await expect(access({ data: request })).rejects.toThrow("ACCESS_CHECK_UNAVAILABLE");
    mocks.gate.mockResolvedValue({ data: [{ gate: "weird" }], error: null });
    await expect(access({ data: request })).rejects.toThrow("ACCESS_SUBSCRIPTION_REQUIRED");
    mocks.gate.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    await expect(access({ data: request })).resolves.toBeTruthy();
  });
  it("lets a confirmed trial through", async () => {
    mocks.gate.mockResolvedValue({ data: [{ gate: "trial", trial_ends_at: "2099-01-01T00:00:00Z" }], error: null });
    await expect(access({ data: request })).resolves.toBeTruthy();
  });
  it("rejects Premium preview and generation when the database denies", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "LIBRARY_PREMIUM_REQUIRED" } });
    await expect(access({ data: request })).rejects.toThrow("LIBRARY_PREMIUM_REQUIRED");
    await expect(access({ data: { ...request, operation: "generate", customContent: "previous copy" } })).rejects.toThrow("LIBRARY_PREMIUM_REQUIRED");
  });
  it("does not return content when classification fails", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "permissions unavailable" } });
    await expect(access({ data: request })).rejects.toThrow("permissions unavailable");
  });
  it("opens confirmed Free resources without a separate frontend classification read", async () => {
    const result = await access({ data: request });
    expect(result.template?.content).toContain("CLASS TUITION & TERMS AGREEMENT");
    expect(mocks.rpc).toHaveBeenCalledWith("assert_library_resource_access", { _resource_id: "admin-student-contract" });
  });
  it("reauthorizes every generation and uses entered fields", async () => {
    const result = await access({ data: { ...request, operation: "generate", fields: { "Student Name": "Ana" } } });
    expect(result.rendered).toContain('Ana (the "Student")');
    expect(result.rendered).not.toContain("[Student Name]");
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it("rejects unknown authoritative responses instead of silently assuming Free", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    await expect(access({ data: request })).rejects.toThrow("LIBRARY_ACCESS_UNAVAILABLE");
  });
});
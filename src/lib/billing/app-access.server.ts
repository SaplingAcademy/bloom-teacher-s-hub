import { isGateNotDeployed, parseAccessGate } from "./access-gate";

interface RpcClient {
  rpc: (
    fn: string,
  ) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
}

/**
 * Server-side twin of the app layout gate: server functions that serve teacher features call it
 * with the caller's own session client before doing any work. "subscription_required" (new
 * account without a confirmed trial/subscription, expired trial) and read failures throw; only
 * a missing my_access_gate function (migration not applied, same rule as the browser) passes.
 */
export async function assertAppAccess(client: RpcClient): Promise<void> {
  const { data, error } = await client.rpc("my_access_gate");
  if (error) {
    if (isGateNotDeployed(error)) return;
    throw new Error("ACCESS_CHECK_UNAVAILABLE");
  }
  if (parseAccessGate(data).gate === "subscription_required")
    throw new Error("ACCESS_SUBSCRIPTION_REQUIRED");
}

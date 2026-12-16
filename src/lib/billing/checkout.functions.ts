import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { getRequestHeader, getRequestUrl, setResponseHeader } from "@tanstack/react-start/server";

// Same pattern as Academy: the session bearer travels in a header, never in the RPC data.
const billingBearer = createMiddleware({ type: "function" }).client(async ({ next }) => {
  const { supabase } = await import("../supabase");
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw new Error("CHECKOUT_AUTH_REQUIRED");
  return next({ headers: { Authorization: `Bearer ${data.session.access_token}` } });
});

/** The teacher's current subscription and whether the checkout is open for them (and why not). */
export const getBillingOverview = createServerFn({ method: "POST" })
  .middleware([billingBearer])
  .handler(async () => {
    setResponseHeader("Cache-Control", "no-store");
    const { getBillingOverview: overview, CheckoutError } =
      await import("./abacatepay-checkout.server");
    try {
      return await overview(getRequestHeader("Authorization"));
    } catch (error) {
      throw new Error(error instanceof CheckoutError ? error.code : "CHECKOUT_UNAVAILABLE");
    }
  });

/** Cancels the teacher's subscription at AbacatePay; access stays until the end of the paid period. */
export const cancelProSubscription = createServerFn({ method: "POST" })
  .middleware([billingBearer])
  .handler(async () => {
    setResponseHeader("Cache-Control", "no-store");
    const { cancelProSubscription: cancel, CheckoutError } =
      await import("./abacatepay-checkout.server");
    try {
      return await cancel(getRequestHeader("Authorization"));
    } catch (error) {
      throw new Error(error instanceof CheckoutError ? error.code : "CANCEL_PROVIDER_ERROR");
    }
  });

/**
 * "Atualizar meu acesso" after a trial that ended unpaid: checks AbacatePay now and, when a paid
 * cycle after the trial is proven, records it through the existing reconciliation event.
 */
export const restoreRegularizedAccess = createServerFn({ method: "POST" })
  .middleware([billingBearer])
  .handler(async () => {
    setResponseHeader("Cache-Control", "no-store");
    const { restoreRegularizedAccess: restore, CheckoutError } =
      await import("./abacatepay-checkout.server");
    try {
      return await restore(getRequestHeader("Authorization"));
    } catch (error) {
      throw new Error(error instanceof CheckoutError ? error.code : "CHECKOUT_UNAVAILABLE");
    }
  });

/**
 * Creates the AbacatePay checkout for the authenticated teacher and returns its URL. With
 * `regularize` (trial ended unpaid) card or Pix, never a new trial; `confirmCancel` = the teacher
 * authorized cancelling the previous overdue subscription first.
 */
export const startProCheckout = createServerFn({ method: "POST" })
  .middleware([billingBearer])
  .inputValidator((input: unknown) => {
    const body = (input ?? {}) as {
      method?: unknown;
      regularize?: unknown;
      confirmCancel?: unknown;
    };
    const method = body.method;
    if (method !== "PIX" && method !== "CARD") throw new Error("CHECKOUT_INVALID_METHOD");
    // only booleans: the server re-checks everything (gateway state, claim, no second trial)
    return {
      method,
      regularize: body.regularize === true,
      confirmCancel: body.confirmCancel === true,
    };
  })
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const {
      startProCheckout: start,
      CheckoutError,
      serverTimingHeader,
    } = await import("./abacatepay-checkout.server");
    try {
      return await start(
        getRequestHeader("Authorization"),
        data.method,
        getRequestUrl().origin,
        {
          // durations only (no ids, tokens or payloads): Vercel logs + Server-Timing for the browser
          reportTimings: (timings) => {
            console.info("[billing] checkout timings", JSON.stringify(timings));
            setResponseHeader("Server-Timing", serverTimingHeader(timings));
          },
        },
        { regularize: data.regularize, confirmCancel: data.confirmCancel },
      );
    } catch (error) {
      // stable codes only: no provider payloads, keys or stack traces reach the browser
      throw new Error(error instanceof CheckoutError ? error.code : "CHECKOUT_PROVIDER_ERROR");
    }
  });

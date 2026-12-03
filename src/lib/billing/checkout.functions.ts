import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { getRequestHeader, getRequestUrl, setResponseHeader } from "@tanstack/react-start/server";

// Same pattern as Academy: the session bearer travels in a header, never in the RPC data.
const billingBearer = createMiddleware({ type: "function" }).client(async ({ next }) => {
  const { supabase } = await import("../supabase");
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw new Error("CHECKOUT_AUTH_REQUIRED");
  return next({ headers: { Authorization: `Bearer ${data.session.access_token}` } });
});

/** Whether this teacher may open the sandbox checkout (and why not). */
export const getProCheckoutAvailability = createServerFn({ method: "POST" })
  .middleware([billingBearer])
  .handler(async () => {
    setResponseHeader("Cache-Control", "no-store");
    const { getCheckoutAvailability, CheckoutError } = await import("./abacatepay-checkout.server");
    try {
      return await getCheckoutAvailability(getRequestHeader("Authorization"));
    } catch (error) {
      throw new Error(error instanceof CheckoutError ? error.code : "CHECKOUT_UNAVAILABLE");
    }
  });

/** Creates the AbacatePay sandbox checkout for the authenticated teacher and returns its URL. */
export const startProCheckout = createServerFn({ method: "POST" })
  .middleware([billingBearer])
  .inputValidator((input: unknown) => {
    const method = (input as { method?: unknown } | null)?.method;
    if (method !== "PIX" && method !== "CARD") throw new Error("CHECKOUT_INVALID_METHOD");
    return { method };
  })
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const { startProCheckout: start, CheckoutError } = await import("./abacatepay-checkout.server");
    try {
      return await start(getRequestHeader("Authorization"), data.method, getRequestUrl().origin);
    } catch (error) {
      // stable codes only: no provider payloads, keys or stack traces reach the browser
      throw new Error(error instanceof CheckoutError ? error.code : "CHECKOUT_PROVIDER_ERROR");
    }
  });

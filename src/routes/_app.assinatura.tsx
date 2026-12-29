import { createFileRoute } from "@tanstack/react-router";
import { ProCheckoutPage } from "@/components/bloom/billing/ProCheckoutPage";
import { InviteAccessGate } from "@/components/bloom/billing/InviteAccessGate";
import {
  paymentMethodFromParam,
  paymentMethodToParam,
  type PaymentMethodParam,
} from "@/lib/billing/pro-plan";

// Bloom Pro subscription page: not linked from menus; the server decides who may subscribe.
// `?metodo=pix|cartao` only highlights the preferred payment option (it never starts a checkout).
export const Route = createFileRoute("/_app/assinatura")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): { metodo?: PaymentMethodParam } => {
    const method = paymentMethodFromParam(search.metodo);
    return method ? { metodo: paymentMethodToParam(method) } : {};
  },
  head: () => ({
    meta: [{ title: "Bloom Pro · Assinatura" }, { name: "robots", content: "noindex" }],
  }),
  component: AssinaturaRoute,
});

function AssinaturaRoute() {
  const { metodo } = Route.useSearch();
  // Free access invite ended: the "period ended" screen first; the purchase opens only on request.
  return (
    <InviteAccessGate>
      <ProCheckoutPage preferredMethod={paymentMethodFromParam(metodo)} />
    </InviteAccessGate>
  );
}

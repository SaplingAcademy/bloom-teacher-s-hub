import { createFileRoute } from "@tanstack/react-router";
import { CheckoutReturnPage } from "@/components/bloom/billing/CheckoutReturnPage";

export const Route = createFileRoute("/_app/assinatura_/retorno")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Bloom Pro · Confirmando pagamento" }, { name: "robots", content: "noindex" }],
  }),
  component: CheckoutReturnPage,
});

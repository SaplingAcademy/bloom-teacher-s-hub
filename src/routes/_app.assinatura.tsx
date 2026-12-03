import { createFileRoute } from "@tanstack/react-router";
import { ProCheckoutPage } from "@/components/bloom/billing/ProCheckoutPage";

// Sandbox checkout: not linked from menus; the server only allows configured testers.
export const Route = createFileRoute("/_app/assinatura")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Bloom Pro · Assinatura" }, { name: "robots", content: "noindex" }],
  }),
  component: ProCheckoutPage,
});

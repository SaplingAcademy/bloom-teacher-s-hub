import { createFileRoute } from "@tanstack/react-router";
import { BlockedAccountPage } from "@/components/account/BlockedAccountPage";

// Restricted account area (password, data export, account deletion), reachable without a
// subscription; /profile redirects here while the account is blocked.
export const Route = createFileRoute("/_app/assinatura_/conta")({
  ssr: false,
  head: () => ({ meta: [{ title: "Bloom · Minha conta" }, { name: "robots", content: "noindex" }] }),
  component: BlockedAccountPage,
});

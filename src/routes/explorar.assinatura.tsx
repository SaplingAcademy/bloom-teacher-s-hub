import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { BillingExplorations, type ExploreVariantId } from "@/components/explore/BillingExplorations";

// VISUAL EXPLORATION ONLY: five art directions for the Bloom Pro subscription page with static
// content (no account, no Supabase, no checkout). The official page stays at /assinatura.
const searchSchema = z.object({ v: z.coerce.number().int().min(1).max(5).catch(1).optional() });

export const Route = createFileRoute("/explorar/assinatura")({
  validateSearch: searchSchema,
  head: () => ({
    meta: [
      { title: "Explorações · Assinatura Bloom Pro" },
      { name: "robots", content: "noindex, nofollow" },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,500;1,500&family=Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,600;1,9..144,400&display=swap",
      },
    ],
  }),
  component: ExplorePage,
});

function ExplorePage() {
  const { v } = Route.useSearch();
  return <BillingExplorations variant={(v ?? 1) as ExploreVariantId} />;
}

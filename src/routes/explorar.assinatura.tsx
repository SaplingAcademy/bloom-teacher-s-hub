import { createFileRoute, notFound } from "@tanstack/react-router";
import { z } from "zod";
import {
  BillingExplorations,
  BillingExplorationsGallery,
  type ExploreVariantId,
} from "@/components/explore/BillingExplorations";
import { isExploreBlockedHost } from "@/lib/explore-host";

// VISUAL EXPLORATION ONLY: five layout directions for the Bloom Pro subscription page with static
// content (no account, no Supabase, no checkout). Without `v` it shows the comparison gallery.
// Client-only and refused on the official domain, so the variants are never served there even if
// this code is merged. The official page stays at /assinatura.
const searchSchema = z.object({
  v: z.coerce.number().int().min(1).max(5).optional().catch(undefined),
  embed: z.coerce.number().int().optional().catch(undefined),
});

export const Route = createFileRoute("/explorar/assinatura")({
  ssr: false,
  validateSearch: searchSchema,
  beforeLoad: () => {
    if (typeof window !== "undefined" && isExploreBlockedHost(window.location.hostname)) throw notFound();
  },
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
        href: "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400..800&family=Schibsted+Grotesk:wght@400..800&display=swap",
      },
    ],
  }),
  component: ExplorePage,
});

function ExplorePage() {
  const { v, embed } = Route.useSearch();
  if (!v) return <BillingExplorationsGallery />;
  return <BillingExplorations variant={v as ExploreVariantId} embed={embed === 1} />;
}

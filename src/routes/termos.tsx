import { createFileRoute } from "@tanstack/react-router";
import { LegalDocumentPage } from "@/components/legal/LegalDocumentPage";
import { TERMS_OF_USE } from "@/lib/legal/terms-of-use";
import { LEGAL_DOCUMENTS_APPROVED } from "@/lib/legal/status";

// Public legal document (outside the authenticated layout): opened from the sign-up form in a new tab.
export const Route = createFileRoute("/termos")({
  head: () => ({
    meta: [
      { title: "Termos de Uso · Bloom" },
      ...(LEGAL_DOCUMENTS_APPROVED ? [] : [{ name: "robots", content: "noindex, nofollow" }]),
    ],
  }),
  component: () => <LegalDocumentPage document={TERMS_OF_USE} />,
});

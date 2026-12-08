import { createFileRoute } from "@tanstack/react-router";
import { LegalDocumentPage } from "@/components/legal/LegalDocumentPage";
import { PRIVACY_POLICY } from "@/lib/legal/privacy-policy";

// Public legal document (outside the authenticated layout): opened from the sign-up form in a new tab.
export const Route = createFileRoute("/privacidade")({
  head: () => ({ meta: [{ title: "Política de Privacidade · Bloom" }] }),
  component: () => <LegalDocumentPage document={PRIVACY_POLICY} />,
});

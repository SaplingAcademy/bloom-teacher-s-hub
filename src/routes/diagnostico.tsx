import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * The Diagnóstico Inicial was removed from the teacher flow. Old links (bookmarks, e-mails) go to
 * the app, which applies the usual onboarding, subscription and trial rules. Answers already
 * collected stay in the database and in the admin panel (read-only).
 */
export const Route = createFileRoute("/diagnostico")({
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { TeacherInviteActivate } from "@/components/bloom/TeacherInviteActivate";

// Convite de acesso gratuito: o código viaja no fragmento (#convite=…), não é enviado ao servidor
// nem indexado, e a página não repassa o endereço a outros sites.
export const Route = createFileRoute("/convite")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Convite · Bloom" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: TeacherInviteActivate,
});

import { createFileRoute } from "@tanstack/react-router";
import { StudentActivate } from "@/components/student-portal/StudentActivate";

export const Route = createFileRoute("/aluno/ativar")({
  // o código viaja no fragmento (#): não é enviado ao servidor nem indexado
  head: () => ({
    meta: [
      { title: "Bloom Student" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: StudentActivate,
});

import { createFileRoute } from "@tanstack/react-router";
import { StudentLogin } from "@/components/student-portal/StudentLogin";

export const Route = createFileRoute("/aluno/entrar")({
  head: () => ({
    meta: [{ title: "Bloom Student" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: StudentLogin,
});

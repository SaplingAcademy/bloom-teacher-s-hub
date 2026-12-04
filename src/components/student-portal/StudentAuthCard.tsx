import type { ReactNode } from "react";

/** Moldura das telas públicas do aluno (entrar / ativar). */
export function StudentAuthCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#FAF6F0] px-4 py-10 font-figtree">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-2">
          <div
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#163020]"
            aria-hidden
          >
            <span className="font-outfit text-xl font-extrabold text-[#F4EBE1]">B</span>
          </div>
          <span className="font-outfit text-2xl font-bold tracking-tight text-[#163020]">
            Bloom Student
          </span>
        </div>
        <div className="rounded-3xl border border-[#163020]/10 bg-white p-6 shadow-sm sm:p-8">
          <h1 className="font-outfit text-2xl font-extrabold text-[#163020]">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}

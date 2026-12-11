import { Link } from "@tanstack/react-router";
import { BloomMark } from "@/components/bloom/Logo";
import { useLanguage } from "@/hooks/use-language";
import { LEGAL_DOCUMENTS_APPROVED } from "@/lib/legal/status";
import type { LegalDocument } from "@/lib/legal/types";

/** Public page for a legal document (Bloom palette); the text is structured data, never raw HTML. */
export function LegalDocumentPage({ document }: { document: LegalDocument }) {
  const { t } = useLanguage();
  const languageNote = t("legal.docLanguageNote");
  const pending = JSON.stringify(document).includes("[A DEFINIR");
  return (
    <div className="min-h-screen bg-[#F4EBE1] px-4 py-10 font-figtree text-[#163020]">
      <article className="mx-auto w-full max-w-3xl rounded-[26px] bg-[rgb(252_250_244/0.96)] px-6 py-8 shadow-sm sm:px-10 sm:py-10">
        <header className="mb-8 space-y-3">
          <Link
            to="/auth"
            className="inline-flex items-center gap-2 text-sm font-semibold text-[#163020]/70 hover:text-[#163020]"
          >
            <BloomMark className="h-6 w-6 text-[#163020]" />
            <span>{t("legal.docBack")}</span>
          </Link>
          <h1 className="font-outfit text-3xl font-extrabold tracking-tight">{document.title}</h1>
          <p className="text-sm font-medium text-muted-foreground">{document.updatedAt}</p>
          {languageNote && <p className="text-sm text-muted-foreground">{languageNote}</p>}
          {!LEGAL_DOCUMENTS_APPROVED && (
            <p
              role="alert"
              className="rounded-xl border border-red-600/40 bg-red-600/10 p-3 text-sm font-bold text-red-800"
            >
              {t("legal.docDraft")}
            </p>
          )}
          {pending && (
            <p
              role="note"
              className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm font-semibold"
            >
              {t("legal.docPending")}
            </p>
          )}
        </header>
        <div className="space-y-8 text-[0.9375rem] leading-relaxed">
          {document.sections.map((section) => (
            <section key={section.heading} className="space-y-3">
              <h2 className="font-outfit text-xl font-bold">{section.heading}</h2>
              {section.blocks.map((block, index) => {
                if (block.type === "h3")
                  return (
                    <h3
                      key={index}
                      className="pt-2 font-outfit text-base font-bold uppercase tracking-wide"
                    >
                      {block.text}
                    </h3>
                  );
                if (block.type === "p")
                  return (
                    <p key={index}>
                      {block.label && <strong>{block.label} </strong>}
                      {block.text}
                    </p>
                  );
                const List = block.type === "ol" ? "ol" : "ul";
                return (
                  <List
                    key={index}
                    className={`space-y-1.5 pl-6 ${block.type === "ol" ? "list-decimal" : "list-disc"}`}
                  >
                    {block.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </List>
                );
              })}
            </section>
          ))}
        </div>
      </article>
    </div>
  );
}

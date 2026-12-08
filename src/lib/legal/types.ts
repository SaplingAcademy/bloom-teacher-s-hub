/** Structured legal text: rendered by LegalDocumentPage, never as raw HTML. */
export type LegalBlock =
  | { type: "p"; text: string; label?: string }
  | { type: "h3"; text: string }
  | { type: "ul" | "ol"; items: string[] };

export interface LegalSection {
  heading: string;
  blocks: LegalBlock[];
}

export interface LegalDocument {
  title: string;
  updatedAt: string;
  sections: LegalSection[];
}

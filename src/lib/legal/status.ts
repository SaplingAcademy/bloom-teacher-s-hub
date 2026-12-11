/**
 * Approval switch for the legal texts in this folder. While FALSE the Terms of Use and the Privacy
 * Policy are drafts under review: /termos and /privacidade show a "draft, not in force" banner
 * (noindex), public sign-up stays closed (Closed Alpha) even if legal_settings matches, and nobody
 * is asked to accept them. Flip to TRUE only after the owner approves the final texts, together
 * with the versions in legal-documents.ts and public.legal_settings.
 */
export const LEGAL_DOCUMENTS_APPROVED = true; // approved by the owner, published 2026-12-08; Terms 2026-12-11 (minors clause) approved 2026-12-11

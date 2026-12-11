/**
 * Mandatory acceptance of the Terms of Use and the Privacy Policy (teacher accounts).
 *
 * The database is the authority (docs/migrations/20261216120000_legal_acceptance_manual.sql):
 * - current versions live in public.legal_settings and must equal the constants below (the text
 *   shown at /termos and /privacidade); a mismatch makes the server refuse the acceptance;
 * - e-mail sign-up requires the acceptance box and declares the accepted versions in
 *   user_metadata.bloom_legal; the auth.users trigger records the acceptance with the server's user
 *   id and time (never client values);
 * - Google (box optional on the sign-up form) and invited accounts accept once on the first-access
 *   screen through accept_legal_documents (auth.uid(), now()); a box ticked before "Continuar com
 *   Google" is honoured there once, so nobody is asked twice. Without acceptance the database refuses
 *   to finish or skip the onboarding.
 * Accounts created before the requirement are not affected. Marketing consent is never mixed in.
 */
import { supabase } from "@/lib/supabase";
import { LEGAL_DOCUMENTS_APPROVED } from "@/lib/legal/status";

/** Versions of the texts published by this code (update together with legal_settings). */
export const LEGAL_TERMS_VERSION = "2026-12-11";
export const LEGAL_PRIVACY_VERSION = "2026-12-08";
/**
 * Teacher's declaration about students under 18 (docs/migrations/20261226120000_legal_minors_declaration_manual.sql).
 * Accepted ONCE per teacher, in the same legal acceptance (same box, same `legal_acceptances` row): it
 * stays valid while any of the teacher's records holds this version, so a new Terms version asks for
 * the Terms again but never for this declaration. Change it only when its wording/obligation changes
 * (together with a Terms version). It is the teacher's commitment to inform parents/guardians, never
 * an authorization given by them.
 */
export const LEGAL_MINORS_DECLARATION_VERSION = "2026-12-11";

export const LEGAL_TERMS_PATH = "/termos";
export const LEGAL_PRIVACY_PATH = "/privacidade";

export type LegalAcceptanceSource = "oauth" | "invite" | "app";

/** user_metadata sent with the e-mail signUp: a declaration the database checks against the current versions. */
export function legalSignupMetadata() {
  return {
    bloom_legal: {
      accepted: true,
      terms_version: LEGAL_TERMS_VERSION,
      privacy_version: LEGAL_PRIVACY_VERSION,
      minors_declaration_version: LEGAL_MINORS_DECLARATION_VERSION,
    },
  };
}

type RpcError = { code?: string; message?: string } | null;

/** Migration not applied yet (function/table missing): legacy behaviour, nothing is required. */
export function isLegalSchemaMissing(error: RpcError): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "PGRST205" ||
    error.code === "42883" ||
    error.code === "42P01" ||
    /could not find the (function|table)/i.test(error.message ?? "")
  );
}

/**
 * Public sign-up opens only when the legal acceptance is installed in the database (the versions
 * row is readable before login) and matches this code; otherwise the invite-only notice stays.
 */
export async function isPublicSignupReady(): Promise<boolean> {
  if (!LEGAL_DOCUMENTS_APPROVED) return false; // drafts under review: sign-up stays closed
  let result: { data: unknown; error: unknown };
  try {
    result = await supabase
      .from("legal_settings" as never)
      .select("terms_version, privacy_version")
      .maybeSingle();
  } catch {
    return false; // fail closed: the invite-only notice stays
  }
  const { data, error } = result;
  if (error || !data) return false;
  const row = data as { terms_version?: unknown; privacy_version?: unknown };
  return row.terms_version === LEGAL_TERMS_VERSION && row.privacy_version === LEGAL_PRIVACY_VERSION;
}

export interface LegalStatus {
  required: boolean;
  accepted: boolean;
  /** Minors declaration still pending for this teacher (false before the migration or once recorded). */
  minorsPending: boolean;
}

/** The signed-in teacher's state; without the migration nothing is required (accounts keep working). */
export async function fetchMyLegalStatus(): Promise<LegalStatus> {
  // Drafts are never offered for acceptance (see src/lib/legal/status.ts).
  if (!LEGAL_DOCUMENTS_APPROVED) return { required: false, accepted: true, minorsPending: false };
  const { data, error } = await supabase.rpc("my_legal_status" as never);
  if (error) {
    if (isLegalSchemaMissing(error)) return { required: false, accepted: true, minorsPending: false };
    throw error;
  }
  const row = (data ?? {}) as {
    required?: unknown;
    accepted?: unknown;
    minors_required?: unknown;
    minors_accepted?: unknown;
  };
  return {
    required: row.required === true,
    accepted: row.accepted === true,
    // Only the database says it is pending (fields absent before the migration → never asked).
    minorsPending: row.minors_required === true && row.minors_accepted === false,
  };
}

export class LegalAcceptanceError extends Error {
  constructor(readonly code: "version_mismatch" | "failed") {
    super(code);
  }
}

/**
 * Records the acceptance for the signed-in user (user and time are set by the database). The minors
 * declaration version is sent only when the teacher saw and ticked it (status `minorsPending`).
 */
export async function acceptLegalDocuments(
  source: LegalAcceptanceSource,
  options: { minorsDeclaration?: boolean } = {},
): Promise<void> {
  const { error } = await supabase.rpc(
    "accept_legal_documents" as never,
    {
      p_terms_version: LEGAL_TERMS_VERSION,
      p_privacy_version: LEGAL_PRIVACY_VERSION,
      p_source: source,
      ...(options.minorsDeclaration
        ? { p_minors_declaration_version: LEGAL_MINORS_DECLARATION_VERSION }
        : {}),
    } as never,
  );
  if (!error) return;
  if (/LEGAL_VERSION_MISMATCH/.test(error.message ?? ""))
    throw new LegalAcceptanceError("version_mismatch");
  throw new LegalAcceptanceError("failed");
}

/** Where the account came from, to label the acceptance (the requirement is the same). */
export function legalSourceFor(
  user: {
    app_metadata?: Record<string, unknown> | null;
    invited_at?: string | null;
  } | null,
): LegalAcceptanceSource {
  if (!user) return "app";
  if (user.invited_at) return "invite";
  const provider = user.app_metadata?.provider;
  return typeof provider === "string" && provider !== "email" ? "oauth" : "app";
}

/**
 * "Continuar com Google" after ticking the (optional) box on the sign-up form: the intent survives the
 * OAuth round-trip in this tab only, so the first-access screen records it without asking again. It is
 * only an intent; the database still checks versions and sets user and time. Unticked → the screen asks.
 */
const OAUTH_INTENT_KEY = "bloom.legal.oauthIntent";

export function rememberOAuthLegalIntent(storage: Pick<Storage, "setItem"> = sessionStorage) {
  try {
    storage.setItem(OAUTH_INTENT_KEY, `${LEGAL_TERMS_VERSION}|${LEGAL_PRIVACY_VERSION}|${LEGAL_MINORS_DECLARATION_VERSION}`);
  } catch {
    /* storage unavailable: the first-access screen asks for the acceptance */
  }
}

export function forgetOAuthLegalIntent(storage: Pick<Storage, "removeItem"> = sessionStorage) {
  try {
    storage.removeItem(OAUTH_INTENT_KEY);
  } catch {
    /* nothing stored */
  }
}

export function takeOAuthLegalIntent(
  storage: Pick<Storage, "getItem" | "removeItem"> = sessionStorage,
): boolean {
  try {
    const value = storage.getItem(OAUTH_INTENT_KEY);
    storage.removeItem(OAUTH_INTENT_KEY);
    return value === `${LEGAL_TERMS_VERSION}|${LEGAL_PRIVACY_VERSION}|${LEGAL_MINORS_DECLARATION_VERSION}`;
  } catch {
    return false;
  }
}

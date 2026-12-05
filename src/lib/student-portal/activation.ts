/**
 * Bloom Student — regras puras da ativação e da sessão do aluno (sem rede, sem segredos).
 *
 * O código individual é emitido pelo professor (RPC student_portal_issue_code) e entregue ao
 * aluno como link `/aluno/ativar#codigo=<64 hex>`. O fragmento (#) não vai para o servidor web
 * nem para logs de acesso; o código só sai do navegador no corpo da chamada de ativação.
 */

export const STUDENT_CODE_PATTERN = /^[0-9a-f]{64}$/;
export const STUDENT_PASSWORD_MIN = 8;
export const STUDENT_PASSWORD_MAX = 72;

export type StudentActivationErrorCode =
  | "INVALID_CODE"
  | "INVALID_PASSWORD"
  | "EMAIL_UNAVAILABLE"
  | "PORTAL_UNAVAILABLE"
  | "ACTIVATION_FAILED";

export const STUDENT_ACTIVATION_ERROR_CODES: readonly StudentActivationErrorCode[] = [
  "INVALID_CODE",
  "INVALID_PASSWORD",
  "EMAIL_UNAVAILABLE",
  "PORTAL_UNAVAILABLE",
  "ACTIVATION_FAILED",
];

/** Normaliza o código digitado/colado; null se não tiver o formato esperado. */
export function normalizeStudentCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toLowerCase();
  return STUDENT_CODE_PATTERN.test(code) ? code : null;
}

/** Lê o código do fragmento da URL (`#codigo=...` ou `#code=...`). */
export function readCodeFromHash(hash: string | null | undefined): string | null {
  if (!hash) return null;
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  return normalizeStudentCode(params.get("codigo") ?? params.get("code"));
}

/** Link que o professor envia ao aluno (o código fica no fragmento). */
export function buildActivationLink(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, "")}/aluno/ativar#codigo=${code}`;
}

/** Senha do aluno: 8–72 caracteres com ao menos uma letra e um número. */
export function validateStudentPassword(password: unknown): password is string {
  return (
    typeof password === "string" &&
    password.length >= STUDENT_PASSWORD_MIN &&
    password.length <= STUDENT_PASSWORD_MAX &&
    /[A-Za-zÀ-ÿ]/.test(password) &&
    /\d/.test(password)
  );
}

/** Sessão de aluno: o papel vem de app_metadata (só o service role grava). */
/**
 * Papel Postgres do aluno (claim "role" do JWT). O PostgREST executa as chamadas do aluno com
 * este papel, que só alcança as RPCs student_portal_* do aluno — nunca o papel "authenticated"
 * dos professores. Gravado apenas pelo backend (auth.admin) na criação da conta.
 */
export const STUDENT_DB_ROLE = "bloom_student";

/** Conta de aluno: app_metadata.bloom_account = "student" ou papel bloom_student (qualquer sinal). */
export function isStudentUser(
  user: { app_metadata?: Record<string, unknown> | null; role?: string | null } | null | undefined,
): boolean {
  return user?.app_metadata?.bloom_account === "student" || user?.role === STUDENT_DB_ROLE;
}

/**
 * Quem está no navegador ao abrir a ativação/login do aluno. Uma sessão de professor aberta no mesmo
 * navegador nunca é reaproveitada nem redirecionada ao Teacher's Hub a partir das telas do aluno:
 * a tela pede para sair antes (ou usar janela anônima).
 */
export type StudentEntrySession = "loading" | "anonymous" | "student" | "teacher";
export function studentEntrySession(
  user: Parameters<typeof isStudentUser>[0],
  loading: boolean,
): StudentEntrySession {
  if (loading) return "loading";
  if (!user) return "anonymous";
  return isStudentUser(user) ? "student" : "teacher";
}

/** Converte qualquer erro em um código estável (nada de mensagens internas no navegador). */
export function toActivationErrorCode(error: unknown): StudentActivationErrorCode {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return (STUDENT_ACTIVATION_ERROR_CODES as readonly string[]).includes(message)
    ? (message as StudentActivationErrorCode)
    : "ACTIVATION_FAILED";
}

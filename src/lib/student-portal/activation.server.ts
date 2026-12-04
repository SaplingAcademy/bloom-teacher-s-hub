/**
 * Bloom Student — ativação e nova senha do aluno (SOMENTE servidor).
 *
 * Usa SUPABASE_SERVICE_ROLE_KEY (nunca chega ao navegador). Fluxo fail-closed:
 *  1. student_portal_claim_code(sha256(código)) valida o código e reserva o e-mail por 10 min;
 *  2. auth.admin.createUser com role "bloom_student" (papel Postgres sem acesso ao Teacher's Hub)
 *     e app_metadata { bloom_account: "student" } — o aluno não altera nenhum dos dois;
 *  3. student_portal_finish_activation confere usuário, e-mail, papel, app_metadata e ausência de
 *     qualquer rastro em public (perfil/plano/papel de professor). Se algo falhar, o usuário
 *     criado é apagado e a reserva é liberada.
 * Nova senha: o código de uso único é consumido antes; só altera usuário que é aluno pelos dois
 * sinais (papel e app_metadata), conferidos também no banco.
 * Nunca registra e-mail, código, senha ou chaves em logs.
 */
import { createHash } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { normalizeSupabaseUrl, readPublicSupabaseEnv } from "../supabase-public-env";
import {
  STUDENT_DB_ROLE,
  normalizeStudentCode,
  validateStudentPassword,
  type StudentActivationErrorCode,
} from "./activation";

export class StudentActivationError extends Error {
  constructor(public readonly code: StudentActivationErrorCode) {
    super(code);
    this.name = "StudentActivationError";
  }
}

type Env = Record<string, string | undefined>;

function adminClient(env: Env = process.env): SupabaseClient {
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  const url = normalizeSupabaseUrl(readPublicSupabaseEnv(env).url);
  if (!serviceRoleKey || !url) throw new StudentActivationError("PORTAL_UNAVAILABLE");
  return createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export function hashStudentCode(code: string): string {
  return createHash("sha256").update(code, "utf8").digest("hex");
}

function rpcErrorCode(error: { message?: string } | null): StudentActivationErrorCode {
  const message = error?.message ?? "";
  if (message.includes("email_unavailable")) return "EMAIL_UNAVAILABLE";
  if (message.includes("invalid_code")) return "INVALID_CODE";
  return "ACTIVATION_FAILED";
}

export interface StudentActivationResult {
  email: string;
  purpose: "activate" | "reset";
}

export async function activateStudentAccount(
  input: { code: unknown; password: unknown },
  env: Env = process.env,
): Promise<StudentActivationResult> {
  const code = normalizeStudentCode(input.code);
  if (!code) throw new StudentActivationError("INVALID_CODE");
  if (!validateStudentPassword(input.password))
    throw new StudentActivationError("INVALID_PASSWORD");
  const password = input.password;
  const admin = adminClient(env);
  const codeHash = hashStudentCode(code);

  const { data: claimed, error: claimError } = await admin.rpc("student_portal_claim_code", {
    p_code_hash: codeHash,
  });
  const row = (Array.isArray(claimed) ? claimed[0] : claimed) as
    | { account_id: string; email: string; purpose: "activate" | "reset"; user_id: string | null }
    | undefined;
  if (claimError || !row) throw new StudentActivationError(rpcErrorCode(claimError));

  if (row.purpose === "reset") {
    const { data: userId, error: consumeError } = await admin.rpc("student_portal_consume_reset", {
      p_code_hash: codeHash,
    });
    if (consumeError || typeof userId !== "string")
      throw new StudentActivationError(rpcErrorCode(consumeError));
    const { data: existing, error: getError } = await admin.auth.admin.getUserById(userId);
    if (
      getError ||
      existing.user?.app_metadata?.bloom_account !== "student" ||
      existing.user?.role !== STUDENT_DB_ROLE
    ) {
      throw new StudentActivationError("ACTIVATION_FAILED");
    }
    const { error: updateError } = await admin.auth.admin.updateUserById(userId, { password });
    if (updateError)
      throw new StudentActivationError(
        updateError.status === 422 ? "INVALID_PASSWORD" : "ACTIVATION_FAILED",
      );
    return { email: row.email, purpose: "reset" };
  }

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: row.email,
    password,
    email_confirm: true,
    role: STUDENT_DB_ROLE,
    app_metadata: { bloom_account: "student", student_portal_account_id: row.account_id },
  });
  if (createError || !created.user) {
    await admin.rpc("student_portal_release_claim", { p_code_hash: codeHash });
    const message = createError?.message?.toLowerCase() ?? "";
    if (createError?.status === 422 && message.includes("password"))
      throw new StudentActivationError("INVALID_PASSWORD");
    throw new StudentActivationError(
      createError?.status === 422 || message.includes("already")
        ? "EMAIL_UNAVAILABLE"
        : "ACTIVATION_FAILED",
    );
  }

  // O Auth precisa ter gravado o papel do aluno; sem ele o usuário cairia no papel dos professores.
  const roleMismatch = created.user.role !== STUDENT_DB_ROLE;
  const { error: finishError } = roleMismatch
    ? { error: { message: "activation_mismatch" } }
    : await admin.rpc("student_portal_finish_activation", {
        p_code_hash: codeHash,
        p_user: created.user.id,
      });
  if (finishError) {
    // fail-closed: o usuário criado não fica no sistema se a conferência não passar
    await admin.auth.admin.deleteUser(created.user.id);
    await admin.rpc("student_portal_release_claim", { p_code_hash: codeHash });
    throw new StudentActivationError(rpcErrorCode(finishError));
  }
  return { email: row.email, purpose: "activate" };
}

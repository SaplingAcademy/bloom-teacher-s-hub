/**
 * Convites de acesso gratuito para professores (sem cartão, sem AbacatePay).
 *
 * Tudo é decidido no banco (docs/migrations/20270101120000_teacher_access_invites_manual.sql):
 * as RPCs admin_* conferem super_admin a cada chamada, teacher_invite_activate confere o e-mail
 * verificado, a validade do link, o uso único e os conflitos com cobrança, e o acesso vale por
 * teacher_has_pro_access (portão, bloqueios de gravação/leitura). Este módulo só chama as RPCs,
 * guarda o código pendente no navegador e traz regras puras de apresentação.
 */
import { supabase } from "@/lib/supabase";

// ---------------------------------------------------------------------------------------------
// Código pendente no navegador

/**
 * Fora do prefixo "bloom." / "bloom_" de propósito: purgeBloomLocalData (logout / troca de conta)
 * não apaga, para o convite sobreviver a "Criar conta" → confirmar e-mail → entrar. Guarda só o
 * código do link (já de posse de quem abriu o link), nunca dados pessoais; vale 7 dias.
 */
export const PENDING_INVITE_STORAGE_KEY = "bloomInvite.pending";
export const PENDING_INVITE_TTL_MS = 7 * 24 * 60 * 60_000;
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function normalizeInviteToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const token = value.trim().toLowerCase();
  return TOKEN_PATTERN.test(token) ? token : null;
}

/** Lê o código do fragmento do link (`#convite=…`); o fragmento nunca vai ao servidor. */
export function inviteTokenFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  return normalizeInviteToken(params.get("convite") ?? params.get("token"));
}

export function rememberPendingInvite(token: string, now = Date.now(), storage = browserStorage()) {
  const clean = normalizeInviteToken(token);
  if (!clean || !storage) return;
  try {
    storage.setItem(PENDING_INVITE_STORAGE_KEY, JSON.stringify({ token: clean, at: now }));
  } catch {
    /* armazenamento indisponível: o professor abre o link de novo depois de entrar */
  }
}

export function peekPendingInvite(now = Date.now(), storage = browserStorage()): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PENDING_INVITE_STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { token?: unknown; at?: unknown };
    if (typeof saved.at !== "number" || saved.at > now || now - saved.at > PENDING_INVITE_TTL_MS) {
      storage.removeItem(PENDING_INVITE_STORAGE_KEY);
      return null;
    }
    return normalizeInviteToken(saved.token);
  } catch {
    return null;
  }
}

export function clearPendingInvite(storage = browserStorage()) {
  try {
    storage?.removeItem(PENDING_INVITE_STORAGE_KEY);
  } catch {
    /* nada a limpar */
  }
}

export const INVITE_PATH = "/convite";

/** Link individual do convite; o código vai no fragmento (não é enviado ao servidor nem indexado). */
export function inviteLink(origin: string, token: string): string {
  return `${origin.replace(/\/$/, "")}${INVITE_PATH}#convite=${token}`;
}

// ---------------------------------------------------------------------------------------------
// Ativação pelo professor

export type InviteActivationCode =
  | "activated"
  | "invalid"
  | "link_expired"
  | "revoked"
  | "email_mismatch"
  | "email_not_verified"
  | "not_teacher"
  | "already_used_invite"
  | "already_has_access"
  | "subscription_conflict"
  | "checkout_conflict";

const ACTIVATION_CODES: readonly InviteActivationCode[] = [
  "activated", "invalid", "link_expired", "revoked", "email_mismatch", "email_not_verified",
  "not_teacher", "already_used_invite", "already_has_access", "subscription_conflict", "checkout_conflict",
];

export interface InviteActivationResult {
  ok: boolean;
  code: InviteActivationCode;
  accessEndsAt: string | null;
  invitedEmail: string | null;
}

export function parseActivationResult(data: unknown): InviteActivationResult {
  const row = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const code = ACTIVATION_CODES.includes(row.code as InviteActivationCode)
    ? (row.code as InviteActivationCode)
    : "invalid";
  const ok = row.ok === true && code === "activated";
  return {
    ok,
    code: ok ? "activated" : code === "activated" ? "invalid" : code,
    accessEndsAt: typeof row.access_ends_at === "string" ? row.access_ends_at : null,
    invitedEmail: typeof row.invited_email === "string" ? row.invited_email : null,
  };
}

/**
 * Recusas que dependem da conta usada (outra conta / e-mail ainda não confirmado): o código fica
 * guardado para tentar de novo com a conta certa. As demais encerram este link no navegador.
 */
export function keepsPendingInvite(code: InviteActivationCode): boolean {
  return code === "email_mismatch" || code === "email_not_verified";
}

export async function activateTeacherInvite(token: string): Promise<InviteActivationResult> {
  const { data, error } = await supabase.rpc("teacher_invite_activate", { p_token: token });
  if (error) throw error;
  return parseActivationResult(data);
}

// ---------------------------------------------------------------------------------------------
// Convite do próprio professor (tela de fim do período)

export type TeacherInviteStatus = "pending" | "link_expired" | "active" | "expired" | "revoked";

export interface MyTeacherInvite {
  status: TeacherInviteStatus;
  activatedAt: string | null;
  accessEndsAt: string | null;
  daysRemaining: number;
}

export const MY_TEACHER_INVITE_QUERY_KEY = (teacherId: string | undefined) =>
  ["teacher-invite", teacherId] as const;

const STATUSES: readonly TeacherInviteStatus[] = ["pending", "link_expired", "active", "expired", "revoked"];

export function parseMyTeacherInvite(data: unknown): MyTeacherInvite | null {
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined;
  if (!row || !STATUSES.includes(row.status as TeacherInviteStatus)) return null;
  return {
    status: row.status as TeacherInviteStatus,
    activatedAt: typeof row.activated_at === "string" ? row.activated_at : null,
    accessEndsAt: typeof row.access_ends_at === "string" ? row.access_ends_at : null,
    daysRemaining: Math.max(0, Number(row.days_remaining) || 0),
  };
}

/** Função ainda não criada no banco (migration não aplicada): ninguém tem convite. */
export function isInviteSchemaMissing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "PGRST202" || error.code === "42883" || /could not find the function/i.test(error.message ?? "");
}

type RpcClient = Pick<typeof supabase, "rpc">;

/** Convite do próprio professor; função ausente (migration não aplicada) = sem convite. */
export async function fetchMyTeacherInvite(client: RpcClient = supabase, signal?: AbortSignal): Promise<MyTeacherInvite | null> {
  const request = client.rpc("my_teacher_invite");
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) {
    if (isInviteSchemaMissing(error)) return null;
    throw error;
  }
  return parseMyTeacherInvite(data);
}

/**
 * Espelho de apresentação de public.teacher_has_pro_access para o convite: um convite ativo vale
 * como Pro enquanto durar. O banco continua decidindo tudo; erros de leitura propagam (fail closed).
 */
export async function hasActiveInviteAccess(client: RpcClient = supabase, signal?: AbortSignal): Promise<boolean> {
  return (await fetchMyTeacherInvite(client, signal))?.status === "active";
}

/**
 * Tela "Seu período de acesso gratuito chegou ao fim": só quando o convite acabou (venceu ou foi
 * revogado) E o banco diz que a conta precisa assinar. Quem assinou nunca a vê.
 */
export function showInviteEndedScreen(
  invite: MyTeacherInvite | null | undefined,
  gate: string | undefined,
): boolean {
  return Boolean(invite && (invite.status === "expired" || invite.status === "revoked") && gate === "subscription_required");
}

// ---------------------------------------------------------------------------------------------
// Administração (super_admin; o banco confere a cada chamada)

export interface AdminTeacherInvite {
  id: string;
  email: string;
  teacher_name: string;
  duration_days: number;
  status: TeacherInviteStatus;
  created_at: string;
  link_expires_at: string;
  activated_at: string | null;
  access_ends_at: string | null;
  days_remaining: number;
  teacher_id: string | null;
  revoked_at: string | null;
  revoke_reason: string | null;
}

export const ADMIN_TEACHER_INVITES_QUERY_KEY = ["admin", "teacher-invites"] as const;
export const DEFAULT_INVITE_DAYS = 30;
export const MAX_INVITE_DAYS = 365;

export interface IssuedInvite {
  inviteId: string;
  token: string;
  linkExpiresAt: string;
}

function parseIssued(data: unknown): IssuedInvite {
  const row = (data ?? {}) as Record<string, unknown>;
  const token = normalizeInviteToken(row.token);
  if (!token || typeof row.invite_id !== "string") throw new Error("INVITE_UNEXPECTED_RESPONSE");
  return { inviteId: row.invite_id, token, linkExpiresAt: String(row.link_expires_at ?? "") };
}

export async function listTeacherInvites(): Promise<AdminTeacherInvite[]> {
  const { data, error } = await supabase.rpc("admin_list_teacher_invites");
  if (error) throw error;
  return (Array.isArray(data) ? data : []) as AdminTeacherInvite[];
}

export async function createTeacherInvite(input: {
  email: string;
  teacherName: string;
  durationDays: number;
}): Promise<IssuedInvite> {
  const { data, error } = await supabase.rpc("admin_create_teacher_invite", {
    p_email: input.email.trim(),
    p_teacher_name: input.teacherName.trim(),
    p_duration_days: input.durationDays,
  });
  if (error) throw error;
  return parseIssued(data);
}

export async function regenerateTeacherInviteLink(inviteId: string): Promise<IssuedInvite> {
  const { data, error } = await supabase.rpc("admin_regenerate_teacher_invite_link", { p_invite_id: inviteId });
  if (error) throw error;
  return parseIssued(data);
}

export async function extendTeacherInvite(inviteId: string, days: number): Promise<void> {
  const { error } = await supabase.rpc("admin_extend_teacher_invite", { p_invite_id: inviteId, p_days: days });
  if (error) throw error;
}

/**
 * Defines the exact duration of an invite (never adds): not activated yet → days counted from the
 * activation; already activated → ends at activated_at + days (refused if that end has passed).
 */
export async function setTeacherInviteDuration(inviteId: string, days: number): Promise<void> {
  const { error } = await supabase.rpc("admin_set_teacher_invite_duration", { p_invite_id: inviteId, p_days: days });
  if (error) throw error;
}

/** Who can have the duration changed: not revoked, and an activated invite still tied to its account. */
export function canSetInviteDuration(invite: Pick<AdminTeacherInvite, "status" | "activated_at" | "teacher_id">): boolean {
  if (invite.status === "revoked") return false;
  return !(invite.activated_at && !invite.teacher_id);
}

/**
 * End of the free access for a given duration, as the database computes it: activated invites end
 * at activated_at + days (exact days, not calendar rounding); not activated → null (counted from
 * the activation). Presentation only.
 */
export function inviteEndsAtForDuration(activatedAt: string | null, days: number): Date | null {
  if (!activatedAt) return null;
  const start = new Date(activatedAt).getTime();
  if (!Number.isFinite(start)) return null;
  return new Date(start + days * 86_400_000);
}

export async function revokeTeacherInvite(inviteId: string, reason?: string): Promise<void> {
  const { error } = await supabase.rpc("admin_revoke_teacher_invite", {
    p_invite_id: inviteId,
    p_reason: reason?.trim() || null,
  });
  if (error) throw error;
}

/** Marcadores estáveis levantados pelas RPCs; a tela traduz pela chave, nunca pelo texto. */
export const INVITE_ERROR_MARKERS = [
  "ADMIN_ONLY",
  "INVITE_ALREADY_OPEN",
  "INVITE_INVALID_EMAIL",
  "INVITE_INVALID_NAME",
  "INVITE_INVALID_DURATION",
  "INVITE_EXTENSION_TOO_LONG",
  "INVITE_DURATION_ALREADY_ENDED",
  "INVITE_NOT_FOUND",
  "INVITE_NOT_PENDING",
  "INVITE_REVOKED",
  "INVITE_ACCOUNT_DELETED",
] as const;
export type InviteErrorMarker = (typeof INVITE_ERROR_MARKERS)[number];

export function inviteErrorMarker(error: unknown): InviteErrorMarker | null {
  if (!error || typeof error !== "object") return null;
  const text = `${String((error as { message?: unknown }).message ?? "")} ${String((error as { details?: unknown }).details ?? "")}`;
  return INVITE_ERROR_MARKERS.find((marker) => text.includes(marker)) ?? null;
}

export function isValidInviteEmail(value: string): boolean {
  const email = value.trim();
  return email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
}

export function isValidInviteDays(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_INVITE_DAYS;
}

/**
 * Campo monetário em reais com formatação automática (pt-BR: ponto de milhar, vírgula decimal).
 *
 * Regras puras, usadas pelo CurrencyInput no modo `grouped` (meta de faturamento do onboarding):
 * - digitação: só dígitos e uma vírgula; letras, sinais e outros caracteres são descartados;
 *   o ponto digitado é tratado como separador de milhar (o próprio campo o insere);
 * - no máximo 2 casas decimais e no máximo MONEY_INPUT_MAX (R$ 9.999.999,99);
 * - colar: o texto inteiro precisa ser um valor válido (aceita "R$ 10.000,50", "10000,5",
 *   "10000.50"); texto com letras, negativo ou acima do limite é recusado, nunca "consertado"
 *   (assim "-500" nunca vira 500);
 * - ao sair do campo, completa os centavos ("10.000" → "10.000,00").
 * O valor real nunca muda: "10.000,00" vale dez mil reais (parseMoneyBRL).
 */
import { parseMoneyBRL } from "@/lib/growth-engine";

/** numeric(9,2): o maior valor com 2 casas decimais e 7 dígitos inteiros. */
export const MONEY_INPUT_MAX = 9_999_999.99;
const MAX_INTEGER_DIGITS = 7;

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/**
 * Formata o texto digitado. Devolve null quando a edição deve ser recusada (passaria do limite).
 * "" continua "" (campo vazio = pergunta pulada).
 */
export function formatGroupedMoneyInput(raw: string): string | null {
  const cleaned = raw.replace(/[^0-9,]/g, "");
  if (cleaned === "") return "";
  const comma = cleaned.indexOf(",");
  let integer = comma === -1 ? cleaned : cleaned.slice(0, comma);
  let decimals = comma === -1 ? null : cleaned.slice(comma + 1).replace(/,/g, "");
  integer = integer.replace(/^0+(?=\d)/, "");
  if (integer === "" && decimals !== null) integer = "0";
  if (decimals !== null && decimals.length > 2) decimals = decimals.slice(0, 2);
  if (integer.length > MAX_INTEGER_DIGITS) return null;
  return groupThousands(integer) + (decimals === null ? "" : `,${decimals}`);
}

/** Converte o texto do campo em número (reais) ou null quando vazio/inválido. */
export function parseGroupedMoney(value: string | null | undefined): number | null {
  return parseMoneyBRL(value ?? null);
}

/** Valor dentro das regras do campo: >= min (padrão: positivo), até 2 casas e até MONEY_INPUT_MAX. */
export function isValidMoneyAmount(value: number | null, min = 0.01): value is number {
  return (
    value !== null &&
    Number.isFinite(value) &&
    value >= min &&
    value <= MONEY_INPUT_MAX &&
    Math.abs(Math.round(value * 100) - value * 100) < 1e-6
  );
}

/** Texto canônico de um valor: 10000 → "10.000,00". */
export function formatMoneyAmount(value: number): string {
  const cents = Math.round(value * 100);
  const integer = Math.floor(cents / 100);
  const decimals = String(cents % 100).padStart(2, "0");
  return `${groupThousands(String(integer))},${decimals}`;
}

/** Ao sair do campo: completa os centavos; vazio continua vazio; texto inválido não muda. */
export function finalizeGroupedMoneyInput(value: string): string {
  if (value.trim() === "") return "";
  const amount = parseGroupedMoney(value);
  if (amount === null || amount > MONEY_INPUT_MAX) return value;
  return formatMoneyAmount(amount);
}

/**
 * Texto colado: aceito só se for, por inteiro, um valor válido (R$ e espaços são ignorados).
 * Devolve o texto formatado ou null (colagem recusada).
 */
export function normalizePastedMoney(text: string): string | null {
  const compact = text.replace(/R\$/gi, "").replace(/\s/g, "");
  if (compact === "" || /[^0-9.,]/.test(compact)) return null;
  const amount = parseMoneyBRL(compact);
  if (amount === null || amount > MONEY_INPUT_MAX || amount < 0) return null;
  if (Math.abs(Math.round(amount * 100) - amount * 100) >= 1e-6) return null;
  return formatMoneyAmount(amount);
}

/**
 * Posição do cursor depois de reformatar: mantém a mesma quantidade de dígitos/vírgula antes dele,
 * para que editar no meio do número não jogue o cursor para o fim.
 */
export function caretAfterFormat(rawBeforeCaret: string, formatted: string): number {
  const significant = rawBeforeCaret.replace(/[^0-9,]/g, "").replace(/^0+(?=\d)/, "").length;
  if (significant === 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (/[0-9,]/.test(formatted[i])) seen += 1;
    if (seen === significant) return i + 1;
  }
  return formatted.length;
}

/** Resposta opcional: vazia (pulada) ou um valor válido (>= min). Zero ou texto inválido não passam. */
export function isOptionalMoneyInputValid(value: string | null | undefined, min = 0.01): boolean {
  if (value === null || value === undefined || value.trim() === "") return true;
  return isValidMoneyAmount(parseGroupedMoney(value), min);
}

/**
 * Meta de faturamento do onboarding: R$ 1,00 a R$ 9.999.999,99. O mínimo segue a regra que o banco
 * já aplica (bloom_onboarding_initial_setup grava greatest(1, meta)), para nada mudar em silêncio.
 */
export const MONTHLY_GOAL_MIN = 1;

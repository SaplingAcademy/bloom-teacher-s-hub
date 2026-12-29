import React from "react";
import { Input } from "@/components/ui/input";
import {
  caretAfterFormat,
  finalizeGroupedMoneyInput,
  formatGroupedMoneyInput,
  normalizePastedMoney,
} from "@/lib/money-input";

export interface CurrencyInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> {
  value: string;
  onChange: (val: string) => void;
  className?: string;
  id?: string;
  placeholder?: string;
  required?: boolean;
  /**
   * Opt-in pt-BR mask (src/lib/money-input.ts): thousands dots while typing, at most 2 decimals and
   * R$ 9.999.999,99, invalid pastes refused, cents completed on blur. Off by default, so existing
   * fields (packages, finance) keep their behavior.
   */
  grouped?: boolean;
}

/**
 * CurrencyInput allows flexible decimal input for monetary values.
 * Accepts both comma (,) and dot (.) as decimal separators.
 * Allows empty input without auto-inserting '0'.
 * Prevents leading zeros concatenation (e.g. '05' becomes '5', while '0,5' is preserved).
 */
export function CurrencyInput({
  value,
  onChange,
  className,
  id,
  placeholder,
  required,
  grouped = false,
  onBlur,
  onPaste,
  ...props
}: CurrencyInputProps) {
  const placeCaret = (input: HTMLInputElement, position: number) => {
    requestAnimationFrame(() => {
      if (document.activeElement === input) input.setSelectionRange(position, position);
    });
  };

  const handleGroupedChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const raw = input.value;
    const caret = input.selectionStart ?? raw.length;
    const formatted = formatGroupedMoneyInput(raw);
    // over the limit: the edit is refused and the previous value stays
    const next = formatted ?? value;
    onChange(next);
    placeCaret(input, formatted === null ? Math.max(0, caret - (raw.length - value.length)) : caretAfterFormat(raw.slice(0, caret), next));
  };

  const handleGroupedPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    onPaste?.(e);
    e.preventDefault();
    const input = e.currentTarget;
    const text = e.clipboardData.getData("text");
    const start = input.selectionStart ?? value.length;
    const end = input.selectionEnd ?? value.length;
    // plain digits typed into the middle behave like typing; anything else must be a whole amount
    if (/^\d+$/.test(text.trim())) {
      const candidate = value.slice(0, start) + text.trim() + value.slice(end);
      const formatted = formatGroupedMoneyInput(candidate);
      if (formatted === null) return;
      onChange(formatted);
      placeCaret(input, caretAfterFormat(candidate.slice(0, start + text.trim().length), formatted));
      return;
    }
    const normalized = normalizePastedMoney(text);
    if (normalized === null) return; // letters, negative, too many decimals or over the limit
    onChange(normalized);
    placeCaret(input, normalized.length);
  };

  const handleGroupedBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    const finalized = finalizeGroupedMoneyInput(value);
    if (finalized !== value) onChange(finalized);
    onBlur?.(e);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let raw = e.target.value;

    // Allow empty string for clearing/deleting freely
    if (raw === "") {
      onChange("");
      return;
    }

    // Filter invalid characters: allow only digits, comma, and dot
    raw = raw.replace(/[^0-9.,]/g, "");

    // Prevent multiple decimal separators (keep only the first one)
    const firstSepIndex = raw.search(/[,.]/);
    if (firstSepIndex !== -1) {
      const sep = raw[firstSepIndex];
      const integerPart = raw.slice(0, firstSepIndex);
      const decimalPart = raw.slice(firstSepIndex + 1).replace(/[,.]/g, "");
      raw = integerPart + sep + decimalPart;
    }

    // Handle leading zeros: e.g. "05" -> "5", but "0,5" or "0.5" or "0" is kept
    if (/^0[0-9]/.test(raw)) {
      raw = raw.replace(/^0+/, "");
      if (raw === "") raw = "0";
    }

    onChange(raw);
  };

  return (
    <Input
      id={id}
      type="text"
      inputMode="decimal"
      value={value}
      onChange={grouped ? handleGroupedChange : handleChange}
      onBlur={grouped ? handleGroupedBlur : onBlur}
      onPaste={grouped ? handleGroupedPaste : onPaste}
      placeholder={placeholder}
      required={required}
      className={className}
      {...props}
    />
  );
}

import { describe, expect, it } from "vitest";
import {
  caretAfterFormat,
  finalizeGroupedMoneyInput,
  formatGroupedMoneyInput,
  formatMoneyAmount,
  isOptionalMoneyInputValid,
  isValidMoneyAmount,
  MONEY_INPUT_MAX,
  MONTHLY_GOAL_MIN,
  normalizePastedMoney,
  parseGroupedMoney,
} from "../src/lib/money-input";

describe("money input (pt-BR mask)", () => {
  it("groups thousands while typing and keeps the real value", () => {
    expect(formatGroupedMoneyInput("10000")).toBe("10.000");
    expect(finalizeGroupedMoneyInput("10.000")).toBe("10.000,00");
    expect(parseGroupedMoney("10.000,00")).toBe(10000);
    expect(formatGroupedMoneyInput("1234567")).toBe("1.234.567");
    expect(formatGroupedMoneyInput("12.0000")).toBe("120.000"); // dots are re-grouped, never decimals
  });

  it("drops letters, signs and invalid characters; one comma, at most 2 decimals", () => {
    expect(formatGroupedMoneyInput("-1a2b3")).toBe("123");
    expect(formatGroupedMoneyInput("R$ 5e3")).toBe("53");
    expect(formatGroupedMoneyInput("10,5,6")).toBe("10,56");
    expect(formatGroupedMoneyInput("10,567")).toBe("10,56");
    expect(formatGroupedMoneyInput(",5")).toBe("0,5");
    expect(formatGroupedMoneyInput("0005")).toBe("5");
    expect(formatGroupedMoneyInput("abc")).toBe("");
    expect(formatGroupedMoneyInput("")).toBe("");
  });

  it("refuses an edit above R$ 9.999.999,99", () => {
    expect(formatGroupedMoneyInput("9999999,99")).toBe("9.999.999,99");
    expect(formatGroupedMoneyInput("10000000")).toBeNull();
    expect(MONEY_INPUT_MAX).toBe(9999999.99);
  });

  it("accepts a paste only when the whole text is a valid amount", () => {
    expect(normalizePastedMoney("R$ 10.000,50")).toBe("10.000,50");
    expect(normalizePastedMoney("10000,5")).toBe("10.000,50");
    expect(normalizePastedMoney("10000.50")).toBe("10.000,50");
    expect(normalizePastedMoney(" 12.000 ")).toBe("12.000,00");
    expect(normalizePastedMoney("-500")).toBeNull(); // never turns into 500
    expect(normalizePastedMoney("12abc")).toBeNull();
    expect(normalizePastedMoney("1e5")).toBeNull();
    expect(normalizePastedMoney("10,555")).toBeNull();
    expect(normalizePastedMoney("10.000.000,00")).toBeNull();
    expect(normalizePastedMoney("9.999.999,99")).toBe("9.999.999,99");
  });

  it("validates amounts and optional answers (empty = skipped)", () => {
    expect(isValidMoneyAmount(10000)).toBe(true);
    expect(isValidMoneyAmount(0)).toBe(false);
    expect(isValidMoneyAmount(-5)).toBe(false);
    expect(isValidMoneyAmount(10.005)).toBe(false);
    expect(isValidMoneyAmount(MONEY_INPUT_MAX)).toBe(true);
    expect(isValidMoneyAmount(MONEY_INPUT_MAX + 0.01)).toBe(false);
    expect(isOptionalMoneyInputValid("", MONTHLY_GOAL_MIN)).toBe(true);
    expect(isOptionalMoneyInputValid("   ", MONTHLY_GOAL_MIN)).toBe(true);
    expect(isOptionalMoneyInputValid("0,50", MONTHLY_GOAL_MIN)).toBe(false);
    expect(isOptionalMoneyInputValid("0,99", MONTHLY_GOAL_MIN)).toBe(false); // refused, never rounded to 1
    expect(MONTHLY_GOAL_MIN).toBe(1);
    expect(isOptionalMoneyInputValid("9.999.999,99", MONTHLY_GOAL_MIN)).toBe(true);
    expect(isOptionalMoneyInputValid("0", MONTHLY_GOAL_MIN)).toBe(false);
    expect(isOptionalMoneyInputValid("1,00", MONTHLY_GOAL_MIN)).toBe(true);
    expect(isOptionalMoneyInputValid("12.0.0", MONTHLY_GOAL_MIN)).toBe(false);
  });

  it("formats amounts and keeps the caret after the same digits", () => {
    expect(formatMoneyAmount(10000)).toBe("10.000,00");
    expect(formatMoneyAmount(0.1 + 0.2)).toBe("0,30");
    expect(finalizeGroupedMoneyInput("")).toBe("");
    expect(finalizeGroupedMoneyInput("10,5")).toBe("10,50");
    expect(caretAfterFormat("1000", "1.000")).toBe(5);
    expect(caretAfterFormat("10", "10.000")).toBe(2);
    expect(caretAfterFormat("1", "1.000")).toBe(1);
  });
});

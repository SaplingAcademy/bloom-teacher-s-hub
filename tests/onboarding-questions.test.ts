import { describe, expect, it } from "bun:test";
import {
  ONBOARDING_QUESTIONS, legacyStepOf, nextPhase, previousPhase, questionPosition, questionProgress, resumePhase, visibleQuestions,
} from "../src/lib/onboarding-questions";

const days = { workingDays: ["Monday"] };
const noDays = { workingDays: [] };

describe("onboarding question map (one question per screen)", () => {
  it("lists all 14 questions of the 7 legacy steps, in order (pauses live on the hours screen)", () => {
    expect(ONBOARDING_QUESTIONS).toHaveLength(14);
    expect(ONBOARDING_QUESTIONS.map((q) => q.id)).not.toContain("restBlocks");
    expect(new Set(ONBOARDING_QUESTIONS.map((q) => q.step))).toEqual(new Set([1, 2, 3, 4, 5, 6, 7]));
    expect(visibleQuestions(days)).toHaveLength(14);
  });

  it("hides the hours questions without working days and counts from the visible list", () => {
    expect(visibleQuestions(noDays)).not.toContain("sameHours");
    expect(visibleQuestions(noDays)).not.toContain("hours");
    expect(questionPosition("timeOff", noDays)).toEqual({ index: 6, total: 12 });
    expect(questionPosition("timeOff", days)).toEqual({ index: 8, total: 14 });
    expect(questionPosition("name", days)).toEqual({ index: 1, total: 14 });
    expect(questionPosition("contracts", days)).toEqual({ index: 14, total: 14 });
  });

  it("moves forward and back, skipping hidden questions", () => {
    expect(nextPhase("welcome", days)).toBe("name");
    expect(nextPhase("workingDays", days)).toBe("sameHours");
    expect(nextPhase("workingDays", noDays)).toBe("timeOff");
    expect(nextPhase("hours", days)).toBe("timeOff");
    expect(nextPhase("contracts", days)).toBe("summary");
    expect(previousPhase("name", days)).toBeNull();
    expect(previousPhase("timeOff", noDays)).toBe("workingDays");
    expect(previousPhase("summary", days)).toBe("contracts");
  });

  it("keeps the legacy step for current_step readers", () => {
    expect(legacyStepOf("welcome")).toBe(0);
    expect(legacyStepOf("management")).toBe(1);
    expect(legacyStepOf("timeOff")).toBe(3);
    expect(legacyStepOf("summary")).toBe(8);
  });

  it("resumes on the saved question, a hidden one's next, or a legacy step's first question", () => {
    expect(resumePhase("packages", "4", days)).toBe("packages");
    expect(resumePhase("hours", "3", noDays)).toBe("timeOff");
    // the retired pauses screen resumes on the hours screen that now holds the pauses
    expect(resumePhase("restBlocks", "3", days)).toBe("hours");
    expect(resumePhase("restBlocks", "3", noDays)).toBe("timeOff");
    expect(resumePhase(null, "5", days)).toBe("monthlyGoal");
    expect(resumePhase(undefined, 3, days)).toBe("workingDays");
    expect(resumePhase(null, "0", days)).toBe("welcome");
    expect(resumePhase(null, "8", days)).toBe("summary");
    expect(resumePhase("bogus", "x", days)).toBeNull();
  });

  it("progress bar follows the real position", () => {
    expect(questionProgress("welcome", days)).toBe(0);
    expect(questionProgress("name", days)).toBeCloseTo(1 / 14);
    expect(questionProgress("contracts", days)).toBe(1);
    expect(questionProgress("timeOff", noDays)).toBeCloseTo(6 / 12);
    expect(questionProgress("summary", days)).toBe(1);
  });
});

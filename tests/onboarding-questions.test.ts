import { describe, expect, it } from "bun:test";
import {
  ONBOARDING_QUESTIONS, legacyStepOf, nextPhase, previousPhase, questionPosition, resumePhase, visibleQuestions,
} from "../src/lib/onboarding-questions";

const days = { workingDays: ["Monday"] };
const noDays = { workingDays: [] };

describe("onboarding question map (one question per screen)", () => {
  it("lists all 15 questions of the 7 legacy steps, in order", () => {
    expect(ONBOARDING_QUESTIONS).toHaveLength(15);
    expect(new Set(ONBOARDING_QUESTIONS.map((q) => q.step))).toEqual(new Set([1, 2, 3, 4, 5, 6, 7]));
    expect(visibleQuestions(days)).toHaveLength(15);
  });

  it("hides the hours questions without working days and counts from the visible list", () => {
    expect(visibleQuestions(noDays)).not.toContain("sameHours");
    expect(visibleQuestions(noDays)).not.toContain("hours");
    expect(questionPosition("restBlocks", noDays)).toEqual({ index: 6, total: 13 });
    expect(questionPosition("restBlocks", days)).toEqual({ index: 8, total: 15 });
    expect(questionPosition("name", days)).toEqual({ index: 1, total: 15 });
    expect(questionPosition("contracts", days)).toEqual({ index: 15, total: 15 });
  });

  it("moves forward and back, skipping hidden questions", () => {
    expect(nextPhase("welcome", days)).toBe("name");
    expect(nextPhase("workingDays", days)).toBe("sameHours");
    expect(nextPhase("workingDays", noDays)).toBe("restBlocks");
    expect(nextPhase("contracts", days)).toBe("summary");
    expect(previousPhase("name", days)).toBeNull();
    expect(previousPhase("restBlocks", noDays)).toBe("workingDays");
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
    expect(resumePhase("hours", "3", noDays)).toBe("restBlocks");
    expect(resumePhase(null, "5", days)).toBe("monthlyGoal");
    expect(resumePhase(undefined, 3, days)).toBe("workingDays");
    expect(resumePhase(null, "0", days)).toBe("welcome");
    expect(resumePhase(null, "8", days)).toBe("summary");
    expect(resumePhase("bogus", "x", days)).toBeNull();
  });
});

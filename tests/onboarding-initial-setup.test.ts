import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const insert = vi.fn();
const from = vi.fn(() => ({ insert }));
const saveMonthlyGoal = vi.fn();
const createTeacherTimeOffBatch = vi.fn();
vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: (...a: unknown[]) => rpc(...a), from: (...a: unknown[]) => from(...(a as [])) },
}));
vi.mock("@/lib/growth-engine", () => ({
  saveMonthlyGoal: (...a: unknown[]) => saveMonthlyGoal(...a),
}));
vi.mock("@/lib/time-off-engine", () => ({
  createTeacherTimeOffBatch: (...a: unknown[]) => createTeacherTimeOffBatch(...a),
}));

const { saveOnboardingInitialSetup, isInitialSetupRpcMissing } =
  await import("../src/lib/onboarding-initial-setup");

const setup = {
  packages: [
    { name: "Mensal", price: 480, lessons: 4, lesson_duration_minutes: 60, frequency: "Monthly" },
  ],
  monthlyGoal: 3000,
  timeOff: [{ start_date: "2026-12-20", end_date: "2026-12-31", title: "Férias" }],
};

describe("saveOnboardingInitialSetup", () => {
  beforeEach(() => {
    rpc.mockReset();
    insert.mockReset();
    from.mockClear();
    saveMonthlyGoal.mockReset();
    createTeacherTimeOffBatch.mockReset();
    insert.mockResolvedValue({ error: null });
    saveMonthlyGoal.mockResolvedValue({ success: true });
    createTeacherTimeOffBatch.mockResolvedValue({ success: true });
  });

  it("grava pelo RPC do banco, sem teacher_id no payload e sem gravações diretas", async () => {
    rpc.mockResolvedValue({ data: {}, error: null });
    expect(await saveOnboardingInitialSetup("teacher-1", setup)).toEqual({ success: true });
    expect(rpc).toHaveBeenCalledWith("bloom_onboarding_initial_setup", {
      p_packages: setup.packages,
      p_monthly_goal: 3000,
      p_time_off: [
        { start_date: "2026-12-20", end_date: "2026-12-31", title: "Férias", type: "Férias" },
      ],
    });
    expect(JSON.stringify(rpc.mock.calls[0])).not.toContain("teacher-1");
    expect(from).not.toHaveBeenCalled();
    expect(saveMonthlyGoal).not.toHaveBeenCalled();
  });

  it("erro do banco (ex.: assinatura exigida) é falha, nunca sucesso, e não tenta gravar direto", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "ACCESS_SUBSCRIPTION_REQUIRED" },
    });
    expect(await saveOnboardingInitialSetup("teacher-1", setup)).toEqual({
      success: false,
      error: "ACCESS_SUBSCRIPTION_REQUIRED",
    });
    expect(from).not.toHaveBeenCalled();
    expect(saveMonthlyGoal).not.toHaveBeenCalled();
    expect(createTeacherTimeOffBatch).not.toHaveBeenCalled();
  });

  it("sem a migration aplicada, recua para as gravações diretas de antes", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "PGRST202", message: "Could not find the function" },
    });
    expect(await saveOnboardingInitialSetup("teacher-1", setup)).toEqual({ success: true });
    expect(from).toHaveBeenCalledWith("packages");
    expect(insert).toHaveBeenCalledWith([
      { ...setup.packages[0], teacher_id: "teacher-1", method: "Pix" },
    ]);
    expect(saveMonthlyGoal).toHaveBeenCalledWith("teacher-1", 3000);
    expect(createTeacherTimeOffBatch).toHaveBeenCalledWith("teacher-1", [
      { startDate: "2026-12-20", endDate: "2026-12-31", type: "Férias", title: "Férias" },
    ]);
  });

  it("recuo: falha da meta continua sendo erro (como antes)", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "42883", message: "function does not exist" },
    });
    saveMonthlyGoal.mockResolvedValue({ success: false, error: "goal failed" });
    expect(await saveOnboardingInitialSetup("teacher-1", setup)).toEqual({
      success: false,
      error: "goal failed",
    });
  });

  it("nada a gravar: nenhuma chamada", async () => {
    expect(
      await saveOnboardingInitialSetup("teacher-1", {
        packages: [],
        monthlyGoal: null,
        timeOff: [],
      }),
    ).toEqual({ success: true });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("só função ausente conta como migration não aplicada", () => {
    expect(isInitialSetupRpcMissing({ code: "PGRST202" })).toBe(true);
    expect(
      isInitialSetupRpcMissing({ code: "42501", message: "ACCESS_SUBSCRIPTION_REQUIRED" }),
    ).toBe(false);
    expect(isInitialSetupRpcMissing(null)).toBe(false);
  });
});

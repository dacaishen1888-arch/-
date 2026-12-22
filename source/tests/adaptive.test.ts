import { describe, expect, it } from "vitest";
import { appliedThisWeek, applyProposal, dailyKcalDelta, inferTdee, intakeWeight, parseGoalPace, proposeWeek } from "../src/adaptive";
import { addDays, PROFILE_DEFAULT, targetsFor, type Entry } from "../src/logic";
import { validSyncKey } from "../src/sync";

function food(id: number, k: number): Entry {
  return { id, meal: "午餐", name: "饭", grams: 100, k, p: 40, c: 40, f: 10 };
}

function filled(start: string, days: number, kcal: number): Record<string, Entry[]> {
  const log: Record<string, Entry[]> = {};
  for (let i = 0; i <= days; i++) log[addDays(start, i)] = [food(1, kcal / 2), food(2, kcal / 2)];
  return log;
}

describe("adaptive targets", () => {
  it("drops incomplete days and downweights a partial day", () => {
    expect(intakeWeight(400, 1, 2000)).toBe(0);
    expect(intakeWeight(800, 2, 2200)).toBe(0);
    expect(intakeWeight(1200, 3, 2200)).toBe(0.5);
    expect(intakeWeight(2000, 3, 2200)).toBe(1);
  });

  it("refuses to guess before 14 days or when most days are incomplete", () => {
    const short = inferTdee([{ date: "2026-12-01", w: 80 }, { date: "2026-12-10", w: 79.6 }], filled("2026-12-01", 9, 2200), PROFILE_DEFAULT);
    expect(short.confidence).toBe("none");
    const holes = inferTdee(
      [{ date: "2026-11-01", w: 80 }, { date: "2026-11-20", w: 79.4 }],
      { "2026-11-01": [food(1, 2000), food(2, 200)] },
      PROFILE_DEFAULT,
    );
    expect(holes.confidence).toBe("none");
    expect(holes.reason).toContain("记全");
  });

  it("infers expenditure from the smoothed trend and logged intake", () => {
    const weights = Array.from({ length: 22 }, (_, i) => ({ date: addDays("2026-11-01", i), w: Math.round((80 - i * (1 / 21)) * 100) / 100 }));
    const read = inferTdee(weights, filled("2026-11-01", 21, 2200), PROFILE_DEFAULT);
    expect(read.spanDays).toBeGreaterThanOrEqual(14);
    expect(read.completeDays).toBeGreaterThanOrEqual(14);
    expect(read.confidence === "high" || read.confidence === "medium").toBe(true);
    expect(read.tdee).toBeGreaterThan(2200);
    expect(read.perWeek).toBeLessThan(0);
  });

  it("keeps protein, moves carbs first, and only writes after apply", () => {
    const weights = Array.from({ length: 22 }, (_, i) => ({ date: addDays("2026-11-01", i), w: 80 }));
    const read = inferTdee(weights, filled("2026-11-01", 21, 1800), PROFILE_DEFAULT);
    const pace = parseGoalPace({ mode: "cut", pct: 0.5 });
    const proposal = proposeWeek(PROFILE_DEFAULT, {}, read, pace, "2026-12-14");
    expect(proposal.ok).toBe(true);
    expect(proposal.sentence).toContain("蛋白不动");
    expect(proposal.carbDelta).toBeLessThan(0);
    expect(Math.abs(proposal.carbDelta * 4)).toBeGreaterThanOrEqual(Math.abs(proposal.fatDelta * 9));
    const before = targetsFor(PROFILE_DEFAULT, "2026-12-14", null, {});
    const snapshot = {};
    const next = applyProposal(snapshot, proposal.days);
    const monday = next[1];
    expect(monday?.pMin).toBeUndefined();
    expect(monday?.pMax).toBeUndefined();
    expect(monday?.cMin).not.toBe(before.cMin);
    expect(snapshot).toEqual({});
    expect(next[1]?.kcal).toBeGreaterThan(0);
    expect(dailyKcalDelta(80, { mode: "hold", pct: 0.5 })).toBe(0);
    expect(dailyKcalDelta(80, pace)).toBeLessThan(0);
  });

  it("syncs the pace and the undo snapshot as documents", () => {
    expect(validSyncKey("fl_goal_pace")).toBe(true);
    expect(validSyncKey("fl_adapt_undo")).toBe(true);
    expect(parseGoalPace({ mode: "bulk", pct: 9 }).pct).toBe(1.2);
    expect(parseGoalPace(null)).toEqual({ mode: "cut", pct: 0.5 });
  });
});

describe("appliedThisWeek", () => {
  it("locks repeat applies within the same week only", () => {
    const undo = { at: "2026-12-22", plan: {} };
    expect(appliedThisWeek(undo, "2026-12-22")).toBe(true);
    expect(appliedThisWeek(undo, "2026-12-27")).toBe(true);
    expect(appliedThisWeek(undo, "2026-12-28")).toBe(false);
    expect(appliedThisWeek(null, "2026-12-22")).toBe(false);
  });
});

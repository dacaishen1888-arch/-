import { describe, expect, it } from "vitest";
import { HIT_RULE, adherenceStreak, dayHit, weekSummary } from "../src/habit";
import { PROFILE_DEFAULT, addDays, calcTargets, dueReminders, targetsFor } from "../src/logic";
import type { Entry } from "../src/logic";
import type { Lift } from "../src/train";

function meal(id: number, k: number, p: number): Entry {
  return { id, meal: "午餐", name: "饭", grams: 100, k, p, c: 40, f: 10 };
}

describe("adherence", () => {
  it("counts a day only when protein hits the floor and calories stay within 5%", () => {
    const tg = calcTargets(PROFILE_DEFAULT, "train");
    expect(dayHit({ entries: 2, kcal: tg.kcal, protein: tg.pMin, targetK: tg.kcal, proteinMin: tg.pMin })).toBe(true);
    expect(dayHit({ entries: 2, kcal: tg.kcal * 1.06, protein: tg.pMin, targetK: tg.kcal, proteinMin: tg.pMin })).toBe(false);
    expect(dayHit({ entries: 2, kcal: tg.kcal, protein: tg.pMin - 1, targetK: tg.kcal, proteinMin: tg.pMin })).toBe(false);
    expect(dayHit({ entries: 0, kcal: 0, protein: 0, targetK: tg.kcal, proteinMin: tg.pMin })).toBe(false);
    expect(HIT_RULE).toContain("蛋白达到下限");
  });

  it("keeps yesterday's streak while today is still unfinished", () => {
    const today = "2026-12-16";
    const log: Record<string, Entry[]> = {};
    for (let i = 1; i <= 3; i++) {
      const date = addDays(today, -i);
      const tg = targetsFor(PROFILE_DEFAULT, date);
      log[date] = [meal(i, tg.kcal / 2, tg.pMin / 2), meal(i + 10, tg.kcal / 2, tg.pMin / 2)];
    }
    expect(adherenceStreak(log, today, PROFILE_DEFAULT)).toBe(3);
    log[addDays(today, -2)] = [meal(9, 100, 10)];
    expect(adherenceStreak(log, today, PROFILE_DEFAULT)).toBe(1);
  });

  it("summarizes the visible week", () => {
    const tg = calcTargets(PROFILE_DEFAULT, "train");
    const monday = "2026-12-14";
    const log = { [monday]: [meal(1, tg.kcal / 2, tg.pMin / 2), meal(2, tg.kcal / 2, tg.pMin / 2)] };
    const lifts: Record<string, Lift[]> = { [monday]: [{ id: 1, name: "杠铃卧推", kg: 60, reps: 5, sets: 3, part: "push" }] };
    const card = weekSummary(log, lifts, [{ date: monday, w: 80, waist: 90 }, { date: "2026-12-16", w: 79.4, waist: 89 }], PROFILE_DEFAULT, "2026-12-16", "2026-12-16");
    expect(card.hitDays).toBe(1);
    expect(card.avgProtein).toBe(tg.pMin);
    expect(card.weightDelta).toBe(-0.6);
    expect(card.waistDelta).toBe(-1);
    expect(card.sessions).toBe(1);
  });

  it("mentions the protein gap without adding a morning popup", () => {
    const tg = calcTargets(PROFILE_DEFAULT, true);
    const noon = dueReminders({ h: 12, m: 0, train: true, meals: ["早餐", "训练后"], breakfastCarbs: 50, tot: { k: 400, p: tg.pMin - 20, c: tg.cMin, f: 10 }, tg });
    expect(noon.some((item) => item.text.includes("还差蛋白 20 g"))).toBe(true);
    const morning = dueReminders({ h: 8, m: 0, train: true, meals: [], breakfastCarbs: null, tot: { k: 0, p: 0, c: 0, f: 0 }, tg });
    expect(morning.some((item) => item.id === "protein-gap")).toBe(false);
  });
});

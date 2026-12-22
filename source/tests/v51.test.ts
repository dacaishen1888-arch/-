import { describe, expect, it } from "vitest";
import { CN_COUNT, CN_FOODS } from "../src/cnFoods";
import { PROFILE_DEFAULT, addDays, calcTargets, parseWeekPlan, resolveDayKind, spendHint, targetsFor, todayRemain, type Entry } from "../src/logic";
import { pinyinScore } from "../src/pinyin";

const rice = CN_FOODS.find((f) => f[0] === "米饭(蒸)(均值)");
const breast = CN_FOODS.find((f) => f[0] === "鸡胸脯肉");
const egg = CN_FOODS.find((f) => f[0] === "蛋（鸡蛋，均值)");

describe("composition table", () => {
  it("keeps hundreds of foods and the published rice, chicken and egg rows", () => {
    expect(CN_COUNT).toBeGreaterThanOrEqual(300);
    expect(CN_FOODS).toHaveLength(CN_COUNT);
    expect(rice).toEqual(["米饭(蒸)(均值)", 118, 2.6, 25.9, 0.3, "mifanzhengjunzhi", "mfzjz", "谷类"]);
    expect(breast?.slice(0, 5)).toEqual(["鸡胸脯肉", 133, 19.4, 2.5, 5]);
    expect(egg?.slice(0, 5)).toEqual(["蛋（鸡蛋，均值)", 143, 13.3, 2.8, 8.8]);
  });
  it("matches pinyin and initials without hiding a Chinese match", () => {
    expect(pinyinScore("米饭(蒸)(均值)", "mifanzhengjunzhi", "mfzjz", "mifan")).toBeGreaterThan(0);
    expect(pinyinScore("鸡胸脯肉", "jixiongpurou", "jxpr", "jxr")).toBeGreaterThan(0);
    expect(pinyinScore("鸡胸脯肉", "jixiongpurou", "jxpr", "jx")).toBeGreaterThan(0);
    expect(pinyinScore("鸡胸肉(熟)", undefined, undefined, "jixiong")).toBeGreaterThan(0);
    expect(pinyinScore("米饭(熟)", undefined, undefined, "米饭")).toBe(0);
  });
});

describe("weekday plan", () => {
  it("uses the weekday targets on that day and keeps a manual kind", () => {
    const plan = parseWeekPlan({ 3: { kind: "rest", kcal: 1800, cMin: 110, cMax: 130, f: 60 } });
    expect(resolveDayKind("2026-12-16", {}, plan)).toBe("rest");
    expect(targetsFor(PROFILE_DEFAULT, "2026-12-16", {}, plan)).toMatchObject({ kind: "rest", kcal: 1800, cMin: 110, cMax: 130, f: 60, pMin: calcTargets(PROFILE_DEFAULT, "rest").pMin });
    expect(resolveDayKind("2026-12-16", { "2026-12-16": "train" }, plan)).toBe("train");
    expect(targetsFor(PROFILE_DEFAULT, "2026-12-16", { "2026-12-16": "train" }, plan).kcal).toBe(calcTargets(PROFILE_DEFAULT, "train").kcal);
    expect(targetsFor(PROFILE_DEFAULT, "2026-12-17", {}, plan).kind).toBe("train");
  });
});

describe("today remain", () => {
  const tg = calcTargets(PROFILE_DEFAULT, "train");
  it("counts protein at 160g and carbs at the floor", () => {
    const open = todayRemain({ k: 1000, p: tg.pMin - 1, c: tg.cMin - 1, f: 20 }, tg);
    expect(open.kcal.text).toBe(`还可吃 ${tg.kcal - 1000} kcal`);
    expect(open.protein).toMatchObject({ hit: false, left: 1, text: "蛋白还剩 1g" });
    expect(open.carbs).toMatchObject({ hit: false, left: 1, text: "碳水还剩 1g" });
    const hit = todayRemain({ k: tg.kcal, p: tg.pMin, c: tg.cMin, f: tg.f }, tg);
    expect(hit.protein.hit).toBe(true);
    expect(hit.carbs.hit).toBe(true);
    expect(hit.fat.text).toBe("脂肪还剩 0g");
  });
});

describe("expenditure hint", () => {
  it("stays quiet before two weeks and does not invent a target change", () => {
    const log: Record<string, Entry[]> = {};
    for (let i = 0; i < 10; i++) log[addDays("2026-12-01", i)] = [{ id: i, meal: "午餐", name: "饭", grams: 100, k: 2000, p: 160, c: 200, f: 50 }];
    expect(spendHint([{ date: "2026-12-01", w: 80 }, { date: "2026-12-10", w: 79.5 }], log, PROFILE_DEFAULT)).toBeNull();
  });
  it("estimates expenditure from the smoothed change and only suggests", () => {
    const log: Record<string, Entry[]> = {};
    for (let i = 0; i < 21; i++) log[addDays("2026-11-01", i)] = [{ id: i, meal: "午餐", name: "饭", grams: 100, k: 2100, p: 160, c: 220, f: 51 }];
    const weights = [
      { date: "2026-11-01", w: 82 },
      { date: "2026-11-08", w: 81.4 },
      { date: "2026-11-15", w: 80.8 },
      { date: "2026-11-21", w: 80.2 },
    ];
    const hint = spendHint(weights, log, PROFILE_DEFAULT);
    expect(hint).not.toBeNull();
    expect(hint!.days).toBeGreaterThanOrEqual(14);
    expect(hint!.avgIn).toBe(2100);
    expect(hint!.spend).toBeGreaterThan(hint!.avgIn);
    expect(hint!.adjust).toBeGreaterThan(0);
    expect(hint!.adjust).toBeLessThanOrEqual(150);
    expect(hint!.adjust % 50).toBe(0);
    expect(hint!.text).toContain(`上调约 ${hint!.adjust} kcal`);
    expect(hint!.text).toContain("不会改已经设好的目标");
    const flat = spendHint([{ date: "2026-11-01", w: 80 }, { date: "2026-11-21", w: 80 }], log, PROFILE_DEFAULT);
    // 减脂不减重：80kg 在 75–80 区间内，按维持对照，不再按每周减重 0.5kg 下调。
    expect(flat!.adjust).toBe(150);
    expect(flat!.text).toContain("75–80kg 区间内");
    expect(flat!.preview.avgAfter).toBe(flat!.targetAvg + 150);
    expect(flat!.preview.trainAfter).toBe(flat!.preview.trainBefore + 150);
    expect(flat!.preview.cardioAfter).toBe(flat!.preview.cardioBefore + 150);
    expect(flat!.preview.restAfter).toBe(flat!.preview.restBefore + 150);
    const sparse: Record<string, Entry[]> = {};
    for (let i = 0; i < 21; i++) sparse[addDays("2026-11-01", i)] = [{ id: i, meal: "午餐", name: "饭", grams: 100, k: 984, p: 80, c: 100, f: 30 }];
    const incomplete = spendHint(weights, sparse, PROFILE_DEFAULT);
    expect(incomplete!.adjust).toBe(0);
    expect(incomplete!.preview.incomplete).toBe(true);
    expect(incomplete!.text).toContain("先不按这个数调整热量");
  });
});

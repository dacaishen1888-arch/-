import { describe, expect, it } from "vitest";
import { CN_FOODS } from "../src/cnFoods";
import { parseMealLog } from "../src/parseMeal";
import { TALK_KEY, fallbackTurn, loadTalk, resolveTurn, saveTalk } from "../src/aiChat";
import { explode, validSyncKey } from "../src/sync";
import type { Food } from "../src/logic";

const lib: Food[] = CN_FOODS.map(([n, k, p, c, f]) => ({ n, k, p, c, f, g: 100, u: "100g" }));
const day = "2026-12-17";

const cold = "白菜豆干 200g 西兰花紫甘蓝胡萝卜凉菜 120g 东北血肠 100g";
const coldGlued = "白菜豆干200g西兰花紫甘蓝胡萝卜凉菜120g东北血肠100g";
const plate = "30个豆腐 100g糖黄糕 瘦肉50g 土豆粉条烩菜160g 猪肉莲菜饺子30g 猪耳朵50g 猪肝30g";
const plateTotals = `${plate}\n热量：710 kcal\n蛋白质：35 g\n脂肪：29 g\n碳水：75 g`;
const plateSameLine = `${plate} 热量：710 kcal 蛋白质：35 g 脂肪：29 g 碳水：75 g`;

const plateNames = ["北豆腐", "糖黄糕", "猪里脊(熟)", "土豆粉条烩菜", "猪肉莲菜饺子", "猪耳朵", "猪肝"];
const plateGrams = [30, 100, 50, 160, 30, 50, 30];

function sum(xs: number[]) {
  return Math.round(xs.reduce((a, b) => a + b, 0) * 10) / 10;
}

describe("doubao meal lines", () => {
  it("splits a cold-dish line that has spaces but no pause marks", () => {
    for (const text of [cold, coldGlued]) {
      const foods = parseMealLog(text, lib).foods;
      expect(foods.map((f) => f.name)).toEqual(["白菜豆干", "西兰花紫甘蓝胡萝卜凉菜", "东北血肠"]);
      expect(foods.map((f) => f.grams)).toEqual([200, 120, 100]);
      expect(sum(foods.map((f) => f.grams))).toBe(420);
    }
    const turned = resolveTurn([], cold, "not json", day, lib);
    expect(turned.pending.map((p) => [p.name, p.grams])).toEqual([
      ["白菜豆干", 200],
      ["西兰花紫甘蓝胡萝卜凉菜", 120],
      ["东北血肠", 100],
    ]);
    expect(turned.pending.some((p) => p.name === "白菜" || p.name === "豆干")).toBe(false);
  });

  it("reads grams written before the name, and treats 30个豆腐 as 30 grams", () => {
    const foods = parseMealLog(plate, lib).foods;
    expect(foods.map((f) => f.name)).toEqual(plateNames);
    expect(foods.map((f) => f.grams)).toEqual(plateGrams);
    expect(foods[0].grams).toBe(30);
    expect(foods[0].name).not.toContain("100g");
    expect(foods.every((f) => f.grams < 500)).toBe(true);
    const turned = resolveTurn([], plate, "not json", day, lib);
    expect(turned.pending.map((p) => p.grams)).toEqual(plateGrams);
    expect(turned.pending[0].grams).toBe(30);
  });

  it("keeps a meal total written beside the foods instead of replacing it", () => {
    for (const text of [plateTotals, plateSameLine]) {
      const meal = parseMealLog(text, lib);
      expect(meal.foods.map((f) => f.grams)).toEqual(plateGrams);
      expect(meal.totals).toMatchObject({ kcal: 710, protein: 35, fat: 29, carbs: 75 });
      expect(sum(meal.foods.map((f) => f.kcal))).toBe(710);
      expect(sum(meal.foods.map((f) => f.protein))).toBe(35);
      expect(sum(meal.foods.map((f) => f.fat))).toBe(29);
      expect(sum(meal.foods.map((f) => f.carbs))).toBe(75);
      expect(meal.foods[6].kcal).toBeLessThan(400);
      const turned = resolveTurn([], text, JSON.stringify({
        intent: "record",
        reply: "按每100g另估成 900 kcal",
        pending: [{ name: "包装食品", grams: 450, kcal: 900, protein: 40, carbs: 80, fat: 30 }],
      }), day, lib);
      expect(turned.pending.map((p) => p.name)).toEqual(plateNames);
      expect(sum(turned.pending.map((p) => p.kcal))).toBe(710);
      expect(turned.reply).toContain("热量：710 kcal");
      expect(turned.reply).toContain("蛋白质：35 g");
      expect(turned.reply).toContain("脂肪：29 g");
      expect(turned.reply).toContain("碳水：75 g");
      expect(turned.reply).not.toContain("900");
    }
  });

  it("lists each food when asked to calculate separately", () => {
    const first = resolveTurn([], plateTotals, "not json", day, lib);
    const split = resolveTurn(first.pending, "分开计算", "not json", day, lib);
    expect(split.pending.map((p) => p.name)).toEqual(plateNames);
    expect(split.pending.map((p) => p.grams)).toEqual(plateGrams);
    for (const name of plateNames) {
      expect(split.reply).toContain(name);
      expect(split.reply).toContain("蛋白质");
      expect(split.reply).toContain("脂肪");
      expect(split.reply).toContain("碳水");
      expect(split.reply).toContain("热量");
    }
    expect(split.reply).toMatch(/北豆腐 30g：蛋白质 .+脂肪 .+碳水 .+热量 /);
    expect(sum(split.pending.map((p) => p.kcal))).toBe(710);
    const offline = fallbackTurn(first.pending, "分开计算", day, lib);
    expect(offline?.reply).toContain("糖黄糕 100g");
    expect(offline?.pending).toHaveLength(7);
  });

  it("uses the summary format after 之后全部按这个来, including the next turn", () => {
    const lock = resolveTurn([], "之后全部按这个来。", "not json", day, lib);
    expect(lock.lock).toBe(true);
    expect(lock.format).toBe("summary");
    expect(lock.pending).toEqual([]);
    expect(lock.reply).toContain("本机");
    expect(lock.reply).toContain("离开页面后就不会记住");
    const next = resolveTurn([], cold, "not json", day, lib, { format: "summary" });
    expect(next.reply).toContain("白菜豆干200g");
    expect(next.reply).toContain("西兰花紫甘蓝胡萝卜凉菜120g");
    expect(next.reply).toContain("东北血肠100g");
    expect(next.reply).toContain("东北血肠100g\n总重：420 g");
    expect(next.reply).toContain("没有另做估算");
    const again = resolveTurn([], "以后最后都按照这个格式", "not json", day, lib, { format: "summary" });
    expect(again.lock).toBe(true);
    expect(again.format).toBe("summary");
    const eachLocked = resolveTurn(next.pending, "分开计算", "not json", day, lib, { format: "summary" });
    expect(eachLocked.format).toBe("each");
    expect(eachLocked.lock).toBeUndefined();
    expect(eachLocked.reply).toContain("白菜豆干 200g");
  });

  it("stores the dialogue on this phone and keeps it out of the diet sync", () => {
    expect(validSyncKey(TALK_KEY)).toBe(false);
    const saved = saveTalk([{ id: "m1", role: "user", text: cold }, { id: "m2", role: "assistant", text: "总重：420 g" }], "summary");
    expect(saved).toBe(true);
    expect(loadTalk().messages.map((m) => m.text)).toEqual([cold, "总重：420 g"]);
    expect(loadTalk().format).toBe("summary");
    const cells = explode({
      fl_log: JSON.stringify({ "2026-12-17": [{ id: 1, meal: "午餐", name: "米饭", grams: 100, k: 116, p: 2, c: 26, f: 0 }] }),
      [TALK_KEY]: localStorage.getItem(TALK_KEY),
    });
    expect([...cells.keys()].some((key) => key.includes("talk") || key.includes("对话"))).toBe(false);
    expect(cells.has(`fl_log\u001f2026-12-17\u001f1`)).toBe(true);
    localStorage.removeItem(TALK_KEY);
  });
});

import { describe, expect, it } from "vitest";
import { CN_FOODS } from "../src/cnFoods";
import { looksLikeLabel, pendingFromLabel, sameDish } from "../src/commonFoods";
import { addLocalHit, dedupeSentences, pendingFromHit, resolveTurn } from "../src/aiChat";
import { parseMealLog } from "../src/parseMeal";
import type { Food } from "../src/logic";

const lib: Food[] = CN_FOODS.map(([n, k, p, c, f]) => ({ n, k, p, c, f, g: 100, u: "100g" }));
const day = "2026-12-17";
const example = "豆腐30g 糖素糕100g 瘦肉50g 土豆粉条烩菜160g 猪肉连菜饺子30g 猪耳朵50g 猪肝30g";
const hint = "包装食品 每100g 约 710 kcal。按你给的 450g 换算，不用再填克数。点确认添加才会写入记录。";
const blob = {
  intent: "record",
  reply: `总重 450g、热量 710 kcal、蛋白 35g、脂肪 29g、碳水 75g。${hint}${hint}`,
  pending: [{
    name: "包装食品",
    grams: 450,
    kcal: 710,
    protein: 35,
    carbs: 75,
    fat: 29,
    每100g: { 能量: "710kcal", 蛋白质: "35g", 脂肪: "29g", 碳水化合物: "75g" },
  }],
};

function namesOf(text: string, raw = "not json") {
  return resolveTurn([], text, raw, day, lib).pending;
}

describe("several foods stay several foods", () => {
  it("splits the reported line into seven foods and ignores a packaged total", () => {
    const local = parseMealLog(example, lib);
    expect(local.foods).toHaveLength(7);
    const turn = resolveTurn([], example, JSON.stringify(blob), day, lib);
    expect(turn.pending).toHaveLength(7);
    expect(turn.pending.map((p) => p.grams)).toEqual([30, 100, 50, 160, 30, 50, 30]);
    expect(turn.pending.map((p) => p.name)).toEqual(["北豆腐", "糖素糕", "猪里脊(熟)", "土豆粉条烩菜", "猪肉连菜饺子", "猪耳朵", "猪肝"]);
    expect(turn.pending.some((p) => p.name === "包装食品")).toBe(false);
    expect(turn.pending.some((p) => Math.round(p.kcal) === 3195)).toBe(false);
    expect(turn.reply).not.toContain("按你给的 450g");
    expect(turn.reply.match(/点确认添加才会写入/g)?.length ?? 0).toBeLessThanOrEqual(1);
    expect(new Set(turn.pending.map((p) => p.name)).size).toBe(7);
    const ear = turn.pending.find((p) => p.name === "猪耳朵");
    expect(ear?.candidates || []).toContain("猪耳");
    expect(Math.round(turn.pending[0].kcal)).toBe(29);
    expect(Math.round(turn.pending[2].kcal)).toBe(78);
    expect(Math.round(turn.pending[6].kcal)).toBe(39);
  });

  it("still splits when the model is down, and accepts commas, pauses and newlines", () => {
    expect(namesOf(example).map((p) => p.name)).toEqual(["北豆腐", "糖素糕", "猪里脊(熟)", "土豆粉条烩菜", "猪肉连菜饺子", "猪耳朵", "猪肝"]);
    expect(namesOf("豆腐30g，瘦肉50g，米饭150g").map((p) => [p.name, p.grams])).toEqual([["北豆腐", 30], ["猪里脊(熟)", 50], ["米饭(熟)", 150]]);
    expect(namesOf("豆腐30g、瘦肉50g、米饭150g").map((p) => p.grams)).toEqual([30, 50, 150]);
    expect(namesOf("豆腐30克\n瘦肉50克\n米饭150克").map((p) => p.name)).toEqual(["北豆腐", "猪里脊(熟)", "米饭(熟)"]);
  });

  it("keeps a bowl of rice without grams, and a real nutrition label on its own path", () => {
    const bowl = namesOf("一碗饭");
    expect(bowl.map((p) => [p.name, p.grams, Math.round(p.kcal)])).toEqual([["米饭(熟)", 200, 232]]);
    const label = namesOf("九牛巴氏鲜奶\n营养成分表 每100g\n能量 266kJ\n蛋白质 3.0g\n脂肪 3.8g\n碳水化合物 4.4g\n200克");
    expect(label.some((p) => p.grams === 200 && Math.round(p.kcal) === 127)).toBe(true);
    const scoop = pendingFromLabel("营养成分表\n每100克含量\n能量 1649千焦\n蛋白质 79.0克\n脂肪 5.6克\n碳水化合物 5.8克\n钠 470毫克\n每份30克", "");
    expect(scoop.grams).toBe(30);
    expect(scoop.protein).toBeCloseTo(23.7, 5);
    expect(scoop.reply).toContain("每100g");
  });

  it("does not treat a portion total as per 100g", () => {
    const summary = "总重 450g\n热量 710 kcal\n蛋白 35g\n脂肪 29g\n碳水 75g";
    expect(looksLikeLabel(summary)).toBe(false);
    const turned = namesOf(summary);
    expect(turned).toHaveLength(1);
    expect(turned[0].name).not.toBe("包装食品");
    expect(turned[0].grams).toBe(450);
    expect(Math.round(turned[0].kcal)).toBe(710);
    expect(turned[0].protein).toBeCloseTo(35, 5);
    const pasted = "营养成分表\n能量 710kcal\n蛋白质 35g\n脂肪 29g\n碳水 75g\n总重 450g";
    expect(looksLikeLabel(pasted)).toBe(true);
    const label = pendingFromLabel(pasted, pasted);
    expect(label.grams).toBe(450);
    expect(Math.round(label.kcal)).toBe(710);
    expect(label.reply).not.toContain("每100g");
    expect(label.reply.match(/点确认添加才会写入记录/g)).toHaveLength(1);
  });

  it("uses a same-name model estimate for an unknown food and does not merge different dishes", () => {
    const raw = JSON.stringify({
      intent: "record",
      reply: hint + hint,
      pending: [
        { name: "糖素糕", grams: 100, kcal: 320, protein: 4, carbs: 70, fat: 3 },
        { name: "包装食品", grams: 450, kcal: 710, protein: 35, carbs: 75, fat: 29 },
        { name: "饺子", grams: 30, kcal: 80, protein: 3, carbs: 10, fat: 3 },
      ],
    });
    const turn = resolveTurn([], example, raw, day, lib);
    const cake = turn.pending.find((p) => p.name === "糖素糕");
    expect(cake).toMatchObject({ grams: 100, kcal: 320, source: "ai", missing: false });
    expect(turn.pending.find((p) => p.name === "猪肉连菜饺子")?.grams).toBe(30);
    expect(turn.pending.find((p) => p.name === "猪里脊(熟)")?.grams).toBe(50);
    expect(turn.pending.some((p) => p.name === "饺子" || p.name === "包装食品")).toBe(false);
    expect(dedupeSentences(hint + hint).match(/按你给的 450g/g)).toHaveLength(1);
    expect(sameDish("米饭", "米饭(熟)")).toBe(true);
    expect(sameDish("猪肉连菜饺子", "饺子")).toBe(false);
    expect(sameDish("猪肉连菜饺子", "瘦肉")).toBe(false);
    const merged = addLocalHit([
      pendingFromHit({ name: "猪肉连菜饺子", grams: 30, kcal: 0, protein: 0, carbs: 0, fat: 0, missing: true }),
    ], { name: "饺子", grams: 50, kcal: 110, protein: 5, carbs: 12, fat: 4 });
    expect(merged.map((p) => p.name)).toEqual(["猪肉连菜饺子", "饺子"]);
  });
});

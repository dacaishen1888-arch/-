import { describe, expect, it } from "vitest";
import { CN_FOODS } from "../src/cnFoods";
import { parseMealLog } from "../src/parseMeal";
import { resolveTurn } from "../src/aiChat";
import type { Food } from "../src/logic";

const lib: Food[] = CN_FOODS.map(([n, k, p, c, f]) => ({ n, k, p, c, f, g: 100, u: "100g" }));

function go(text: string) {
  return parseMealLog(text, lib);
}

describe("spoken meal text", () => {
  const samples: { text: string; names: (string | RegExp)[]; grams: number[]; kcal?: number[]; p?: number[]; c?: number[]; f?: number[]; missing?: boolean }[] = [
    { text: "米饭200克", names: ["米饭(熟)"], grams: [200], kcal: [232] },
    { text: "白米饭一碗", names: ["米饭(熟)"], grams: [200] },
    { text: "两个鸡蛋", names: ["鸡蛋(整个)"], grams: [100], kcal: [144] },
    { text: "鸡蛋两个", names: ["鸡蛋(整个)"], grams: [100] },
    { text: "半碗米饭", names: ["米饭(熟)"], grams: [100] },
    { text: "鸡胸150", names: ["鸡胸肉(熟)"], grams: [150] },
    { text: "鸡胸肉150克", names: ["鸡胸肉(熟)"], grams: [150] },
    { text: "一掌鸡胸", names: ["鸡胸肉(熟)"], grams: [100] },
    { text: "牛奶250ml", names: ["纯牛奶(全脂)"], grams: [250] },
    { text: "一杯牛奶", names: ["纯牛奶(全脂)"], grams: [250] },
    { text: "红薯200克", names: ["红薯(蒸)"], grams: [200] },
    { text: "燕麦40g", names: ["燕麦片(干)"], grams: [40] },
    { text: "一勺蛋白粉", names: ["乳清蛋白"], grams: [30], kcal: [118], p: [23.7], c: [1.7], f: [1.7] },
    { text: "乳清蛋白一勺", names: ["乳清蛋白"], grams: [30], kcal: [118] },
    { text: "一勺乳清", names: ["乳清蛋白"], grams: [30], kcal: [118] },
    { text: "午餐米饭200，鸡胸150，西兰花200", names: ["米饭(熟)", "鸡胸肉(熟)", "西兰花"], grams: [200, 150, 200] },
    { text: "早餐吃了燕麦50克和两个鸡蛋", names: ["燕麦片(干)", "鸡蛋(整个)"], grams: [50, 100] },
    { text: "米饭200 鸡胸150 鸡蛋2个", names: ["米饭(熟)", "鸡胸肉(熟)", "鸡蛋(整个)"], grams: [200, 150, 100] },
    { text: "200克米饭 + 150克鸡胸", names: ["米饭(熟)", "鸡胸肉(熟)"], grams: [200, 150] },
    { text: "香蕉一根", names: ["香蕉"], grams: [120] },
    { text: "香蕉两根", names: ["香蕉"], grams: [240] },
    { text: "苹果一个", names: ["苹果"], grams: [200] },
    { text: "豆腐150g", names: ["北豆腐"], grams: [150] },
    { text: "虾仁100克", names: ["虾仁"], grams: [100] },
    { text: "三文鱼150g", names: ["三文鱼"], grams: [150] },
    { text: "希腊酸奶150克", names: ["希腊酸奶(无糖)"], grams: [150] },
    { text: "全麦面包两片", names: ["全麦面包"], grams: [60] },
    { text: "馒头一个", names: ["馒头"], grams: [100] },
    { text: "半个馒头", names: ["馒头"], grams: [50] },
    { text: "玉米一根", names: ["玉米(煮)"], grams: [200] },
    { text: "黄瓜一根", names: ["黄瓜"], grams: [200] },
    { text: "番茄一个", names: ["番茄"], grams: [150] },
    { text: "橄榄油一勺", names: ["橄榄油"], grams: [10] },
    { text: "牛肉100克", names: ["瘦牛肉(熟)"], grams: [100] },
    { text: "瘦牛肉一掌", names: ["瘦牛肉(熟)"], grams: [100] },
    { text: "伊利纯牛奶250毫升", names: ["纯牛奶(全脂)"], grams: [250] },
    { text: "鸡腿一个", names: ["鸡腿"], grams: [100] },
    { text: "水煮蛋2个", names: ["鸡蛋(整个)"], grams: [100] },
    { text: "面条一碗", names: ["面条(煮熟)"], grams: [250] },
    { text: "豆浆一杯", names: ["豆浆(无糖)"], grams: [300] },
    { text: "酸奶200g", names: ["希腊酸奶(无糖)"], grams: [200] },
    { text: "鸡蛋清3个", names: ["鸡蛋白"], grams: [300] },
    { text: "200g鸡胸肉", names: ["鸡胸肉(熟)"], grams: [200] },
    { text: "今天午餐：一碗饭、一掌肉、一份菜", names: ["米饭(熟)", "猪里脊(熟)", "小白菜"], grams: [200, 100, 150] },
    { text: "晚餐：米饭150克、青菜200克、鱼100克", names: ["米饭(熟)", "小白菜", /^鲈鱼/], grams: [150, 200, 100] },
    { text: "午餐一碗饭、两个鸡旦、一掌肉", names: ["米饭(熟)", "鸡蛋(整个)", "猪里脊(熟)"], grams: [200, 100, 100], kcal: [232, 144, 155] },
  ];

  it("reads the spoken corpus", () => {
    const fails: string[] = [];
    for (const sample of samples) {
      const got = go(sample.text);
      const names = got.foods.map((f) => f.name);
      const grams = got.foods.map((f) => f.grams);
      const badName = sample.names.some((n, i) => typeof n === "string" ? names[i] !== n : !n.test(names[i] || ""));
      const badGram = sample.grams.some((g, i) => grams[i] !== g);
      const badK = sample.kcal?.some((k, i) => Math.round(got.foods[i]?.kcal || 0) !== k);
      if (got.foods.length !== sample.names.length || badName || badGram || badK || got.foods.some((f) => /^(碳水|蛋白质|蛋白|脂肪|热量)$/.test(f.name))) {
        fails.push(`${sample.text} => ${names.join(",")} @ ${grams.join(",")}`);
      }
    }
    expect(fails).toEqual([]);
  });

  it("keeps a labelled portion as one food and scales from that base", () => {
    const text = "双汇鸡肉肠 105g\n碳水：10.5g\n蛋白质：11.55g\n脂肪：10.5g";
    const food = go(text).foods;
    expect(food).toHaveLength(1);
    expect(food[0].name).toBe("双汇鸡肉肠");
    expect(food[0].grams).toBe(105);
    expect(food[0].carbs).toBeCloseTo(10.5, 5);
    expect(food[0].protein).toBeCloseTo(11.55, 5);
    expect(food[0].fat).toBeCloseTo(10.5, 5);
    expect(food[0].kcal).toBeCloseTo(182.7, 5);
    const line = go("双汇鸡肉肠105g 碳水10.5 蛋白11.55 脂肪10.5").foods;
    expect(line).toHaveLength(1);
    expect(line[0].kcal).toBeCloseTo(182.7, 5);
    const turned = resolveTurn([], text, JSON.stringify({
      intent: "record", reply: "拆开了", pending: [
        { name: "双汇鸡肉肠", grams: 105, kcal: 183, protein: 11.55, carbs: 10.5, fat: 10.5 },
        { name: "碳水", grams: 105, kcal: 42, protein: 0, carbs: 10.5, fat: 0 },
        { name: "蛋白质", grams: 10.5, kcal: 46, protein: 11.55, carbs: 0, fat: 0 },
        { name: "脂肪", grams: 11.6, kcal: 95, protein: 0, carbs: 0, fat: 10.5 },
      ],
    }), "2026-12-16", lib);
    expect(turned.pending).toHaveLength(1);
    expect(turned.pending[0].name).toBe("双汇鸡肉肠");
    expect(Math.round(turned.pending[0].kcal)).toBe(183);
  });

  it("does not drop an unknown food, and offers close names", () => {
    const snack = go("神秘零食50g");
    expect(snack.foods).toHaveLength(1);
    expect(snack.foods[0].missing).toBe(true);
    expect(snack.foods[0].grams).toBe(50);
    const typo = go("鸡胸内150");
    expect(typo.foods[0].missing).toBe(true);
    expect(typo.foods[0].candidates || []).toContain("鸡胸肉(熟)");
    const bar = go("蛋白棒一根");
    expect(bar.foods).toHaveLength(1);
    expect(bar.foods[0].name).toBe("蛋白棒");
  });

  it("treats a dish name as a title and splits ingredients that are stuck together", () => {
    const text = "鸭腿饭 鸭腿（去皮去骨）100g 米饭300g   青菜30g豆干20g  鸡蛋50g";
    const foods = go(text).foods;
    expect(foods.map((f) => f.name)).toEqual(["鸭胸脯肉", "米饭(熟)", "小白菜", "豆腐干(均值)", "鸡蛋(整个)"]);
    expect(foods.map((f) => f.grams)).toEqual([100, 300, 30, 20, 50]);
    expect(foods[0].kcal).toBeCloseTo(91, 5);
    expect(foods[0].protein).toBeCloseTo(15, 5);
    expect(foods[0].carbs).toBeCloseTo(4, 5);
    expect(foods[0].fat).toBeCloseTo(1.5, 5);
    expect(foods[1].kcal).toBeCloseTo(348, 5);
    expect(foods[2].kcal).toBeCloseTo(5.1, 5);
    expect(foods[3].kcal).toBeCloseTo(28.6, 5);
    expect(foods[4].kcal).toBeCloseTo(72, 5);
    const bowl = go("牛肉面 面条200g 牛肉80g").foods;
    expect(bowl.map((f) => f.name)).toEqual(["面条(煮熟)", "瘦牛肉(熟)"]);
    expect(bowl.map((f) => f.grams)).toEqual([200, 80]);
    expect(go("鸡蛋 米饭200克").foods.map((f) => f.name)).toEqual(["鸡蛋(整个)", "米饭(熟)"]);
  });
});

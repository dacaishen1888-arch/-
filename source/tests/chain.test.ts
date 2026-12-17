import { describe, expect, it } from "vitest";
import { CHAIN_ROWS, NO_OFFICIAL_MACRO_BRANDS, chainFoods } from "../src/chainFoods";
import { r0 } from "../src/logic";
import { pinyinScore } from "../src/pinyin";

describe("chain restaurant foods", () => {
  it("keeps official items tied to published kilojoules and labels estimates", () => {
    const foods = chainFoods();
    const official = CHAIN_ROWS.filter((row) => !row.estimate);
    expect(official.length).toBe(28);
    expect(new Set(official.map((row) => row.brand))).toEqual(new Set(["麦当劳"]));
    for (const row of official) {
      const food = foods.find((item) => item.n === row.n);
      expect(food?.k).toBe(r0((row.kj || 0) / 4.184));
      expect(food?.u).toContain("麦当劳中国官网");
      expect(food?.u).toContain("2025-04");
      expect(food?.n.includes("估算")).toBe(false);
    }
    for (const row of CHAIN_ROWS.filter((item) => item.estimate)) {
      const food = foods.find((item) => item.n === `${row.n}（估算）`);
      expect(food?.u).toContain("估算");
      expect(food?.n.endsWith("（估算）")).toBe(true);
    }
    for (const brand of NO_OFFICIAL_MACRO_BRANDS) {
      expect(foods.some((food) => !food.n.includes("估算") && food.n.includes(brand))).toBe(false);
    }
    const bigmac = foods.find((food) => food.n === "麦当劳·巨无霸");
    expect(pinyinScore(bigmac!.n, bigmac!.py, bigmac!.ini, "jwb")).toBeGreaterThan(0);
    expect(pinyinScore(bigmac!.n, bigmac!.py, bigmac!.ini, "mdl")).toBeGreaterThan(0);
  });
});

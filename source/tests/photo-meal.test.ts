import { describe, expect, it, vi } from "vitest";
import { CN_FOODS } from "../src/cnFoods";
import { callAiRaw, explainAiFailure, loadAi, pendingFromPhoto } from "../src/aiChat";
import type { Food } from "../src/logic";

const lib: Food[] = CN_FOODS.map(([n, k, p, c, f]) => ({ n, k, p, c, f, g: 100, u: "100g" }));

describe("photo recognition uses the local food table", () => {
  it("matches names and grams and does not trust model macros", () => {
    const raw = JSON.stringify({
      kind: "foods",
      items: [
        { name: "鸭腿饭", grams: 400, kcal: 900 },
        { name: "鸭腿（去皮去骨）", grams: 100 },
        { name: "米饭", grams: 300 },
        { name: "青菜", grams: 30 },
        { name: "豆干", grams: 20 },
        { name: "鸡蛋", grams: 50 },
      ],
    });
    const seen = pendingFromPhoto(raw, lib, "午餐");
    expect(seen.pending.map((p) => p.name)).toEqual(["鸭胸脯肉", "米饭(熟)", "小白菜", "豆腐干(均值)", "鸡蛋(整个)"]);
    expect(seen.pending.map((p) => p.grams)).toEqual([100, 300, 30, 20, 50]);
    expect(seen.pending[1].kcal).toBeCloseTo(348, 5);
    expect(seen.pending[0].kcal).toBeCloseTo(91, 5);
    expect(seen.reply).toContain("确认添加");
  });

  it("converts a label's kJ and leaves grams editable", () => {
    const seen = pendingFromPhoto(JSON.stringify({
      kind: "label",
      name: "九牛巴氏鲜奶",
      per: "100g",
      servingGrams: null,
      energy: 266,
      energyUnit: "kJ",
      protein: 3,
      fat: 3.8,
      carbs: 4.4,
    }), lib);
    const item = seen.pending[0];
    expect(item.name).toBe("九牛巴氏鲜奶");
    expect(item.grams).toBe(100);
    expect(item.kcal).toBeCloseTo(266 / 4.184, 5);
    expect(item.protein).toBeCloseTo(3, 5);
    expect(item.missing).toBe(false);
    expect(item.source).toBe("table");
    expect(seen.reply).toContain("千焦");
  });

  it("keeps an unknown food and does not fail silently on junk", () => {
    const unknown = pendingFromPhoto('{"kind":"foods","items":[{"name":"鸡胸内","grams":40}]}', lib);
    expect(unknown.pending[0].missing).toBe(true);
    expect(unknown.pending[0].grams).toBe(40);
    expect(unknown.pending[0].candidates || []).toContain("鸡胸肉(熟)");
    const junk = pendingFromPhoto("不是 json", lib);
    expect(junk.pending).toEqual([]);
    expect(junk.reply).toContain("无法解析");
  });
});

describe("zhipu errors stay readable", () => {
  it("names quota, invalid key, and timeout without calling through", async () => {
    expect(explainAiFailure(429, '{"error":{"message":"余额不足"}}')).toContain("额度");
    expect(explainAiFailure(401, "")).toContain("API Key");
    const fetchMock = vi.fn(async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); });
    vi.stubGlobal("fetch", fetchMock);
    await expect(callAiRaw({ key: "test-key-1234", base: "https://example.test/v4", tm: "glm-4.7-flash", vm: "glm-4.6v-flash" }, [])).rejects.toThrow(/超时/);
    localStorage.setItem("fl_ai", JSON.stringify({ key: "abc", tm: "glm-4-flash", vm: "glm-4v-flash" }));
    expect(loadAi().tm).toBe("glm-4.7-flash");
    expect(loadAi().vm).toBe("glm-4.6v-flash");
    vi.unstubAllGlobals();
  });
});

import { describe, expect, it, vi } from "vitest";
import { CN_FOODS } from "../src/cnFoods";
import { callAiRaw, explainAiFailure, loadAi, parseModelPayload, pendingFromPhoto, testZhipu } from "../src/aiChat";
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
  it("shows the status code and Zhipu's own message, and strips a markdown fence", async () => {
    const key = "secret-key-should-not-leak";
    const told = explainAiFailure(401, JSON.stringify({ error: { code: "1000", message: `身份验证失败 ${key}` } }), key);
    expect(told).toContain("HTTP 401");
    expect(told).toContain("错误码 1000");
    expect(told).toContain("身份验证失败");
    expect(told).not.toContain(key);
    const fenced = "```json\n" + JSON.stringify({ intent: "chat", reply: "围栏里的回复", pending: null }) + "\n```";
    expect(parseModelPayload(fenced).reply).toBe("围栏里的回复");
    const thought = "先想一下 {不是json} 然后给出\n```json\n" + JSON.stringify({ intent: "chat", reply: "思考后面的回复", pending: null }) + "\n```";
    expect(parseModelPayload(thought).reply).toBe("思考后面的回复");
    const fetchMock = vi.fn(async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: { code: "1211", message: "模型不存在，请检查模型代码" } }) }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(testZhipu({ key: "test-key-1234", base: "https://example.test/v4/chat/completions", tm: "glm-4-flash", vm: "glm-4v-flash" })).rejects.toThrow(/HTTP 400/);
    await expect(testZhipu({ key: "test-key-1234", base: "https://example.test/v4", tm: "glm-4-flash", vm: "glm-4v-flash" })).rejects.toThrow(/glm-4.7-flash/);
    vi.unstubAllGlobals();
  });

  it("names timeout without calling through", async () => {
    const fetchMock = vi.fn(async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); });
    vi.stubGlobal("fetch", fetchMock);
    await expect(callAiRaw({ key: "test-key-1234", base: "https://example.test/v4", tm: "glm-4.7-flash", vm: "glm-4.6v-flash" }, [])).rejects.toThrow(/超时/);
    localStorage.setItem("fl_ai", JSON.stringify({ key: "abc", tm: "glm-4-flash", vm: "glm-4v-flash" }));
    expect(loadAi().tm).toBe("glm-4.7-flash");
    expect(loadAi().vm).toBe("glm-4.6v-flash");
    vi.unstubAllGlobals();
  });
});

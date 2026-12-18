import { describe, expect, it, vi } from "vitest";
import { pendingFromLabel } from "../src/commonFoods";
import { buildChatMessages, callAiRaw, chatRequestBody, entriesFromPending, looksLikeApiKey, pendingFromHit, resolveTurn, scalePending, withBase, type PendingFood } from "../src/aiChat";

const rice = (grams = 200, kcal = 232): PendingFood => withBase({ id: "rice", name: "米饭", grams, kcal, protein: 5.2, carbs: 52, fat: 0.6, meal: "午餐", source: "ai" });
const egg = (): PendingFood => withBase({ id: "egg", name: "鸡蛋", grams: 100, kcal: 144, protein: 13, carbs: 1.5, fat: 9, meal: "午餐", source: "ai" });

describe("chat turns do not write food by themselves", () => {
  it("asks the model for a full pending list and does not include a key or a food log", () => {
    const msgs = buildChatMessages([rice()], [{ role: "user", content: "早餐吃了什么" }, { role: "assistant", content: "还没写入记录" }], "米饭改成150克");
    const blob = JSON.stringify(msgs);
    expect(blob).toContain("米饭改成150克");
    expect(blob).toContain("还没写入饮食记录");
    expect(blob).not.toContain("test-key");
    expect(blob).not.toContain("fl_log");
    expect(msgs.filter((m) => m.role !== "system")).toHaveLength(3);
    const long = Array.from({ length: 8 }, (_, i) => ({ role: "user" as const, content: `h${i}` }));
    expect(buildChatMessages([], long, "再加鸡蛋").filter((m) => m.role === "user")).toHaveLength(7);
    expect(Object.keys(chatRequestBody("glm-4.7-flash", msgs)).sort()).toEqual(["max_tokens", "messages", "model", "temperature", "thinking"]);
  });
  it("turns a nutrition question into chat even if the model returns foods", () => {
    const prev = [rice()];
    const raw = JSON.stringify({ intent: "record", reply: "鸡胸不算特别高", pending: [{ name: "鸡胸肉", grams: 100, kcal: 165, protein: 31, carbs: 0, fat: 4 }] });
    const turn = resolveTurn(prev, "鸡胸肉热量高吗", raw, "2026-11-08");
    expect(turn.intent).toBe("chat");
    expect(turn.pending).toEqual(prev);
    expect(turn.date).toBeNull();
  });
  it("records several foods, revises grams without a duplicate, and adds an egg", () => {
    const first = resolveTurn([], "午餐吃了米饭200克和两个鸡蛋", JSON.stringify({
      intent: "record", reply: "两样，估算，还没写入", pending: [
        { name: "米饭", grams: 200, kcal: 232, protein: 5.2, carbs: 52, fat: 0.6, meal: "午餐" },
        { name: "鸡蛋", grams: 50, kcal: 72, protein: 6.5, carbs: 0.8, fat: 4.5 },
        { name: "鸡蛋", grams: 50, kcal: 72, protein: 6.5, carbs: 0.7, fat: 4.5 },
      ],
    }), "2026-11-08");
    expect(first.pending.map((p) => p.name)).toEqual(["米饭(熟)", "鸡蛋(整个)"]);
    expect(first.pending[1].grams).toBe(100);
    expect(first.pending[1].kcal).toBe(144);
    const revised = resolveTurn(first.pending, "米饭改成150克", JSON.stringify({
      intent: "revise", reply: "米饭改为150克", pending: [{ name: "米饭", grams: 150, kcal: 232, protein: 5.2, carbs: 52, fat: 0.6 }],
    }), "2026-11-08");
    expect(revised.pending.map((p) => p.name)).toEqual(["米饭(熟)", "鸡蛋(整个)"]);
    expect(revised.pending[0].grams).toBe(150);
    expect(revised.pending[0].kcal).toBeCloseTo(174, 5);
    const added = resolveTurn([rice()], "再加两个鸡蛋", JSON.stringify({
      intent: "revise", reply: "加上鸡蛋", pending: [egg()],
    }), "2026-11-08");
    expect(added.pending.map((p) => p.name)).toEqual(["鸡蛋(整个)", "米饭"]);
  });
  it("uses the built-in table when the model response is garbage", () => {
    const prev = [rice()];
    const turn = resolveTurn(prev, "米饭200克", "not json", "2026-11-08");
    expect(turn.error).toBeUndefined();
    expect(turn.pending).toHaveLength(1);
    expect(turn.pending[0].grams).toBe(200);
    expect(turn.pending[0].kcal).toBeCloseTo(232, 5);
    const kept = resolveTurn(prev, "zzzz", "not json", "2026-11-08");
    expect(kept.error).toContain("无法解析");
    expect(kept.pending).toBe(prev);
  });
  it("commits the portion totals once, not a second per-100g conversion", () => {
    const items = [rice(), egg()];
    const rows = entriesFromPending(items, "早餐");
    expect(rows.map((r) => r.k)).toEqual([232, 144]);
    expect(rows[0].grams).toBe(200);
    expect(scalePending(rice(), 100).kcal).toBeCloseTo(116, 5);
  });
  it("refuses to treat a pasted key as a meal", () => {
    expect(looksLikeApiKey("sk-test-1234567890abcdef")).toBe(true);
    expect(looksLikeApiKey("米饭200克")).toBe(false);
  });
});

describe("milk nutrition and stated grams", () => {
  const per100 = { 能量: "266kJ", 蛋白质: "3.0g", 脂肪: "3.8g", 碳水化合物: "4.4g" };
  it("converts kJ per 100g and scales 200g to about 127 kcal", () => {
    const turn = resolveTurn([], "牛奶巴氏200克", JSON.stringify({
      intent: "record",
      reply: "每100g 能量 266 kJ、蛋白 3.0g、脂肪 3.8g、碳水 4.4g",
      pending: [{ name: "牛奶巴氏", grams: 200, 每100g: per100 }],
    }), "2026-11-12");
    const milk = turn.pending[0];
    expect(Math.round(milk.kcal)).toBe(127);
    expect(milk.protein).toBeCloseTo(6, 5);
    expect(milk.carbs).toBeCloseTo(8.8, 5);
    expect(milk.fat).toBeCloseTo(7.6, 5);
    expect(milk.missing).toBeFalsy();
  });
  it("estimates kcal from macros and reads nutrition out of the reply when the fields are zero", () => {
    const estimated = resolveTurn([], "鸡胸100克", JSON.stringify({
      intent: "record", reply: "估算", pending: [{ name: "鸡胸", grams: 100, kcal: 0, protein: "30g", carbs: "0", fat: "5g" }],
    }), "2026-11-12");
    expect(estimated.pending[0].kcal).toBeCloseTo(165, 5);
    expect(estimated.pending[0].missing).toBeFalsy();
    const fromReply = resolveTurn([], "牛奶巴氏200", JSON.stringify({
      intent: "record",
      reply: "牛奶巴氏每100g：能量266kJ，蛋白3.0g，脂肪3.8g，碳水4.4g",
      pending: [{ name: "牛奶巴氏", grams: 200, kcal: 0, protein: 0, carbs: 0, fat: 0 }],
    }), "2026-11-12");
    expect(Math.round(fromReply.pending[0].kcal)).toBe(127);
    expect(fromReply.pending[0].protein).toBeCloseTo(6, 5);
    const blank = resolveTurn([], "神秘酱", JSON.stringify({
      intent: "record", reply: "没有查到营养", pending: [{ name: "神秘酱", grams: 30, kcal: 0, protein: 0, carbs: 0, fat: 0 }],
    }), "2026-11-12");
    expect(blank.pending[0].missing).toBe(true);
    expect(entriesFromPending(blank.pending, "午餐")).toEqual([]);
  });
  it("uses a gram amount the user already gave and does not ask again", () => {
    const prev = [withBase({ id: "milk", name: "牛奶巴氏", grams: 100, kcal: 266 / 4.184, protein: 3, carbs: 4.4, fat: 3.8, source: "ai" })];
    const ask = JSON.stringify({ intent: "chat", reply: "请输入牛奶巴氏的克数", pending: null });
    for (const text of ["200", "200g", "200克", "200ml"]) {
      const turn = resolveTurn(prev, text, ask, "2026-11-12");
      expect(turn.pending[0].grams).toBe(200);
      expect(Math.round(turn.pending[0].kcal)).toBe(127);
      expect(turn.reply).not.toContain("请输入");
    }
    const same = resolveTurn([], "牛奶巴氏200ml", JSON.stringify({
      intent: "record", reply: "请输入牛奶巴氏的克数", pending: [{ name: "牛奶巴氏", grams: 100, 每100g: per100 }],
    }), "2026-11-12");
    expect(same.pending).toHaveLength(1);
    expect(same.pending[0].grams).toBe(200);
    expect(Math.round(same.pending[0].kcal)).toBe(127);
    expect(same.reply).not.toContain("请输入");
    expect(buildChatMessages([], [], "200ml").find((m) => m.role === "system")?.content).toContain("不要再追问");
    expect(buildChatMessages([], [], "200ml").find((m) => m.role === "system")?.content).toContain("4.184");
  });
  it("does not copy one food's per-100g block onto the other items", () => {
    const turn = resolveTurn([], "米饭200克和鸡蛋", JSON.stringify({
      intent: "record",
      reply: "米饭每100g能量116kcal，蛋白2.6g，碳水25.9g，脂肪0.3g",
      pending: [
        { name: "米饭", grams: 200, kcal: 232, protein: 5.2, carbs: 51.8, fat: 0.6 },
        { name: "鸡蛋", grams: 100, kcal: 0, protein: 0, carbs: 0, fat: 0 },
      ],
    }), "2026-11-12");
    const riceItem = turn.pending.find((p) => p.name.includes("米饭"));
    const eggItem = turn.pending.find((p) => p.name.includes("蛋"));
    expect(riceItem?.grams).toBe(200);
    expect(Math.round(riceItem?.kcal || 0)).toBe(232);
    expect(eggItem?.grams).toBe(50);
    expect(Math.round(eggItem?.kcal || 0)).toBe(72);
    expect(eggItem?.protein).toBeGreaterThan(5);
  });
  it("understands everyday portions, typos, and a pasted label without a model", () => {
    const meal = resolveTurn([], "午餐一碗饭、两个鸡旦、一掌肉", "not json", "2026-11-12");
    expect(meal.error).toBeUndefined();
    expect(meal.pending.map((p) => p.name)).toEqual(["米饭(熟)", "鸡蛋(整个)", "猪里脊(熟)"]);
    expect(meal.pending.map((p) => p.grams)).toEqual([200, 100, 100]);
    expect(Math.round(meal.pending[0].kcal)).toBe(232);
    expect(Math.round(meal.pending[1].kcal)).toBe(144);
    const whey = resolveTurn([], "一勺乳清", "not json", "2026-11-12");
    expect(whey.pending[0]).toMatchObject({ grams: 30, kcal: 118, protein: 23.7, carbs: 1.7, fat: 1.7 });
    const label = resolveTurn([], "九牛巴氏鲜奶\n营养成分表 每100g\n能量 266kJ\n蛋白质 3.0g\n脂肪 3.8g\n碳水化合物 4.4g\n200克", "not json", "2026-11-12");
    expect(label.pending.some((p) => Math.round(p.kcal) === 127 && p.grams === 200)).toBe(true);
    const scoop = pendingFromLabel("营养成分表\n每100克含量\n能量 1649千焦\n蛋白质 79.0克\n脂肪 5.6克\n碳水化合物 5.8克\n钠 470毫克\n每份30克", "");
    expect(scoop.missing).toBe(false);
    expect(scoop.grams).toBe(30);
    expect(scoop.protein).toBeCloseTo(23.7, 5);
    expect(scoop.kcal).toBeCloseTo(118.2, 0);
    expect(scoop.reply).not.toContain("请输入");
    const unread = pendingFromLabel("营养成分表模糊，能量和蛋白质都看不清", "");
    expect(unread.missing).toBe(true);
    expect(entriesFromPending([pendingFromHit(unread)], "午餐")).toEqual([]);
  });

  it("keeps food and lifts from the model, and does not log a training question", () => {
    const sys = buildChatMessages([], [], "卧推120kg").find((m) => m.role === "system")?.content || "";
    expect(sys).toContain("lifts");
    expect(sys).toContain("训练");
    const raw = JSON.stringify({
      intent: "record",
      reply: "记下了",
      pending: [{ name: "鸡胸肉", grams: 200, kcal: 330, protein: 62, carbs: 0, fat: 7, meal: "午餐" }],
      lifts: [{ name: "卧推", kg: 100, reps: 8, sets: 4, part: "push" }],
    });
    const turn = resolveTurn([], "午饭吃了鸡胸肉200g，卧推100kg 4组8次", raw, "2026-12-18");
    expect(turn.intent).not.toBe("chat");
    expect(turn.pending.some((item) => item.name.includes("鸡胸") && item.grams === 200)).toBe(true);
    expect(turn.lifts?.[0]).toMatchObject({ name: "卧推", kg: 100, reps: 8, sets: 4, part: "push" });
    const local = resolveTurn([], "午饭吃了鸡胸肉200g米饭150g，下午练推卧推100kg 4组8次", "not json", "2026-12-18");
    expect(local.pending.map((item) => item.name)).toEqual(expect.arrayContaining([expect.stringContaining("鸡胸"), expect.stringContaining("米饭")]));
    expect(local.lifts?.[0]).toMatchObject({ name: "卧推", kg: 100, reps: 8, sets: 4 });
    const ask = resolveTurn([], "卧推怎么突破", JSON.stringify({
      intent: "record",
      reply: "先把组数做满再加重。",
      pending: [{ name: "卧推", grams: 100, kcal: 1, protein: 1, carbs: 1, fat: 1 }],
      lifts: [{ name: "卧推", kg: 100, reps: 8, sets: 4, part: "push" }],
    }), "2026-12-18");
    expect(ask.intent).toBe("chat");
    expect(ask.lifts).toBeUndefined();
    expect(ask.reply).toContain("没有记入训练");
  });
});

describe("callAiRaw", () => {
  it("sends the key only as a bearer header and reports a missing key without calling the network", async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      expect(JSON.stringify(body)).not.toContain("test-key");
      expect(body.thinking).toEqual({ type: "disabled" });
      expect(body.model).toBe("glm-4.7-flash");
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "{\"intent\":\"chat\",\"reply\":\"ok\",\"pending\":null}" } }] }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    await callAiRaw({ key: "test-key", base: "https://example.test/v4/", tm: "glm-4-flash", vm: "glm-4v-flash" }, [{ role: "user", content: "米饭" }]);
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://example.test/v4/chat/completions");
    await expect(callAiRaw({ key: "", base: "https://example.test/v4", tm: "glm-4-flash", vm: "glm-4v-flash" }, [])).rejects.toThrow(/API Key/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

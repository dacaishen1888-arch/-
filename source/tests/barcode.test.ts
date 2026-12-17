import { describe, expect, it } from "vitest";
import { resolveBarcode, toPer100 } from "../src/barcodeLookup";
import type { BarHit } from "../src/commonFoods";

const milk: BarHit = { n: "牛奶", k: 65, p: 3.2, c: 4.8, f: 3.6 };

describe("barcode lookup order", () => {
  it("stops at the phone, then the shared library, then gives up", async () => {
    const calls: string[] = [];
    const local = await resolveBarcode("6959909102831", {
      local: () => milk,
      cloud: async () => { calls.push("cloud"); return null; },
      off: async () => { calls.push("off"); return null; },
    });
    expect(local).toEqual({ food: milk, from: "local" });
    expect(calls).toEqual([]);
    const cloud = await resolveBarcode("12345678", {
      local: () => null,
      cloud: async () => milk,
      off: async () => { calls.push("off"); return { ...milk, n: "不该用" }; },
    });
    expect(cloud.from).toBe("cloud");
    expect(calls).toEqual([]);
  });

  it("abandons Open Food Facts when it takes longer than three seconds", async () => {
    const found = await resolveBarcode("12345670", {
      local: () => null,
      cloud: async () => null,
      off: (_code, signal) => new Promise((resolve) => { signal.addEventListener("abort", () => resolve(null)); }),
      timeoutMs: 30,
    });
    expect(found).toEqual({ food: null, from: "miss" });
  });

  it("stores a serving label as per 100g and keeps the serving size", () => {
    const hit = toPer100({ n: "酸奶", k: 120, p: 8, c: 10, f: 4 }, "serving", 200);
    expect(hit).toMatchObject({ k: 60, p: 4, c: 5, f: 2, servingG: 200 });
  });
});

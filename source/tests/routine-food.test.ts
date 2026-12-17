import { describe, expect, it } from "vitest";
import { isRoutineFood } from "../src/logic";

describe("routine foods stay out of frequent foods", () => {
  const routines = new Set(["乳清蛋白", "米饭(熟)"]);

  it("matches by name even when the log was not marked as a routine", () => {
    expect(isRoutineFood("米饭(熟)", routines)).toBe(true);
    expect(isRoutineFood("米饭(熟)(自定义)", routines)).toBe(true);
    expect(isRoutineFood("乳清蛋白 ×2", routines)).toBe(true);
    expect(isRoutineFood("鸡胸肉(熟)", routines)).toBe(false);
  });

  it("counts again after the food leaves every routine", () => {
    expect(isRoutineFood("米饭(熟)", new Set())).toBe(false);
    expect(isRoutineFood("乳清蛋白", new Set(["锌镁片"]))).toBe(false);
  });
});

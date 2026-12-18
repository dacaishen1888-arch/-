import { describe, expect, it } from "vitest";
import { calcTargets, carbWhy, fatLeftLabel, holdPress, PROFILE_DEFAULT, r0, todayAnalysis, type HoldState, type Profile } from "../src/logic";

const train = calcTargets(PROFILE_DEFAULT, true);
const rest = calcTargets(PROFILE_DEFAULT, false);

describe("carb reassurance copy", () => {
  it("fills the calorie line from the current training or rest targets", () => {
    const day = carbWhy(train, true).join("\n");
    const sum = r0(train.pRef * 4 + train.cRef * 4 + train.f * 9);
    expect(day).toContain(`训练日 蛋白${train.pRef}g×4 + 碳水${train.cRef}g×4 + 脂肪${train.f}g×9 = ${sum} kcal`);
    expect(day).toContain(`${train.cMin}–${train.cMax}g`);
    expect(day).toContain(`${train.pMin}–${train.pMax}g`);
    expect(day).toContain(`到 ${train.pMin}g 就算吃够`);
    expect(day).toContain(`低于消耗约 ${r0(train.tdee - train.kcal)} kcal`);
    expect(day).toContain("不会变成腹部脂肪");
    const off = carbWhy(rest, false).join("\n");
    expect(off).toContain(`休息日 蛋白${rest.pRef}g×4 + 碳水${rest.cRef}g×4 + 脂肪${rest.f}g×9`);
    expect(off).toContain(`${rest.cMin}–${rest.cMax}g`);
    expect(off).not.toContain(`碳水${train.cRef}g`);
  });

  it("follows an overridden target instead of the default 2115 formula", () => {
    const pr: Profile = { ...PROFILE_DEFAULT, pLo: "150", pHi: "170", tc: "180", tf: "40" };
    const tg = calcTargets(pr, true);
    expect(tg.pMin).toBe(150);
    expect(tg.pMax).toBe(170);
    expect(tg.pRef).toBe(calcTargets(PROFILE_DEFAULT, true).pRef);
    expect(tg.cRef).toBe(180);
    expect(tg.cMin).toBe(calcTargets(PROFILE_DEFAULT, true).cMin);
    expect(tg.f).toBe(40);
    const text = carbWhy(tg, true).join("\n");
    expect(text).toContain(`蛋白${tg.pRef}g×4 + 碳水180g×4 + 脂肪40g×9`);
    expect(text).toContain("150–170g");
    expect(text).not.toContain("蛋白165g");
  });
});

describe("next-meal hint when carbs and fat compete", () => {
  it("points to low-fat carbs when carbs are still short and fat is at least 80%", () => {
    const tot = { k: 1400, p: 90, c: train.c - 60, f: train.f * 0.85 };
    const a = todayAnalysis(tot, train, true, 12);
    expect(a.advice).toBe(`下一餐：多主食、少油，${fatLeftLabel(tot.f, train.f).text}`);
    expect(a.advice.length).toBeLessThan(28);
  });

  it("lets carbs continue from low-fat foods after fat is already over", () => {
    const met = { k: 1200, p: train.p, c: train.c, f: train.f + 6 };
    const a = todayAnalysis(met, train, true, 12);
    expect(a.advice).toContain("少油");
    expect(a.advice).toContain("碳水还可以吃");
    const still = { k: 1400, p: 80, c: train.c - 40, f: train.f + 4 };
    expect(todayAnalysis(still, train, true, 12).advice).toContain("碳水还可以吃");
    const over = { k: train.kcal + 40, p: 40, c: 40, f: train.f + 8 };
    expect(todayAnalysis(over, train, true, 12).advice).toContain("清淡");
    expect(todayAnalysis(over, train, true, 12).advice).not.toContain("还可以吃");
  });

  it("spends a tight calorie budget on protein, then carbs, and names the fat left", () => {
    const tot = { k: train.kcal - 80, p: train.p - 30, c: train.c - 40, f: 12 };
    const left = train.kcal - tot.k;
    const need = 30 * 4 + 40 * 4;
    expect(left).toBeLessThan(need);
    const a = todayAnalysis(tot, train, true, 12);
    expect(a.advice).toContain("先补蛋白");
    expect(a.advice).toContain("再补碳水");
    expect(a.advice).toContain("不加脂肪");
    expect(a.advice).toContain(`脂肪还剩 ${fatLeftLabel(12, train.f).left}g`);
  });
});

describe("compact today chips and the hold-to-read tip", () => {
  const idle: HoldState = { phase: "idle", open: false };
  it("shortens each macro to a chip such as 还差75g and 还可吃715", () => {
    const a = todayAnalysis({ k: 1400, p: 90, c: train.c - 75, f: 20 }, train, true, 12);
    expect(train.pMin).toBe(calcTargets(PROFILE_DEFAULT, true).pMin);
    expect(train.pMax).toBeGreaterThan(train.pMin);
    expect(train.f).toBeGreaterThanOrEqual(35);
    expect(a.lines.map((l) => l.chip)).toEqual([`还可吃${train.kcal - 1400}`, `还差${train.pMin - 90}g`, "还差75g", `还可吃${train.f - 20}g`]);
    expect(a.lines.find((l) => l.name === "蛋白")).toMatchObject({ tone: "must", text: `蛋白还差 ${train.pMin - 90}g 到下限` });
    expect(a.lines.find((l) => l.name === "碳水")).toMatchObject({ tone: "must", text: `碳水还差 75g 到最低` });
    const carbIn = todayAnalysis({ k: 1400, p: train.pMin, c: train.cMin + 10, f: 20 }, train, true, 12).lines.find((l) => l.name === "碳水");
    expect(carbIn).toMatchObject({ tone: "done", chip: "已吃够" });
    const carbHigh = todayAnalysis({ k: 1400, p: train.pMin, c: train.cMax + 10, f: 20 }, train, true, 12).lines.find((l) => l.name === "碳水");
    expect(carbHigh).toMatchObject({ tone: "near", chip: "略超10g" });
    const restLow = todayAnalysis({ k: 1000, p: rest.pMin, c: rest.cMin - 10, f: 20 }, rest, false, 12).lines.find((l) => l.name === "碳水");
    expect(restLow).toMatchObject({ tone: "must", text: "碳水还差 10g 到最低" });
    const inside = todayAnalysis({ k: 1400, p: train.pMin + 8, c: train.c, f: 20 }, train, true, 12).lines.find((l) => l.name === "蛋白");
    expect(inside).toMatchObject({ tone: "done", chip: "已吃够" });
    const high = todayAnalysis({ k: 1400, p: train.pMax + 5, c: train.c, f: 20 }, train, true, 12).lines.find((l) => l.name === "蛋白");
    expect(high).toMatchObject({ tone: "near", chip: "略超5g" });
  });
  it("opens on a 400ms hold and closes when the finger lifts", () => {
    const held = holdPress(holdPress(idle, "down"), "hold");
    expect(held).toEqual({ phase: "holding", open: true });
    expect(holdPress(held, "up")).toEqual({ phase: "idle", open: false });
    expect(holdPress(held, "cancel")).toEqual({ phase: "idle", open: false });
  });
  it("toggles on a short tap and closes on a tap elsewhere", () => {
    const opened = holdPress(holdPress(idle, "down"), "up");
    expect(opened).toEqual({ phase: "idle", open: true });
    expect(holdPress(opened, "outside")).toEqual(idle);
    expect(holdPress(holdPress(idle, "down"), "cancel").open).toBe(false);
    expect(holdPress(opened, "toggle").open).toBe(false);
  });
});

describe("fat budget label", () => {
  it("stays plain at 10g, turns orange under 10g, and red when over", () => {
    expect(fatLeftLabel(45, 55)).toEqual({ text: "脂肪还剩 10g", tone: "ok", left: 10 });
    expect(fatLeftLabel(46, 55).tone).toBe("low");
    expect(fatLeftLabel(46, 55).text).toBe("脂肪还剩 9g");
    expect(fatLeftLabel(60, 55)).toMatchObject({ text: "脂肪已超 5g", tone: "over" });
  });
});

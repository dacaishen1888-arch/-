import { describe, expect, it } from "vitest";
import { foodRemainder, formatTrainReply, parseTrainUtterance } from "../src/train";

describe("training utterances", () => {
  it("parses strength sets into the existing lift fields", () => {
    const bench = parseTrainUtterance("卧推120kg 4组×4次");
    expect(bench).toEqual({ kind: "log", lifts: [{ name: "卧推", kg: 120, reps: 4, sets: 4, part: "push" }] });
    const named = parseTrainUtterance("杠铃卧推 120公斤 4组4次");
    expect(named?.kind).toBe("log");
    if (named?.kind === "log") expect(named.lifts[0]).toMatchObject({ name: "杠铃卧推", kg: 120, reps: 4, sets: 4, part: "push" });
    const pull = parseTrainUtterance("引体向上100个");
    expect(pull).toEqual({ kind: "log", lifts: [{ name: "引体向上", kg: 0, reps: 100, sets: 1, part: "pull" }] });
  });

  it("stores cardio minutes in reps because a lift has no duration field", () => {
    const cardio = parseTrainUtterance("楼梯机阻力10 50分钟");
    expect(cardio).toEqual({ kind: "log", lifts: [{ name: "楼梯机", kg: 10, reps: 50, sets: 1, part: "cardio" }] });
    if (cardio?.kind === "log") expect(formatTrainReply(cardio.lifts)).toBe("楼梯机 阻力10 50分钟");
  });

  it("does not log a training question or a meal", () => {
    expect(parseTrainUtterance("卧推怎么练")).toEqual({ kind: "ask" });
    expect(parseTrainUtterance("卧推怎么突破")).toEqual({ kind: "ask" });
    expect(parseTrainUtterance("米饭200克")).toBeNull();
    expect(parseTrainUtterance("训练后吃了鸡胸肉150克")).toBeNull();
    expect(parseTrainUtterance("今天练了卧推")).toEqual({ kind: "need" });
  });

  it("reads gym speech for strength and cardio, and leaves the meal behind", () => {
    const incline = parseTrainUtterance("上斜哑铃卧推40kg 10次 4组");
    expect(incline).toEqual({ kind: "log", lifts: [{ name: "上斜哑铃卧推", kg: 40, reps: 10, sets: 4, part: "push" }] });
    const dead = parseTrainUtterance("硬拉150kg 3组3次");
    expect(dead).toEqual({ kind: "log", lifts: [{ name: "硬拉", kg: 150, reps: 3, sets: 3, part: "legs" }] });
    const pull = parseTrainUtterance("引体向上一口气30个，一共100个");
    expect(pull).toEqual({ kind: "log", lifts: [{ name: "引体向上", kg: 0, reps: 100, sets: 1, part: "pull" }] });
    const back = parseTrainUtterance("练背：高位下拉80kg 4x12，划船70kg 4x10");
    expect(back?.kind).toBe("log");
    if (back?.kind === "log") {
      expect(back.lifts.map((lift) => [lift.name, lift.kg, lift.reps, lift.sets])).toEqual([
        ["高位下拉", 80, 12, 4],
        ["划船", 70, 10, 4],
      ]);
    }
    const run = parseTrainUtterance("跑步5公里30分钟");
    expect(run).toEqual({ kind: "log", lifts: [{ name: "跑步5公里", kg: 0, reps: 30, sets: 1, part: "cardio" }] });
    const hill = parseTrainUtterance("爬坡40分钟");
    expect(hill).toEqual({ kind: "log", lifts: [{ name: "爬坡", kg: 0, reps: 40, sets: 1, part: "cardio" }] });
    expect(foodRemainder("午饭吃了鸡胸肉200g米饭150g，下午练推卧推100kg 4组8次")).toBe("午饭吃了鸡胸肉200g米饭150g");
    expect(foodRemainder("今天练胸：卧推120kg 4组×4次")).toBe("");
  });
});
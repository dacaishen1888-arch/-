import { describe, expect, it } from "vitest";
import { formatTrainReply, parseTrainUtterance } from "../src/train";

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
    expect(parseTrainUtterance("米饭200克")).toBeNull();
    expect(parseTrainUtterance("训练后吃了鸡胸肉150克")).toBeNull();
    expect(parseTrainUtterance("今天练了卧推")).toEqual({ kind: "need" });
  });
});
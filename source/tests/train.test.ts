import { describe, expect, it } from "vitest";
import { calcTargets, cycleCaption, leanMass, parseWeekPlan, r0, targetsFor, DEFAULT_CARB_RULES } from "../src/logic";
import { copySession, epley, epleySeries, lastSession, type Lift } from "../src/train";
import { SEP, validSyncKey } from "../src/sync";
import { PROFILE_DEFAULT } from "../src/logic";

describe("training plan and lifts", () => {
  it("lets the weekday part choose the carb tier without a second plan", () => {
    const train = calcTargets(PROFILE_DEFAULT, "train");
    const monday = "2026-12-14";
    const legs = targetsFor(PROFILE_DEFAULT, monday, null, { 1: { part: "legs" } });
    const push = targetsFor(PROFILE_DEFAULT, monday, null, { 1: { part: "push" } });
    expect(legs.kind).toBe("train");
    expect(legs.cRef).toBe(train.cRef);
    expect(push.kind).toBe("train");
    expect(push.cRef).toBe(r0(train.cRef * 0.85));
    expect(cycleCaption(push.kind, "push", "midhigh")).toBe("推 · 中高碳");
    expect(targetsFor(PROFILE_DEFAULT, monday, { [monday]: "rest" }, { 1: { part: "legs" } }).kind).toBe("rest");
    expect(targetsFor(PROFILE_DEFAULT, monday, null, { 1: { part: "legs", kind: "cardio" } }).kind).toBe("cardio");
    const custom = { ...DEFAULT_CARB_RULES, push: "high" as const };
    expect(targetsFor(PROFILE_DEFAULT, monday, null, { 1: { part: "push" } }, custom).cRef).toBe(train.cRef);
    expect(parseWeekPlan({ 6: { part: "cardio" } })[6]?.part).toBe("cardio");
    expect(targetsFor(PROFILE_DEFAULT, monday, null, {}).cRef).toBe(train.cRef);
  });

  it("copies the last same-part session and plots estimated 1RM", () => {
    const bench: Lift = { id: 1, name: "杠铃卧推", kg: 60, reps: 8, sets: 4, part: "push" };
    const log = { "2026-12-10": [bench], "2026-12-12": [{ ...bench, id: 2, kg: 62.5 }] };
    expect(epley(60, 8)).toBe(76);
    expect(lastSession(log, "2026-12-14", "push")?.date).toBe("2026-12-12");
    expect(lastSession(log, "2026-12-14", "legs")).toBeNull();
    expect(copySession([bench], 100).map((lift) => lift.id)).toEqual([100]);
    expect(epleySeries(log, "杠铃卧推").map((point) => point.value)).toEqual([76, 79.2]);
    expect(leanMass({ w: 80, waist: 90, bf: 20 })).toBe(64);
    expect(leanMass({ w: 80, waist: 90, bf: 20, lbm: 66.2 })).toBe(66.2);
    expect(validSyncKey(`fl_lifts${SEP}2026-12-14${SEP}100`)).toBe(true);
    expect(validSyncKey("fl_carb_rules")).toBe(true);
  });
});

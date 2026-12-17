import type { TrainPart } from "./logic";

export type Lift = { id: number; name: string; kg: number; reps: number; sets: number; part: TrainPart };

export const EXERCISES: { name: string; part: TrainPart }[] = [
  { name: "杠铃卧推", part: "push" },
  { name: "哑铃卧推", part: "push" },
  { name: "上斜哑铃卧推", part: "push" },
  { name: "杠铃肩推", part: "push" },
  { name: "哑铃侧平举", part: "push" },
  { name: "双杠臂屈伸", part: "push" },
  { name: "绳索夹胸", part: "push" },
  { name: "引体向上", part: "pull" },
  { name: "杠铃划船", part: "pull" },
  { name: "哑铃划船", part: "pull" },
  { name: "高位下拉", part: "pull" },
  { name: "坐姿划船", part: "pull" },
  { name: "杠铃弯举", part: "pull" },
  { name: "面拉", part: "pull" },
  { name: "杠铃深蹲", part: "legs" },
  { name: "罗马尼亚硬拉", part: "legs" },
  { name: "传统硬拉", part: "legs" },
  { name: "腿举", part: "legs" },
  { name: "保加利亚分腿蹲", part: "legs" },
  { name: "腿屈伸", part: "legs" },
  { name: "腿弯举", part: "legs" },
  { name: "站姿提踵", part: "legs" },
  { name: "跑步", part: "cardio" },
  { name: "椭圆机", part: "cardio" },
  { name: "单车", part: "cardio" },
];

const PARTS = new Set<TrainPart>(["push", "pull", "legs", "cardio", "rest", "custom"]);

export function epley(kg: number, reps: number): number {
  if (!(kg > 0) || !(reps > 0)) return 0;
  const used = Math.min(12, Math.max(1, reps));
  return Math.round(kg * (1 + used / 30) * 10) / 10;
}

export function parseLifts(raw: unknown): Record<string, Lift[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, Lift[]> = {};
  for (const [date, rows] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(rows)) continue;
    const lifts: Lift[] = [];
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const item = row as Partial<Lift>;
      const id = typeof item.id === "number" && item.id > 0 ? item.id : 0;
      const name = typeof item.name === "string" ? item.name.trim().slice(0, 24) : "";
      if (!id || !name || !item.part || !PARTS.has(item.part)) continue;
      lifts.push({
        id,
        name,
        kg: typeof item.kg === "number" && item.kg >= 0 ? item.kg : 0,
        reps: typeof item.reps === "number" && item.reps > 0 ? Math.round(item.reps) : 1,
        sets: typeof item.sets === "number" && item.sets > 0 ? Math.round(item.sets) : 1,
        part: item.part,
      });
    }
    if (lifts.length) out[date] = lifts;
  }
  return out;
}

export function epleySeries(log: Record<string, readonly Lift[] | undefined>, name: string): { date: string; value: number }[] {
  const needle = name.trim();
  return Object.keys(log).sort().flatMap((date) => {
    const best = (log[date] || []).filter((lift) => lift.name === needle).reduce((max, lift) => Math.max(max, epley(lift.kg, lift.reps)), 0);
    return best > 0 ? [{ date, value: best }] : [];
  });
}

export function lastSession(log: Record<string, readonly Lift[] | undefined>, before: string, part: TrainPart): { date: string; lifts: Lift[] } | null {
  const dates = Object.keys(log).filter((date) => date < before).sort().reverse();
  for (const date of dates) {
    const lifts = (log[date] || []).filter((lift) => lift.part === part);
    if (lifts.length) return { date, lifts: lifts.map((lift) => ({ ...lift })) };
  }
  return null;
}

export function copySession(lifts: readonly Lift[], now = Date.now()): Lift[] {
  return lifts.map((lift, index) => ({ ...lift, id: now + index }));
}

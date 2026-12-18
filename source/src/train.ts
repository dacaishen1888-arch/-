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

export type TrainDraft = { name: string; kg: number; reps: number; sets: number; part: TrainPart };

const EXERCISE_RE = /(杠铃卧推|哑铃卧推|上斜哑铃卧推|上斜卧推|杠铃深蹲|深蹲|罗马尼亚硬拉|传统硬拉|硬拉|杠铃划船|哑铃划船|坐姿划船|划船机|杠铃肩推|哑铃侧平举|侧平举|双杠臂屈伸|臂屈伸|绳索夹胸|夹胸|引体向上|高位下拉|杠铃弯举|弯举|面拉|腿举|保加利亚分腿蹲|分腿蹲|腿屈伸|腿弯举|站姿提踵|提踵|卧推|划船|肩推|飞鸟|推举|楼梯机|跑步机|爬坡|跑步|椭圆机|椭圆|单车)/g;

function partOf(name: string): TrainPart {
  if (/楼梯|跑步|椭圆|单车|爬坡/.test(name)) return "cardio";
  const hit = EXERCISES.find((item) => item.name === name || name.includes(item.name) || item.name.includes(name));
  if (hit) return hit.part;
  if (/卧推|肩推|侧平举|臂屈伸|夹胸|飞鸟|推举/.test(name)) return "push";
  if (/引体|划船|下拉|弯举|面拉/.test(name)) return "pull";
  if (/深蹲|硬拉|腿举|腿屈|腿弯|提踵|分腿蹲/.test(name)) return "legs";
  return "custom";
}

function num(raw: string): number {
  const n = parseFloat(raw);
  return n > 0 ? n : 0;
}

function draftFromSlice(name: string, slice: string): TrainDraft | null {
  const cardio = /楼梯|跑步|椭圆|单车|爬坡/.test(name);
  const weight = slice.match(/(\d+(?:\.\d+)?)\s*(?:kg|公斤|千克)/i);
  const resist = slice.match(/阻力\s*(\d+(?:\.\d+)?)/);
  const total = slice.match(/(?:一共|总共|合计)\s*(\d+)\s*(?:个|次)/);
  const grouped = slice.match(/(\d+)\s*组\s*[×xX*]\s*(\d+)\s*(?:次|个)?/);
  const grouped2 = slice.match(/(\d+)\s*组\s*(\d+)\s*(?:次|个)/);
  const repsThenSets = slice.match(/(\d+)\s*(?:次|个)\s*(\d+)\s*组/);
  const cross = slice.match(/(\d+)\s*[×xX*]\s*(\d+)\s*(?:次|个)?/);
  const minutes = slice.match(/(\d+)\s*分钟/);
  const km = slice.match(/(\d+(?:\.\d+)?)\s*(?:公里|km)/i);
  const repsOnly = slice.match(/(\d+)\s*(?:个|次)/);
  if (cardio) {
    const mins = minutes ? num(minutes[1]) : 0;
    if (!mins && !km) return null;
    const label = km ? `${name}${km[1]}公里` : name;
    return { name: label.slice(0, 24), kg: resist ? num(resist[1]) : 0, reps: Math.round(mins || 1), sets: 1, part: "cardio" };
  }
  let sets = 1;
  let reps = 0;
  if (total) { sets = 1; reps = Math.round(num(total[1])); }
  else if (grouped) { sets = Math.round(num(grouped[1])); reps = Math.round(num(grouped[2])); }
  else if (grouped2) { sets = Math.round(num(grouped2[1])); reps = Math.round(num(grouped2[2])); }
  else if (repsThenSets) { reps = Math.round(num(repsThenSets[1])); sets = Math.round(num(repsThenSets[2])); }
  else if (cross && !weight) { sets = Math.round(num(cross[1])); reps = Math.round(num(cross[2])); }
  else if (cross && weight && cross.index !== weight.index) { sets = Math.round(num(cross[1])); reps = Math.round(num(cross[2])); }
  else if (repsOnly) reps = Math.round(num(repsOnly[1]));
  const kg = weight ? num(weight[1]) : 0;
  if (!(reps > 0) && !(kg > 0)) return null;
  if (!(reps > 0)) reps = 1;
  return { name: name.slice(0, 24), kg, reps, sets: Math.max(1, sets), part: partOf(name) };
}

/** 从「午饭…，下午卧推…」里摘掉训练分句，剩下的交给食物解析。 */
export function foodRemainder(text: string): string {
  const raw = text.trim();
  if (!raw || parseTrainUtterance(raw)?.kind !== "log") return raw;
  const kept: string[] = [];
  for (const clause of raw.split(/[，,。；;\n]/)) {
    const trimmed = clause.trim();
    if (!trimmed || /^(?:一共|总共|合计|共)\s*\d+/.test(trimmed)) continue;
    const local = parseTrainUtterance(trimmed);
    if (local?.kind === "log" || local?.kind === "need") {
      const hit = new RegExp(EXERCISE_RE.source).exec(trimmed);
      const prefix = hit && (hit.index ?? 0) > 0
        ? trimmed.slice(0, hit.index).replace(/(?:今天|下午|早上|晚上|中午|刚刚|去)?(?:练了|训练了|训练|练)[推背腿胸肩一二三四五六七八九十\s:：]*$/g, "").trim()
        : "";
      if (prefix && parseTrainUtterance(prefix)?.kind !== "log") kept.push(prefix);
      continue;
    }
    kept.push(trimmed);
  }
  return kept.join("，").trim();
}

/** 训练描述解析成现有 Lift 字段。问句返回 ask，像训练但缺数字返回 need，食物句子返回 null。 */
export function parseTrainUtterance(text: string): { kind: "log"; lifts: TrainDraft[] } | { kind: "ask" } | { kind: "need" } | null {
  const raw = text.trim();
  if (!raw) return null;
  const hasExercise = new RegExp(EXERCISE_RE.source).test(raw);
  const foodish = /吃了|米饭|鸡胸|鸡蛋|牛奶|早餐|午餐|晚餐|加餐|kcal|千卡|热量|蛋白质/.test(raw);
  if (!hasExercise && foodish) return null;
  if (!hasExercise && !/训练|练了|组|分钟/.test(raw)) return null;
  const asking = /[吗？?]|怎么|如何|为什么|怎么样|能不能|好不好|区别|建议|教学/.test(raw);
  if (asking && !/组|分钟|个/.test(raw)) return hasExercise || /训练|练了/.test(raw) ? { kind: "ask" } : null;
  const flags = raw.matchAll(new RegExp(EXERCISE_RE.source, "g"));
  const hits = [...flags];
  const lifts: TrainDraft[] = [];
  hits.forEach((hit, index) => {
    const start = hit.index ?? 0;
    const end = index + 1 < hits.length ? (hits[index + 1].index ?? raw.length) : raw.length;
    const slice = raw.slice(start, end);
    const draft = draftFromSlice(hit[1], slice);
    if (draft) lifts.push(draft);
  });
  if (lifts.length) return { kind: "log", lifts };
  if (asking) return { kind: "ask" };
  if (hasExercise || /训练|练了/.test(raw)) return { kind: "need" };
  return null;
}

export function formatTrainReply(lifts: readonly TrainDraft[]): string {
  return lifts.map((lift) => {
    if (lift.part === "cardio") {
      const load = lift.kg > 0 ? `阻力${lift.kg} ` : "";
      return `${lift.name} ${load}${lift.reps}分钟`.replace(/\s+/g, " ").trim();
    }
    if (lift.kg > 0) return `${lift.name} ${lift.kg}kg × ${lift.reps}次 × ${lift.sets}组`;
    return `${lift.name} ${lift.reps}次 × ${lift.sets}组`;
  }).join("，");
}

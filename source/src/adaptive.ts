import { KCAL_PER_KG, addDays, dayDiff, mondayOf, parseWeekPlan, r0, targetsFor, type CarbRules, type DayKind, type Profile, type WeekPlan, type WeekSlot } from "./logic";

export type GoalMode = "cut" | "bulk" | "hold";
export type GoalPace = { mode: GoalMode; pct: number };
export type Confidence = "none" | "low" | "medium" | "high";

export type TdeeRead = {
  spanDays: number;
  completeDays: number;
  partialDays: number;
  excludedDays: number;
  weighIns: number;
  avgIn: number;
  tdee: number;
  startW: number;
  endW: number;
  deltaKg: number;
  perWeek: number;
  confidence: Confidence;
  reason: string;
};

export type ProposalDay = {
  weekday: number;
  kind: DayKind;
  kcal: number;
  pMin: number;
  pMax: number;
  cMin: number;
  cMax: number;
  cRef: number;
  f: number;
};

export type WeekProposal = {
  ok: boolean;
  monday: string;
  sentence: string;
  days: ProposalDay[];
  avgKcal: number;
  carbDelta: number;
  fatDelta: number;
};

export type AdaptUndo = { at: string; plan: WeekPlan };

const CONF_LABEL: Record<Confidence, string> = { none: "不足", low: "低", medium: "中", high: "高" };

export function parseGoalPace(raw: unknown): GoalPace {
  const obj = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const mode: GoalMode = obj.mode === "bulk" || obj.mode === "hold" || obj.mode === "cut" ? obj.mode : "hold";
  const fallback = mode === "bulk" ? 0.25 : 0.5;
  const pct = typeof obj.pct === "number" && isFinite(obj.pct) ? Math.round(Math.min(1.2, Math.max(0.1, obj.pct)) * 100) / 100 : fallback;
  return { mode, pct: mode === "hold" ? 0 : pct };
}

export function parseAdaptUndo(raw: unknown): AdaptUndo | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.at !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(obj.at)) return null;
  return { at: obj.at, plan: parseWeekPlan(obj.plan) };
}

/** 指数平滑。后一个点按 0.25 靠向新体重，用来看趋势而不是某一天的波动。 */
export function expSmooth(points: readonly { date: string; value: number }[], alpha = 0.25): { date: string; value: number }[] {
  const sorted = points.filter((p) => p.value > 0).slice().sort((a, b) => a.date.localeCompare(b.date));
  const uniq: { date: string; value: number }[] = [];
  for (const point of sorted) {
    const last = uniq[uniq.length - 1];
    if (last && last.date === point.date) last.value = point.value;
    else uniq.push({ date: point.date, value: point.value });
  }
  let value = uniq[0]?.value ?? 0;
  return uniq.map((point, index) => {
    if (index === 0) value = point.value;
    else value = value + alpha * (point.value - value);
    return { date: point.date, value: Math.round(value * 100) / 100 };
  });
}

/** 记录太少或热量明显没记全的日子排除；记了一部分的降权。 */
export function intakeWeight(kcal: number, entries: number, targetKcal: number): number {
  if (!(entries >= 2) || !(kcal >= 700)) return 0;
  const ratio = targetKcal > 0 ? kcal / targetKcal : 1;
  if (ratio < 0.4) return 0;
  if (ratio < 0.65) return 0.5;
  return 1;
}

export function inferTdee(
  weights: readonly { date: string; w: number }[],
  log: Record<string, readonly { k: number }[] | undefined>,
  profile: Profile,
  kinds?: Record<string, string | undefined> | null,
  plan?: WeekPlan | null,
  rules?: CarbRules | null,
): TdeeRead {
  const empty: TdeeRead = { spanDays: 0, completeDays: 0, partialDays: 0, excludedDays: 0, weighIns: 0, avgIn: 0, tdee: 0, startW: 0, endW: 0, deltaKg: 0, perWeek: 0, confidence: "none", reason: "体重记录还不够，至少要跨过 14 天。" };
  const smooth = expSmooth(weights.map((row) => ({ date: row.date, value: row.w })));
  if (smooth.length < 2) return empty;
  const start = smooth[0];
  const end = smooth[smooth.length - 1];
  const spanDays = dayDiff(start.date, end.date);
  if (spanDays < 14) return { ...empty, spanDays, weighIns: smooth.length, startW: start.value, endW: end.value, reason: `平滑体重只跨了 ${spanDays} 天，不满 14 天，先不改目标。` };
  let sum = 0;
  let weightSum = 0;
  let completeDays = 0;
  let partialDays = 0;
  let excludedDays = 0;
  for (let i = 0; i <= spanDays; i++) {
    const date = addDays(start.date, i);
    const entries = log[date] || [];
    const kcal = entries.reduce((acc, entry) => acc + (Number(entry.k) || 0), 0);
    const target = targetsFor(profile, date, kinds, plan, rules).kcal;
    const weight = intakeWeight(kcal, entries.length, target);
    if (weight === 1) completeDays += 1;
    else if (weight > 0) partialDays += 1;
    else excludedDays += 1;
    sum += kcal * weight;
    weightSum += weight;
  }
  const weighIns = weights.filter((row) => row.w > 0 && row.date >= start.date && row.date <= end.date).length;
  const covered = completeDays + partialDays * 0.5;
  if (weightSum <= 0 || covered < 7) {
    return { ...empty, spanDays, completeDays, partialDays, excludedDays, weighIns, startW: start.value, endW: end.value, reason: `这 ${spanDays} 天里记全的只有 ${completeDays} 天，不够用来反推消耗。` };
  }
  const avgIn = r0(sum / weightSum);
  const deltaKg = Math.round((end.value - start.value) * 100) / 100;
  const perWeek = Math.round(deltaKg / spanDays * 7 * 100) / 100;
  const tdee = r0(avgIn - (deltaKg / spanDays) * KCAL_PER_KG);
  let confidence: Confidence = "low";
  if (spanDays >= 21 && completeDays >= 14 && weighIns >= 4) confidence = "high";
  else if (spanDays >= 14 && completeDays >= 10 && weighIns >= 3) confidence = "medium";
  if (tdee < 1200 || tdee > 5000) {
    return { spanDays, completeDays, partialDays, excludedDays, weighIns, avgIn, tdee, startW: start.value, endW: end.value, deltaKg, perWeek, confidence: "none", reason: "反推出来的消耗明显不合理，先不改目标。再记满两周试试。" };
  }
  const pace = perWeek < 0 ? `下降 ${Math.abs(perWeek)}kg` : perWeek > 0 ? `上升 ${perWeek}kg` : "基本持平";
  const reason = `近 ${spanDays} 天平滑体重每周${pace}，完整记录 ${completeDays} 天${partialDays ? `、${partialDays} 天降权` : ""}，排除 ${excludedDays} 天。`;
  return { spanDays, completeDays, partialDays, excludedDays, weighIns, avgIn, tdee, startW: start.value, endW: end.value, deltaKg, perWeek, confidence, reason };
}

export function dailyKcalDelta(weightKg: number, pace: GoalPace): number {
  if (pace.mode === "hold" || !(weightKg > 0)) return 0;
  const pct = Math.min(1.2, Math.max(0.1, pace.pct));
  const weeklyKg = weightKg * (pct / 100);
  const sign = pace.mode === "cut" ? -1 : 1;
  return sign * weeklyKg / 7 * KCAL_PER_KG;
}

function carbFloor(kind: DayKind): [number, number] {
  if (kind === "train") return [140, 380];
  if (kind === "cardio") return [80, 240];
  return [50, 180];
}

function fatFloor(kind: DayKind): [number, number] {
  if (kind === "train") return [35, 90];
  if (kind === "cardio") return [35, 85];
  return [35, 90];
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

export function proposeWeek(profile: Profile, plan: WeekPlan | null | undefined, read: TdeeRead, pace: GoalPace, today: string, rules?: CarbRules | null): WeekProposal {
  const monday = mondayOf(today);
  const weightKg = read.endW > 0 ? read.endW : (parseFloat(profile.w) || 80);
  const current = [1, 2, 3, 4, 5, 6, 0].map((wd) => {
    const iso = addDays("2026-01-05", wd === 0 ? 6 : wd - 1);
    return { wd, tg: targetsFor(profile, iso, null, plan, rules) };
  });
  const currentAvg = current.reduce((sum, day) => sum + day.tg.kcal, 0) / 7;
  const desired = read.tdee + dailyKcalDelta(weightKg, pace);
  const cap = read.confidence === "high" ? 300 : read.confidence === "medium" ? 200 : 100;
  const avgKcal = r0(clamp(desired, currentAvg - cap, currentAvg + cap));
  if (read.confidence === "none" || !(currentAvg > 0)) {
    return { ok: false, monday, sentence: read.reason, days: [], avgKcal: 0, carbDelta: 0, fatDelta: 0 };
  }
  const ratio = avgKcal / currentAvg;
  let carbDelta = 0;
  let fatDelta = 0;
  const days: ProposalDay[] = current.map(({ wd, tg }) => {
    const desiredK = tg.kcal * ratio;
    const [cLo, cHi] = carbFloor(tg.kind);
    const [fLo, fHi] = fatFloor(tg.kind);
    let cRef = tg.cRef + (desiredK - tg.kcal) / 4;
    let fat = tg.f;
    if (cRef < cLo) { fat -= (cLo - cRef) * 4 / 9; cRef = cLo; }
    else if (cRef > cHi) { fat += (cRef - cHi) * 4 / 9; cRef = cHi; }
    fat = clamp(fat, fLo, fHi);
    cRef = clamp(cRef, cLo, cHi);
    const width = Math.max(0, tg.cMax - tg.cMin);
    let cMin = r0(cRef - width / 2);
    let cMax = r0(cRef + width / 2);
    if (cMax < cMin) cMax = cMin;
    const f = r0(fat);
    const ref = r0(cRef);
    carbDelta += ref - tg.cRef;
    fatDelta += f - tg.f;
    const kcal = r0(tg.pRef * 4 + ref * 4 + f * 9);
    return { weekday: wd, kind: tg.kind, kcal, pMin: tg.pMin, pMax: tg.pMax, cMin, cMax, cRef: ref, f };
  });
  carbDelta = r0(carbDelta / 7);
  fatDelta = r0(fatDelta / 7);
  const goal = pace.mode === "hold" ? "维持体重" : pace.mode === "cut" ? `每周减重 ${pace.pct}%` : `每周增重 ${pace.pct}%`;
  const carbText = carbDelta === 0 ? "碳水基本不动" : carbDelta < 0 ? `主要少约 ${-carbDelta}g 碳水` : `主要多约 ${carbDelta}g 碳水`;
  const fatText = fatDelta === 0 ? "" : fatDelta < 0 ? `，脂肪再少 ${-fatDelta}g` : `，脂肪再多 ${fatDelta}g`;
  const sentence = `${read.reason}反推消耗约 ${read.tdee} kcal（置信度${CONF_LABEL[read.confidence]}）。按${goal}，蛋白不动，${carbText}${fatText}。`;
  return { ok: true, monday, sentence, days, avgKcal, carbDelta, fatDelta };
}

export function applyProposal(plan: WeekPlan | null | undefined, days: readonly ProposalDay[]): WeekPlan {
  const next: WeekPlan = { ...(plan || {}) };
  for (const day of days) {
    const prev: WeekSlot = { ...(next[day.weekday] || {}) };
    next[day.weekday] = { ...prev, kcal: day.kcal, cMin: day.cMin, cMax: day.cMax, f: day.f };
  }
  return next;
}

export function confidenceLabel(level: Confidence): string {
  return CONF_LABEL[level];
}

/** 本周已经应用过自动调整就锁定，避免重复点「应用」一层层叠加调整量。撤销后可重新应用。 */
export function appliedThisWeek(undo: AdaptUndo | null | undefined, today: string): boolean {
  return !!undo && mondayOf(undo.at) === mondayOf(today);
}

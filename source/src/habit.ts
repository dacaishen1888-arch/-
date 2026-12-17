import { addDays, analyzeDates, mondayOf, r0, savedDayTarget, sumEntries, targetsFor, weekDates, type Body, type CarbRules, type Entry, type Profile, type SavedDayTarget, type WeekPlan } from "./logic";
import type { Lift } from "./train";

export const HIT_RULE = "达标：当天有饮食记录，蛋白达到下限，热量不超过目标的 5%。今天还没记完时，不打断之前的连续天数。";

export function dayHit(input: { entries: number; kcal: number; protein: number; targetK: number; proteinMin: number }): boolean {
  return input.entries > 0 && input.protein + 1e-6 >= input.proteinMin && input.kcal <= input.targetK * 1.05 + 1e-6;
}

function dayState(log: Record<string, readonly Entry[] | undefined>, date: string, profile: Profile, saved?: Record<string, Partial<SavedDayTarget> | undefined>, kinds?: Record<string, string | undefined> | null, plan?: WeekPlan | null, rules?: CarbRules | null): boolean {
  const entries = log[date] || [];
  const sum = sumEntries(entries);
  const target = targetsFor(profile, date, kinds, plan, rules);
  const keep = savedDayTarget(saved?.[date]);
  return dayHit({ entries: entries.length, kcal: sum.k, protein: sum.p, targetK: keep ? keep.kcal : target.kcal, proteinMin: keep ? keep.p : target.pMin });
}

export function adherenceStreak(log: Record<string, readonly Entry[] | undefined>, today: string, profile: Profile, saved?: Record<string, Partial<SavedDayTarget> | undefined>, kinds?: Record<string, string | undefined> | null, plan?: WeekPlan | null, rules?: CarbRules | null): number {
  let date = today;
  if (!dayState(log, date, profile, saved, kinds, plan, rules)) date = addDays(date, -1);
  let count = 0;
  while (dayState(log, date, profile, saved, kinds, plan, rules)) {
    count += 1;
    if (count > 4000) break;
    date = addDays(date, -1);
  }
  return count;
}

export type WeekCard = {
  monday: string;
  hitDays: number;
  loggedDays: number;
  avgProtein: number;
  weightDelta: number | null;
  waistDelta: number | null;
  sessions: number;
};

export function weekSummary(log: Record<string, readonly Entry[] | undefined>, lifts: Record<string, readonly Lift[] | undefined>, body: readonly Body[], profile: Profile, focus: string, today: string, saved?: Record<string, Partial<SavedDayTarget> | undefined>, kinds?: Record<string, string | undefined> | null, plan?: WeekPlan | null, rules?: CarbRules | null): WeekCard {
  const monday = mondayOf(focus);
  const dates = weekDates(monday).filter((date) => date <= today);
  const stats = analyzeDates(log, dates, profile, saved, kinds, plan, rules);
  const logged = stats.days.filter((day) => day.entries > 0);
  const hitDays = stats.days.filter((day) => dayHit({ entries: day.entries, kcal: day.k, protein: day.p, targetK: day.targetK, proteinMin: day.targetPMin })).length;
  const avgProtein = logged.length ? r0(logged.reduce((sum, day) => sum + day.p, 0) / logged.length) : 0;
  const inWeek = (row: Body) => row.date >= monday && row.date <= dates[dates.length - 1];
  const weights = body.filter((row) => row.w > 0 && inWeek(row)).sort((a, b) => a.date.localeCompare(b.date));
  const waists = body.filter((row) => row.waist > 0 && inWeek(row)).sort((a, b) => a.date.localeCompare(b.date));
  const delta = (rows: { date: string; value: number }[]) => rows.length >= 2 ? Math.round((rows[rows.length - 1].value - rows[0].value) * 10) / 10 : null;
  return {
    monday,
    hitDays,
    loggedDays: logged.length,
    avgProtein,
    weightDelta: delta(weights.map((row) => ({ date: row.date, value: row.w }))),
    waistDelta: delta(waists.map((row) => ({ date: row.date, value: row.waist }))),
    sessions: dates.filter((date) => (lifts[date] || []).length > 0).length,
  };
}

import { estimateKnown, foodsMatch, looksLikeLabel, parseUtterance, pendingFromLabel, sameDish, type LocalHit } from "./commonFoods";
import { parseMealLog, talkCommand, type MealFood, type MealLog, type MealTotals } from "./parseMeal";
import { formatShanghai, r0, type Food } from "./logic";
import { foodRemainder, parseTrainUtterance, type TrainDraft } from "./train";

export type AiCfg = { key: string; base: string; tm: string; vm: string };
export const AI_DEF: AiCfg = { key: "", base: "https://open.bigmodel.cn/api/paas/v4", tm: "glm-4.7-flash", vm: "glm-4.6v-flash" };
const RETIRED_MODEL: Record<string, string> = { "glm-4-flash": "glm-4.7-flash", "glm-4v-flash": "glm-4.6v-flash" };

export function normalizeAi(cfg: AiCfg): AiCfg {
  const tm = RETIRED_MODEL[cfg.tm] || cfg.tm || AI_DEF.tm;
  const vm = RETIRED_MODEL[cfg.vm] || cfg.vm || AI_DEF.vm;
  let base = (cfg.base || AI_DEF.base).trim().replace(/\/+$/, "");
  base = base.replace(/\/chat\/completions$/i, "");
  if (!/^https?:\/\//i.test(base)) base = AI_DEF.base;
  return { ...cfg, base, tm, vm };
}
export const MEAL_SET = new Set(["早餐", "训练后", "午餐", "晚餐", "加餐"]);

export type PendingFood = {
  id: string;
  name: string;
  grams: number;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  meal?: string;
  source: "ai" | "barcode" | "table";
  baseGrams: number;
  baseKcal: number;
  baseProtein: number;
  baseCarbs: number;
  baseFat: number;
  missing?: boolean;
  candidates?: string[];
};

export type ReplyFormat = "summary" | "each";

export type TurnResult = {
  intent: "record" | "revise" | "chat";
  pending: PendingFood[];
  reply: string;
  error?: string;
  date: string | null;
  format?: ReplyFormat;
  /** Remember this format for later turns on this phone. */
  lock?: boolean;
  /** 同一句里识别出的训练。问句不会带这个字段。 */
  lifts?: TrainDraft[];
};

export type TurnPref = { format?: ReplyFormat };

export const TALK_KEY = "ct_ai_talk_v65";
export type StoredMsg = { id: string; role: "user" | "assistant"; text: string };

export function loadTalk(): { messages: StoredMsg[]; format: ReplyFormat | "" } {
  try {
    const raw = JSON.parse(localStorage.getItem(TALK_KEY) || "null") as { messages?: unknown; format?: unknown } | null;
    const messages = Array.isArray(raw?.messages) ? raw.messages.filter((m): m is StoredMsg => !!m && typeof m === "object" && ((m as StoredMsg).role === "user" || (m as StoredMsg).role === "assistant") && typeof (m as StoredMsg).text === "string" && typeof (m as StoredMsg).id === "string").slice(-40) : [];
    const format = raw?.format === "summary" || raw?.format === "each" ? raw.format : "";
    return { messages, format };
  } catch { return { messages: [], format: "" }; }
}

export function saveTalk(messages: StoredMsg[], format: ReplyFormat | ""): boolean {
  try {
    const kept = messages.slice(-40).map((m) => ({ id: m.id, role: m.role, text: m.text.slice(0, 2000) }));
    localStorage.setItem(TALK_KEY, JSON.stringify({ messages: kept, format }));
    return true;
  } catch { return false; }
}

const AI_SYS = `你是饮食和训练记录助手，在手机上用简短中文和用户聊天。
用户可能要记下几种食物，也可能在说练了什么，也可能只是问营养或训练问题，或修改还没确认的待添加清单。
你看不到用户的历史饮食记录、体重、隐私日志，禁止编造“你今天已经吃了多少”。
所有热量和营养都是估算，不是检测结果。
只输出严格 JSON，不要 markdown，不要解释在 JSON 外面：
{"intent":"record"|"revise"|"chat","reply":"给用户的简短中文","pending":[{"name":"食物","grams":数字,"kcal":数字,"protein":数字,"carbs":数字,"fat":数字,"meal":"早餐|训练后|午餐|晚餐|加餐|"}]|null,"lifts":[{"name":"动作","kg":数字,"reps":数字,"sets":数字,"part":"push|pull|legs|cardio|custom"}]|null}
规则：
- record：用户在描述要记下的食物，可以一次多种。pending 是完整列表，每种食物单独一条。同名才合并克数，禁止把多种食物收成一条「包装食品」。
- revise：用户在改待添加（改克数、换食物、删掉、再加）。pending 仍是完整列表，仍然每种一条。
- chat：纯问题、建议、比较、闲聊。pending 必须为 null。不要把问题里提到的食物写进 pending。
- 每种食物只出现一次。grams 是该食物合计克数。kcal、protein、carbs、fat 是这一份的总量，不是每100克。若只知道每100克，按克数换算成这一份的总量再写入。没有「每100g / 每份 / 营养成分表」时，不要输出包装食品，也不要把这份总量再乘一次克数。
- 能量若是 kJ 或千焦，先除以 4.184 换成 kcal。kcal、千卡、大卡是同一单位。不要把 kJ 原数当作 kcal，也不要把营养写成 0。
- 用户已经给出克数就不要再追问。200、200g、200克、200ml、200毫升都算已经给出；牛奶等液体的 ml 按 1:1 当成克。输入框或上一句里已有克数时，直接使用，禁止回复「请输入克数」。
- “两个鸡蛋”写成一条「鸡蛋」约100克，不要写成两条。一个鸡蛋约50克，一碗熟米饭约200克，一拳饭约150克，一掌肉约100克，一杯奶约250克，一勺油约10克，一勺乳清蛋白是30克粉。
- 用户没说某一餐时 meal 用空字符串。不要决定日期。
- 一行里多种食物即使没有顿号也要拆开。克数可以写在名字前面：100g糖黄糕是糖黄糕 100 克；30个豆腐的 30 是克数，不是 30 个。
- 用户给出整餐热量、蛋白质、脂肪、碳水时，reply 保留这些合计，不要改成另一套估算。用户说分开计算时，按每种食物列出克数、蛋白质、脂肪、碳水、热量。
- reply 提醒这些是估算，而且还没写入饮食记录，需要用户点确认添加。
- 食物和训练都要自动识别。力量如「卧推120kg 4组×4次」「上斜哑铃卧推40kg 10次 4组」「硬拉150kg 3组3次」「引体向上一共100个」「高位下拉80kg 4x12，划船70kg 4x10」。有氧如「楼梯机阻力10 50分钟」「爬坡40分钟」「跑步5公里30分钟」。
- 训练写进 lifts，不要写进 pending。kg 是重量或阻力，力量的 reps 是每次次数、sets 是组数；有氧 reps 是分钟、sets 为 1、kg 是阻力。part 用 push、pull、legs、cardio 或 custom。没有训练时 lifts 为 null。
- 同一句话里既有食物又有训练时，pending 只放食物，lifts 只放训练，两种都要有。
- 问饮食或训练问题（怎么、为什么、热量高吗、怎么突破）时 intent 为 chat，pending 和 lifts 都为 null，不要记成记录。`;

export const LABEL_SYS = `你在读中国食品包装上的营养成分表。只输出 JSON，不要 markdown：
{"readable":true,"name":"产品名","basis":"100g","servingGrams":null,"energy":266,"energyUnit":"kJ","protein":3,"fat":3.8,"carbs":4.4,"barcode":"","note":""}
规则：
- energy 保留标签原数字。单位是千焦或 kJ 时 energyUnit 写 kJ，不要自己换成 kcal。
- 读不到的数字用 null，禁止用 0 冒充没读到的营养。
- 每100克或每100毫升时 basis 为 100g。印了每份、食用份量或一勺多少克时，把克数写入 servingGrams。
- 包装上的条码原样写入 barcode。
- 只抄包装上印出来的字。读不到营养时 readable 为 false，能量和三大营养素为 null。`;

export function loadAi(): AiCfg {
  try {
    const saved = JSON.parse(localStorage.getItem("fl_ai") || "{}") as Partial<AiCfg>;
    const cfg = normalizeAi({ ...AI_DEF, ...saved });
    if ((saved.tm && saved.tm !== cfg.tm) || (saved.vm && saved.vm !== cfg.vm)) {
      localStorage.setItem("fl_ai", JSON.stringify({ ...saved, tm: cfg.tm, vm: cfg.vm, base: cfg.base, key: saved.key || "" }));
    }
    return cfg;
  } catch { return { ...AI_DEF }; }
}

let seq = 1;
export function newPendingId(): string { return `p${Date.now().toString(36)}${seq++}`; }

export function normName(s: string): string { return s.trim().toLowerCase().replace(/\s+/g, ""); }

export function classifyUserText(text: string): "question" | "food" | "unclear" {
  const t = text.trim();
  if (!t) return "unclear";
  if (/清空|都不要了|不用记了|取消这些/.test(t)) return "food";
  const explicit = /记一下|记录|再加|加上|还要|再来|改成|改为|换成|去掉|删掉|不要了/.test(t);
  const question = /[?？]|吗|多少|为什么|怎么样|如何|建议|热量高|够不够|超了吗|什么是|区别|可以吃/.test(t);
  if (question && !explicit) return "question";
  if (explicit || /吃了|吃的|早餐|午餐|晚餐|加餐|训练后|克|ｇ|\dg\b|碗|个|份/.test(t)) return "food";
  if (question) return "question";
  return "unclear";
}

export function looksLikeApiKey(text: string): boolean {
  const t = text.trim();
  if (t.length < 24 || t.length > 200 || /\s/.test(t)) return false;
  return /^[A-Za-z0-9._\-]+$/.test(t) && /[A-Za-z]/.test(t) && /\d/.test(t);
}

export function dateHint(text: string, today: string): string | null {
  if (/前天/.test(text)) return shiftHint(today, -2);
  if (/昨天/.test(text)) return shiftHint(today, -1);
  if (/今天/.test(text)) return today;
  return null;
}

function shiftHint(today: string, n: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  if (!m) return today;
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n));
  const z = (x: number) => String(x).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${z(dt.getUTCMonth() + 1)}-${z(dt.getUTCDate())}`;
}

export function withBase(p: Omit<PendingFood, "baseGrams" | "baseKcal" | "baseProtein" | "baseCarbs" | "baseFat"> & Partial<Pick<PendingFood, "baseGrams" | "baseKcal" | "baseProtein" | "baseCarbs" | "baseFat">>): PendingFood {
  return {
    ...p,
    baseGrams: p.baseGrams ?? (p.grams || 100),
    baseKcal: p.baseKcal ?? p.kcal,
    baseProtein: p.baseProtein ?? p.protein,
    baseCarbs: p.baseCarbs ?? p.carbs,
    baseFat: p.baseFat ?? p.fat,
  };
}

export function scalePending(p: PendingFood, grams: number): PendingFood {
  const base = p.baseGrams > 0 ? p.baseGrams : 100;
  const m = grams / base;
  return { ...p, grams, kcal: p.baseKcal * m, protein: p.baseProtein * m, carbs: p.baseCarbs * m, fat: p.baseFat * m };
}

type Amount = { value: number; unit: string };

function parseAmount(raw: unknown): Amount | null {
  if (typeof raw === "number" && isFinite(raw) && raw >= 0) return { value: raw, unit: "" };
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>;
    const n = o.value ?? o.val ?? o.值 ?? o.amount ?? o.数量;
    const u = o.unit ?? o.单位 ?? "";
    if (n != null) {
      const inner = parseAmount(n);
      if (!inner) return null;
      return { value: inner.value, unit: String(u || inner.unit).trim() };
    }
    return null;
  }
  const s = String(raw ?? "").trim().replace(/,/g, "");
  if (!s) return null;
  const m = s.match(/\d+(?:\.\d+)?/);
  if (!m) return null;
  const value = parseFloat(m[0]);
  if (!isFinite(value) || value < 0) return null;
  return { value, unit: s.slice((m.index ?? 0) + m[0].length).trim() };
}

function normKey(k: string): string {
  return k.trim().toLowerCase().replace(/\s+/g, "").replace(/[()（）_]/g, "");
}

function isKj(unit: string, key: string): boolean {
  const u = normKey(unit);
  const k = normKey(key);
  if (/kcal|千卡|大卡|卡路里/.test(u)) return false;
  return /kj|千焦/.test(u) || /kj|千焦/.test(k);
}

type MacroKind = "kcal" | "p" | "c" | "f";

function classifyKey(key: string): { kind: MacroKind | null; per100: boolean } {
  const s = normKey(key);
  const per100 = /每100|per100/.test(s);
  if (/蛋白|protein/.test(s)) return { kind: "p", per100 };
  if (/碳水|carbohydrate|^carbs?$/.test(s)) return { kind: "c", per100 };
  if (/脂肪|^fat$/.test(s)) return { kind: "f", per100 };
  if (/能量|热量|energy|kcal|calorie|卡路里|千卡|大卡|千焦|^kj$/.test(s)) return { kind: "kcal", per100 };
  return { kind: null, per100 };
}

type MacroBag = { kcal: number; protein: number; carbs: number; fat: number; per100: boolean; direct: boolean; found: boolean };

function emptyBag(): MacroBag {
  return { kcal: 0, protein: 0, carbs: 0, fat: 0, per100: false, direct: false, found: false };
}

function takeMacro(bag: MacroBag, kind: MacroKind, amount: Amount, key: string, per100: boolean) {
  const v = amount.value;
  if (!(v > 0)) return;
  let wrote = false;
  if (kind === "kcal") {
    const kj = isKj(amount.unit, key);
    if (kj) { if (!(bag.kcal > 0)) { bag.kcal = v / 4.184; wrote = true; } }
    else if (!(bag.kcal > 0) || /kcal|千卡|大卡|卡路里/.test(normKey(amount.unit + key))) { bag.kcal = v; wrote = true; }
  } else if (kind === "p" && !(bag.protein > 0)) { bag.protein = v; wrote = true; }
  else if (kind === "c" && !(bag.carbs > 0)) { bag.carbs = v; wrote = true; }
  else if (kind === "f" && !(bag.fat > 0)) { bag.fat = v; wrote = true; }
  if (!wrote) return;
  if (per100) { if (!bag.direct) bag.per100 = true; }
  else { bag.direct = true; bag.per100 = false; }
  bag.found = true;
}

function walkNutrition(node: unknown, bag: MacroBag, per100 = false, key = "") {
  if (node == null) return;
  const own = key ? classifyKey(key) : { kind: null as MacroKind | null, per100: false };
  const here = per100 || own.per100;
  if (own.kind) {
    const amount = parseAmount(node);
    if (amount) { takeMacro(bag, own.kind, amount, key, here); return; }
  }
  if (typeof node !== "object") return;
  if (Array.isArray(node)) { node.forEach((n) => walkNutrition(n, bag, here)); return; }
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (/^(name|食物|名称|meal|餐|餐次|grams|克数|克|id|intent|reply|op)$/i.test(k)) continue;
    walkNutrition(v, bag, here || classifyKey(k).per100, k);
  }
}

function nutritionFromText(raw: string): MacroBag | null {
  if (!raw) return null;
  const per100 = /每\s*100\s*[gG克]|per\s*100\s*g/i.test(raw);
  const grab = (re: RegExp) => {
    const m = raw.match(re);
    return m ? parseAmount(`${m[1]}${m[2] || ""}`) : null;
  };
  const energy = grab(/(?:能量|热量)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(kJ|kj|千焦|kcal|千卡|大卡|卡)?/i);
  const protein = grab(/(?:蛋白质|蛋白)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(g|克)?/i);
  const fat = grab(/脂肪\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(g|克)?/i);
  const carbs = grab(/(?:碳水化合物|碳水)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(g|克)?/i);
  if (!energy && !protein && !fat && !carbs) return null;
  const bag = emptyBag();
  if (energy) takeMacro(bag, "kcal", energy, "能量", per100);
  if (protein) takeMacro(bag, "p", protein, "蛋白", per100);
  if (carbs) takeMacro(bag, "c", carbs, "碳水", per100);
  if (fat) takeMacro(bag, "f", fat, "脂肪", per100);
  bag.per100 = per100;
  return bag;
}

function closeEnough(a: number, b: number): boolean {
  if (!(a > 0) || !(b > 0)) return false;
  return Math.abs(a - b) <= 0.2 || Math.abs(a - b) / b <= 0.02;
}

function finishMacros(bag: MacroBag, grams: number): { kcal: number; protein: number; carbs: number; fat: number; grams: number; per100: boolean } {
  let kcal = bag.kcal;
  if (!(kcal > 0) && (bag.protein > 0 || bag.carbs > 0 || bag.fat > 0)) kcal = bag.protein * 4 + bag.carbs * 4 + bag.fat * 9;
  return { kcal, protein: bag.protein, carbs: bag.carbs, fat: bag.fat, grams, per100: bag.per100 };
}

function readGrams(x: Record<string, unknown>): number {
  for (const k of ["grams", "g", "克", "克数", "重量", "份量", "ml", "毫升"]) {
    if (x[k] == null || x[k] === "") continue;
    const a = parseAmount(x[k]);
    if (a && a.value > 0) return a.value;
  }
  return 0;
}

function asItem(x: Record<string, unknown>, source: PendingFood["source"], raw = ""): PendingFood | null {
  const name = String(x.name ?? x.食物 ?? x.名称 ?? "").trim().slice(0, 40);
  if (!name) return null;
  const mealRaw = String(x.meal ?? x.餐 ?? x.餐次 ?? "");
  const grams = readGrams(x) || 100;
  const bag = emptyBag();
  walkNutrition(x, bag);
  const fromText = nutritionFromText(raw);
  if (!bag.found && fromText?.found) {
    bag.kcal = fromText.kcal; bag.protein = fromText.protein; bag.carbs = fromText.carbs; bag.fat = fromText.fat; bag.per100 = fromText.per100; bag.direct = !fromText.per100; bag.found = true;
  } else if (bag.found && !bag.direct && fromText?.per100 && (closeEnough(bag.protein, fromText.protein) || closeEnough(bag.kcal, fromText.kcal) || closeEnough(bag.fat, fromText.fat))) {
    bag.per100 = true;
  }
  const done = finishMacros(bag, grams);
  const missing = !(done.kcal > 0) && !(done.protein > 0) && !(done.carbs > 0) && !(done.fat > 0);
  const meal = MEAL_SET.has(mealRaw) ? mealRaw : undefined;
  if (done.per100 && !bag.direct && grams > 0) {
    return scalePending(withBase({ id: newPendingId(), name, grams: 100, kcal: done.kcal, protein: done.protein, carbs: done.carbs, fat: done.fat, meal, source, missing, baseGrams: 100, baseKcal: done.kcal, baseProtein: done.protein, baseCarbs: done.carbs, baseFat: done.fat }), grams);
  }
  return withBase({ id: newPendingId(), name, grams, kcal: done.kcal, protein: done.protein, carbs: done.carbs, fat: done.fat, meal, source, missing });
}

export function portionsFromText(text: string): { name?: string; grams: number }[] {
  const t = text.trim();
  if (!t) return [];
  const bare = t.match(/^(\d+(?:\.\d+)?)\s*(g|克|ml|毫升)?$/i);
  if (bare) return [{ grams: parseFloat(bare[1]) }];
  const found: { name?: string; grams: number; at: number }[] = [];
  const clean = (s: string) => s.replace(/.*(?:改成|改为|换成|吃了|吃的|来了|再加|加上)/, "").replace(/^[和与、,，\s]+/, "").replace(/^[两俩二三四五六七八九十半几]+个/, "").replace(/[的了]+$/g, "").trim();
  const push = (name: string | undefined, grams: string, at: number) => {
    const g = parseFloat(grams);
    if (!(g > 0) || g > 5000) return;
    if (found.some((f) => Math.abs(f.at - at) < 4 && Math.abs(f.grams - g) < 0.01)) return;
    const n = name ? clean(name) : "";
    found.push({ name: n || undefined, grams: g, at });
  };
  for (const m of t.matchAll(/([\u4e00-\u9fffA-Za-z]{1,20})\s*(\d+(?:\.\d+)?)\s*(g|克|ml|毫升)/gi)) push(m[1], m[2], m.index ?? 0);
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*(g|克|ml|毫升)\s*([\u4e00-\u9fffA-Za-z]{1,20})/gi)) { if (!/^[和与、,，]/.test(m[3])) push(m[3], m[1], m.index ?? 0); }
  for (const m of t.matchAll(/([\u4e00-\u9fff]{2,20})\s*(\d+(?:\.\d+)?)(?!\d)/g)) push(m[1], m[2], m.index ?? 0);
  return found.map(({ name, grams }) => ({ name, grams }));
}

function scopeFor(name: string, raw: string, names: string[]): string {
  if (names.filter(Boolean).length <= 1) return raw;
  const idx = name ? raw.indexOf(name) : -1;
  if (idx < 0) return "";
  let end = Math.min(raw.length, idx + 180);
  for (const other of names) {
    if (!other || other === name) continue;
    const j = raw.indexOf(other, idx + name.length);
    if (j > idx && j < end) end = j;
  }
  return raw.slice(idx, end);
}

function hydrateMissing(p: PendingFood, raw: string, names: string[], library?: readonly Food[]): PendingFood {
  const from = nutritionFromText(scopeFor(p.name, raw, names));
  let next = p;
  if (from?.found) {
    const done = finishMacros(from, p.grams || 100);
    if (done.kcal > 0 || done.protein > 0 || done.carbs > 0 || done.fat > 0) {
      const baseG = done.per100 ? 100 : (p.grams || 100);
      const item = withBase({ ...p, grams: baseG, kcal: done.kcal, protein: done.protein, carbs: done.carbs, fat: done.fat, missing: false, baseGrams: baseG, baseKcal: done.kcal, baseProtein: done.protein, baseCarbs: done.carbs, baseFat: done.fat });
      next = done.per100 && p.grams > 0 && Math.abs(p.grams - baseG) > 0.01 ? scalePending(item, p.grams) : item;
    }
  }
  if (!next.missing) return next;
  const known = estimateKnown(next.name, next.grams, library);
  if (!known || known.missing) return next;
  return withBase({ ...next, grams: known.grams, kcal: known.kcal, protein: known.protein, carbs: known.carbs, fat: known.fat, missing: false });
}

function asksForGrams(reply: string): boolean {
  return /请输入.{0,40}克|多少克|几克|克数是多少|克数呢/.test(reply);
}

function applyPortions(pending: PendingFood[], userText: string, reply: string): { pending: PendingFood[]; applied: boolean } {
  const parts = portionsFromText(userText);
  if (!parts.length) return { pending, applied: false };
  const next = [...pending];
  let applied = false;
  const asked = reply.match(/请输入\s*(.+?)\s*的?\s*克/);
  for (const part of parts) {
    let idx = -1;
    if (part.name) idx = next.findIndex((p) => normName(p.name) === normName(part.name || "") || foodsMatch(p.name, part.name || ""));
    if (idx < 0 && !part.name) {
      if (asked?.[1]) idx = next.findIndex((p) => asked[1].includes(p.name) || p.name.includes(asked[1].replace(/的克.*/, "")));
      if (idx < 0 && next.length === 1) idx = 0;
    }
    if (idx < 0 && part.name) {
      next.push(withBase({ id: newPendingId(), name: part.name, grams: part.grams, kcal: 0, protein: 0, carbs: 0, fat: 0, source: "ai", missing: true }));
      applied = true;
      continue;
    }
    if (idx < 0) continue;
    const cur = next[idx];
    applied = true;
    if (Math.abs(cur.grams - part.grams) < 0.01) continue;
    next[idx] = scalePending(withBase(cur), part.grams);
  }
  return { pending: next, applied };
}

function jsonCandidates(s: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const open = s[i];
    if (open !== "{" && open !== "[") continue;
    const close = open === "{" ? "}" : "]";
    let depth = 0;
    for (let j = i; j < s.length; j++) {
      if (s[j] === open) depth++;
      else if (s[j] === close) {
        depth--;
        if (depth === 0) { out.push(s.slice(i, j + 1)); break; }
      }
    }
  }
  return out;
}

function parseLoose(raw: string): unknown {
  const s = String(raw || "").replace(/```(?:json)?/gi, "").replace(/[“”]/g, "\"").trim();
  const chunks = jsonCandidates(s);
  if (!chunks.length) throw new Error("AI返回内容无法解析");
  let fallback: unknown = null;
  for (const chunk of chunks) {
    const cleaned = chunk.replace(/,\s*([}\]])/g, "$1");
    let value: unknown;
    try { value = JSON.parse(cleaned); }
    catch {
      try { value = JSON.parse(cleaned.replace(/([{,]\s*)([A-Za-z_\u4e00-\u9fff][\w\u4e00-\u9fff]*)\s*:/g, "$1\"$2\":")); }
      catch { continue; }
    }
    if (value && typeof value === "object" && !Array.isArray(value) && ("intent" in value || "items" in value || "pending" in value || "kind" in value || "reply" in value)) return value;
    fallback = fallback ?? value;
  }
  if (fallback != null) return fallback;
  throw new Error("AI返回内容无法解析");
}

function rowName(x: Record<string, unknown>): string {
  return String(x.name ?? x.食物 ?? x.名称 ?? "").trim();
}

const LIFT_PARTS = new Set<TrainDraft["part"]>(["push", "pull", "legs", "cardio", "rest", "custom"]);

function inferPart(name: string): TrainDraft["part"] {
  if (/楼梯|跑步|椭圆|单车|爬坡/.test(name)) return "cardio";
  if (/卧推|肩推|侧平举|臂屈伸|夹胸|飞鸟|推举/.test(name)) return "push";
  if (/引体|划船|下拉|弯举|面拉/.test(name)) return "pull";
  if (/深蹲|硬拉|腿举|腿屈|腿弯|提踵|分腿蹲/.test(name)) return "legs";
  return "custom";
}

function readLifts(value: unknown): TrainDraft[] {
  if (!Array.isArray(value)) return [];
  const out: TrainDraft[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const name = String(item.name ?? item.动作 ?? "").trim().slice(0, 24);
    if (!name || /^(食物|名称|name)$/i.test(name)) continue;
    const partRaw = String(item.part ?? item.部位 ?? "");
    const kg = Number(item.kg ?? item.weight ?? item.重量 ?? item.阻力 ?? 0);
    const reps = Number(item.reps ?? item.次数 ?? item.分钟 ?? 0);
    const sets = Number(item.sets ?? item.组数 ?? 1);
    if (!(reps > 0) && !(kg > 0)) continue;
    out.push({
      name,
      kg: kg > 0 ? kg : 0,
      reps: reps > 0 ? Math.round(reps) : 1,
      sets: Math.max(1, Math.round(sets > 0 ? sets : 1)),
      part: LIFT_PARTS.has(partRaw as TrainDraft["part"]) ? partRaw as TrainDraft["part"] : inferPart(name),
    });
  }
  return out;
}

function mealSource(userText: string): string {
  if (looksLikeLabel(userText) || parseTrainUtterance(userText)?.kind !== "log") return userText;
  return foodRemainder(userText).replace(/(\d+(?:\.\d+)?\s*(?:g|克|ml|毫升))\s*(?=[\u4e00-\u9fff])/gi, "$1、");
}

function collectLifts(userText: string, raw?: string): TrainDraft[] {
  const train = parseTrainUtterance(userText);
  if (train?.kind === "ask") return [];
  if (classifyUserText(userText) === "question" && train?.kind !== "log") return [];
  if (raw) {
    try {
      const modelLifts = parseModelPayload(raw).lifts;
      if (modelLifts.length) return modelLifts;
    } catch { /* 模型没给结构时用本地识别 */ }
  }
  return train?.kind === "log" ? train.lifts : [];
}

function finishTurn(turn: TurnResult, userText: string, raw?: string): TurnResult {
  if (turn.intent === "chat") return turn;
  const lifts = collectLifts(userText, raw);
  return lifts.length ? { ...turn, lifts } : turn;
}

export function parseModelPayload(raw: string): { intent: TurnResult["intent"] | ""; reply: string; pending: PendingFood[] | null; items: PendingFood[]; ops: { op: string; name: string }[]; explicitPending: boolean; lifts: TrainDraft[] } {
  const o0 = parseLoose(raw);
  const o = Array.isArray(o0) ? { items: o0 } : o0;
  const rec = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
  const intentRaw = String(rec.intent || "");
  const intent = intentRaw === "record" || intentRaw === "revise" || intentRaw === "chat" ? intentRaw : "";
  const reply = String(rec.reply ?? rec.answer ?? "").trim().slice(0, 500);
  const explicitPending = Object.prototype.hasOwnProperty.call(rec, "pending");
  const readList = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => (x && typeof x === "object" ? x as Record<string, unknown> : null)).filter((x): x is Record<string, unknown> => !!x);
  const pendingRows = explicitPending && rec.pending != null ? readList(rec.pending) : [];
  const itemRows = readList(rec.items);
  const ops = [...pendingRows, ...itemRows].filter((x) => x.op).map((x) => ({ op: String(x.op), name: String(x.name || "") }));
  const rows = pendingRows.length ? pendingRows : itemRows;
  const names = rows.map(rowName).filter(Boolean);
  const readItem = (x: Record<string, unknown>) => asItem(x, "ai", scopeFor(rowName(x), raw, names));
  const pending = explicitPending ? (rec.pending == null ? null : pendingRows.map(readItem).filter((x): x is PendingFood => !!x)) : null;
  const items = (pending ? pendingRows : itemRows).map(readItem).filter((x): x is PendingFood => !!x);
  const lifts = readLifts(rec.lifts ?? rec.training ?? rec.train);
  return { intent, reply, pending, items, ops, explicitPending, lifts };
}

function dedupeIncoming(items: PendingFood[]): PendingFood[] {
  const out: PendingFood[] = [];
  for (const it of items) {
    const i = out.findIndex((p) => normName(p.name) === normName(it.name));
    if (i < 0) { out.push({ ...it }); continue; }
    const echo = Math.abs(out[i].grams - it.grams) < 0.01 && sameMacros(out[i], it);
    if (echo) out[i] = { ...it, id: out[i].id };
    else out[i] = withBase({ ...out[i], grams: out[i].grams + it.grams, kcal: out[i].kcal + it.kcal, protein: out[i].protein + it.protein, carbs: out[i].carbs + it.carbs, fat: out[i].fat + it.fat, meal: it.meal || out[i].meal });
  }
  return out;
}

function sameMacros(a: PendingFood, b: PendingFood): boolean {
  return Math.abs(a.kcal - b.kcal) < 0.05 && Math.abs(a.protein - b.protein) < 0.05 && Math.abs(a.carbs - b.carbs) < 0.05 && Math.abs(a.fat - b.fat) < 0.05;
}

function reconcile(prev: PendingFood[], item: PendingFood): PendingFood {
  const old = prev.find((p) => normName(p.name) === normName(item.name));
  if (!old || !(old.grams > 0) || !(item.grams > 0) || item.grams === old.grams || !sameMacros(old, item)) return { ...item, id: old?.id || item.id };
  const scaled = scalePending({ ...old, baseGrams: old.grams, baseKcal: old.kcal, baseProtein: old.protein, baseCarbs: old.carbs, baseFat: old.fat }, item.grams);
  return { ...scaled, id: old.id, meal: item.meal || old.meal, source: item.source };
}

function upsert(prev: PendingFood[], incoming: PendingFood[]): PendingFood[] {
  const next = [...prev];
  for (const item of dedupeIncoming(incoming)) {
    const i = next.findIndex((p) => normName(p.name) === normName(item.name));
    const fixed = reconcile(prev, item);
    if (i < 0) next.push(fixed);
    else next[i] = fixed;
  }
  return next;
}

function keepUnmentioned(prev: PendingFood[], next: PendingFood[], userText: string): PendingFood[] {
  if (!/再加|加上|还要|再来|改成|改为|换成/.test(userText)) return next;
  const extra = prev.filter((p) => !next.some((n) => foodsMatch(n.name, p.name) || normName(n.name) === normName(p.name)) && !userText.includes(p.name));
  return [...next, ...extra];
}

function pendingFromMeal(f: MealFood): PendingFood {
  const item = pendingFromHit({ name: f.name, grams: f.grams, kcal: f.kcal, protein: f.protein, carbs: f.carbs, fat: f.fat, meal: f.meal, missing: f.missing });
  if (f.candidates?.length) item.candidates = f.candidates;
  return item;
}

function useLocal(local: MealLog): boolean {
  if (local.kind === "clear" || local.kind === "remove") return true;
  if (local.kind === "revise" && local.target && local.grams) return true;
  if (!local.foods.length) return false;
  return local.foods.some((f) => f.userMacros || f.matched || f.explicit);
}

function hasManyPortions(local: MealLog): boolean {
  return local.foods.filter((f) => f.explicit || f.userMacros).length >= 2;
}

export function dedupeSentences(text: string): string {
  const trimmed = text.trim();
  const half = Math.floor(trimmed.length / 2);
  const once = trimmed.length > 1 && trimmed.length % 2 === 0 && trimmed.slice(0, half) === trimmed.slice(half) ? trimmed.slice(0, half) : trimmed;
  const parts = once.split(/(?<=[。！？\n])/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const key = part.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(part);
  }
  return out.join("").trim();
}

function modelItems(raw: string | undefined): PendingFood[] {
  if (!raw) return [];
  try {
    const parsed = parseModelPayload(raw);
    return (parsed.pending ?? parsed.items).filter((p) => !p.missing && ((p.kcal > 0) || p.protein > 0 || p.carbs > 0 || p.fat > 0));
  } catch { return []; }
}

function fillEstimates(items: PendingFood[], raw: string | undefined): PendingFood[] {
  const incoming = modelItems(raw);
  if (incoming.length < 1 || !items.some((p) => p.missing)) return items;
  return items.map((item) => {
    if (!item.missing) return item;
    const hit = incoming.find((m) => sameDish(m.name, item.name) || normName(m.name) === normName(item.name));
    if (!hit) return item;
    const sameGrams = Math.abs((hit.grams || 0) - item.grams) < 0.5;
    const scaled = sameGrams ? hit : scalePending(withBase({ ...hit, baseGrams: hit.grams || item.grams, baseKcal: hit.kcal, baseProtein: hit.protein, baseCarbs: hit.carbs, baseFat: hit.fat }), item.grams);
    return withBase({ ...item, kcal: scaled.kcal, protein: scaled.protein, carbs: scaled.carbs, fat: scaled.fat, missing: false, source: "ai", candidates: undefined, baseGrams: item.grams, baseKcal: scaled.kcal, baseProtein: scaled.protein, baseCarbs: scaled.carbs, baseFat: scaled.fat });
  });
}

function turnFromLocal(prev: PendingFood[], local: MealLog, userText: string, hinted: string | null, raw?: string, pref?: TurnPref): TurnResult {
  if (local.kind === "clear") return { intent: "revise", pending: [], reply: "已清空待添加。饮食记录没有改动。", date: hinted };
  if (local.kind === "remove") {
    const next = prev.filter((p) => !local.names.some((n) => foodsMatch(p.name, n) || p.name.includes(n)));
    return { intent: "revise", pending: next, reply: "已从待添加拿掉。饮食记录没有改动。", date: hinted };
  }
  if (local.kind === "revise" && local.target && local.grams) {
    const next = [...prev];
    const i = next.findIndex((p) => foodsMatch(p.name, local.target || ""));
    if (i >= 0) next[i] = scalePending(withBase(next[i]), local.grams);
    else if (local.foods[0]) next.push(pendingFromMeal(local.foods[0]));
    return { intent: "revise", pending: next, reply: localSummary(next, true), date: hinted };
  }
  const items = fillEstimates(local.foods.map(pendingFromMeal), raw);
  const keep = local.kind === "add" || /再加|加上|还要|再来/.test(userText);
  const extra = keep ? prev.filter((p) => !items.some((n) => sameDish(n.name, p.name)) && !userText.includes(p.name)) : [];
  const pending = [...items, ...extra];
  const chosen = chooseStyle(userText, local, pref);
  const missed = items.filter((p) => p.missing);
  const reply = dedupeSentences(chosen.style
    ? formatFoodReply(pending, chosen.style, local.totals)
    : missed.length
      ? `没对上${missed.map((p) => `「${p.name}」`).join("")}，可以点下面接近的名字。点确认添加才会写入。`
      : localSummary(pending, !raw || !modelItems(raw).length));
  return { intent: local.kind === "add" ? "revise" : "record", pending, reply, date: hinted, format: chosen.style || undefined, lock: chosen.lock || undefined };
}

function commandTurn(prev: PendingFood[], userText: string, pref?: TurnPref): TurnResult | null {
  const ask = talkCommand(userText);
  if (!ask) return null;
  if (ask === "each") {
    const reply = prev.length ? formatFoodReply(prev, "each") : "还没有可以分开算的食物。先发食物和克数。";
    return { intent: "chat", pending: prev, reply, date: null, format: "each" };
  }
  const format: ReplyFormat = pref?.format === "each" ? "each" : "summary";
  const reply = format === "each"
    ? `之后都按分开的格式：每种食物一行，写克数、蛋白质、脂肪、碳水和热量。${LOCK_NOTE}`
    : `之后都按这个格式：先列食物和克数，再写总重、热量、蛋白质、脂肪、碳水。${LOCK_NOTE}`;
  return { intent: "chat", pending: prev, reply, date: null, format, lock: true };
}

export function pendingFromHit(hit: LocalHit, meal?: string): PendingFood {
  const chosen = hit.meal && MEAL_SET.has(hit.meal) ? hit.meal : meal;
  const missing = !!hit.missing || (!(hit.kcal > 0) && !(hit.protein > 0) && !(hit.carbs > 0) && !(hit.fat > 0));
  return withBase({ id: newPendingId(), name: hit.name, grams: hit.grams, kcal: hit.kcal, protein: hit.protein, carbs: hit.carbs, fat: hit.fat, meal: chosen, source: "table", missing });
}

function sumPending(a: PendingFood, b: PendingFood): PendingFood {
  return withBase({ ...a, grams: a.grams + b.grams, kcal: a.kcal + b.kcal, protein: a.protein + b.protein, carbs: a.carbs + b.carbs, fat: a.fat + b.fat, meal: a.meal || b.meal, missing: !!(a.missing && b.missing) });
}

function localSummary(items: PendingFood[], offline = false): string {
  const bits = items.map((p) => p.missing ? `${p.name}（营养未识别，请补充）` : `${p.name} ${r0(p.grams)}g 约 ${r0(p.kcal)} kcal`);
  return `${offline ? "未连接模型，已用内置食物表估算" : "整理好了"}：${bits.join("、")}。点确认添加才会写入记录。`;
}

function numText(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

type ReplyFood = { name: string; grams: number; kcal: number; protein: number; fat: number; carbs: number; missing?: boolean };

export function formatFoodReply(items: ReplyFood[], style: ReplyFormat, totals?: MealTotals, opts?: { confirm?: boolean }): string {
  const confirm = opts?.confirm !== false;
  const tail = confirm ? "\n点确认添加才会写入记录。" : "";
  if (style === "each") {
    const lines = items.map((p) => p.missing
      ? `${p.name} ${r0(p.grams)}g：蛋白质 —，脂肪 —，碳水 —，热量 —`
      : `${p.name} ${r0(p.grams)}g：蛋白质 ${numText(p.protein)} g，脂肪 ${numText(p.fat)} g，碳水 ${numText(p.carbs)} g，热量 ${r0(p.kcal)} kcal`);
    return `${lines.join("\n")}${tail}`;
  }
  const head = items.map((p) => `${p.name}${r0(p.grams)}g`).join(" ");
  const grams = items.reduce((s, p) => s + (p.grams || 0), 0);
  const lines = [head, `总重：${r0(grams)} g`];
  const unknown = items.every((p) => p.missing) && !totals;
  if (unknown) lines.push("热量、蛋白质、脂肪、碳水：食物表里没有这些，没有另做估算。");
  else {
    const kcal = totals?.kcal ?? items.reduce((s, p) => s + p.kcal, 0);
    const protein = totals?.protein ?? items.reduce((s, p) => s + p.protein, 0);
    const fat = totals?.fat ?? items.reduce((s, p) => s + p.fat, 0);
    const carbs = totals?.carbs ?? items.reduce((s, p) => s + p.carbs, 0);
    lines.push(`热量：${r0(kcal)} kcal`, `蛋白质：${numText(protein)} g`, `脂肪：${numText(fat)} g`, `碳水：${numText(carbs)} g`);
    if (items.some((p) => p.missing) && !totals) lines.push("没进食物表的几样没有另估，上面只加了对得上的。");
  }
  return `${lines.join("\n")}${tail}`;
}

const LOCK_NOTE = "格式记在本机对话里，不进饮食记录。若浏览器禁止本地存储，离开页面后就不会记住。";

function chooseStyle(userText: string, local: MealLog, pref?: TurnPref): { style: ReplyFormat | ""; lock: boolean } {
  const ask = /分开计算|分开算/.test(userText) ? "each" : talkCommand(userText);
  if (ask === "each") return { style: "each", lock: false };
  if (ask === "lock") return { style: pref?.format === "each" ? "each" : "summary", lock: true };
  if (pref?.format) return { style: pref.format, lock: false };
  if (local.totals) return { style: "summary", lock: false };
  return { style: "", lock: false };
}

export function addLocalHit(prev: PendingFood[], hit: LocalHit, meal?: string): PendingFood[] {
  const item = pendingFromHit(hit, meal);
  const i = prev.findIndex((p) => sameDish(p.name, item.name));
  if (i < 0) return [...prev, item];
  const next = [...prev];
  next[i] = sumPending(prev[i], item);
  return next;
}

export function fallbackTurn(prev: PendingFood[], userText: string, today: string, library?: readonly Food[], pref?: TurnPref): TurnResult | null {
  const commanded = commandTurn(prev, userText, pref);
  if (commanded) return commanded;
  const source = mealSource(userText).trim();
  if (!source) return null;
  const mealFirst = parseMealLog(source, library);
  const hintedFirst = dateHint(userText, today);
  if (!looksLikeLabel(source) && hasManyPortions(mealFirst)) return finishTurn(turnFromLocal(prev, mealFirst, source, hintedFirst, undefined, pref), userText);
  if (looksLikeLabel(source)) {
    const label = pendingFromLabel(userText, userText);
    const item = pendingFromHit({ name: label.name, grams: label.grams, kcal: label.kcal, protein: label.protein, carbs: label.carbs, fat: label.fat, missing: label.missing });
    const i = prev.findIndex((p) => foodsMatch(p.name, item.name));
    const pending = i < 0 ? [...prev, item] : prev.map((p, idx) => (idx === i ? { ...item, id: p.id, meal: p.meal || item.meal } : p));
    return finishTurn({ intent: "record", pending, reply: dedupeSentences(label.reply), date: dateHint(userText, today) }, userText);
  }
  const u = parseUtterance(source, library);
  const hinted = u.kind === "question" ? null : dateHint(userText, today);
  const meal = parseMealLog(source, library);
  if (meal.kind === "grams" && prev.length === 1 && meal.grams) {
    const p = scalePending(prev[0], meal.grams);
    return finishTurn({ intent: "revise", pending: [p], reply: `已按 ${meal.grams}g 估算 ${p.name}。点确认添加才会写入。`, date: hinted }, userText);
  }
  if (useLocal(meal)) return finishTurn(turnFromLocal(prev, meal, source, hinted, undefined, pref), userText);
  if (u.kind === "question" || u.kind === "none") return null;
  if (u.kind === "clear") return finishTurn({ intent: "revise", pending: [], reply: "已清空待添加。饮食记录没有改动。", date: hinted }, userText);
  if (u.kind === "grams") {
    if (prev.length !== 1 || !(u.grams && u.grams > 0)) return null;
    const p = scalePending(prev[0], u.grams);
    return finishTurn({ intent: "revise", pending: [p], reply: `已按 ${u.grams}g 估算 ${p.name}。点确认添加才会写入。`, date: hinted }, userText);
  }
  if (u.kind === "remove") {
    const next = prev.filter((p) => !u.names.some((n) => foodsMatch(p.name, n)) && !u.names.some((n) => p.name.includes(n)));
    return finishTurn({ intent: "revise", pending: next, reply: "已从待添加拿掉。饮食记录没有改动。", date: hinted }, userText);
  }
  const next = [...prev];
  if (u.kind === "revise" && u.grams && u.target) {
    const i = next.findIndex((p) => foodsMatch(p.name, u.target || ""));
    if (i >= 0) next[i] = scalePending(next[i], u.grams);
    else {
      const known = estimateKnown(u.target, u.grams, library);
      if (known) next.push(pendingFromHit(known));
    }
    return finishTurn({ intent: "revise", pending: next, reply: localSummary(next, true), date: hinted }, userText);
  }
  for (const hit of u.foods) {
    const item = pendingFromHit(hit);
    const i = next.findIndex((p) => foodsMatch(p.name, item.name));
    if (i < 0) next.push(item);
    else if (u.kind === "add") next[i] = sumPending(next[i], item);
    else next[i] = { ...item, id: next[i].id, meal: item.meal || next[i].meal };
  }
  if (!u.foods.length) return null;
  return finishTurn({ intent: u.kind === "record" ? "record" : "revise", pending: next, reply: localSummary(next, true), date: hinted }, userText);
}

function supplement(next: PendingFood[], userText: string, library?: readonly Food[]): PendingFood[] {
  const u = parseUtterance(userText, library);
  if (u.kind !== "record" && u.kind !== "add" && u.kind !== "revise") return next;
  const out = [...next];
  for (const hit of u.foods) {
    const i = out.findIndex((p) => foodsMatch(p.name, hit.name));
    if (i < 0) out.push(pendingFromHit(hit));
    else if (out[i].missing && !hit.missing) out[i] = { ...pendingFromHit(hit), id: out[i].id, meal: out[i].meal || hit.meal };
  }
  return out;
}

export function resolveTurn(prev: PendingFood[], userText: string, raw: string, today: string, library?: readonly Food[], pref?: TurnPref): TurnResult {
  const commanded = commandTurn(prev, userText, pref);
  if (commanded) return commanded;
  if (parseTrainUtterance(userText)?.kind === "ask") {
    let reply = "这是训练问题，没有记入训练记录，也没有改饮食。";
    try {
      const peeked = parseModelPayload(raw);
      if (peeked.reply) reply = /没有记入训练/.test(peeked.reply) ? peeked.reply : `${peeked.reply} 没有记入训练记录，也没有改饮食。`;
    } catch { /* 问句仍然不能记成训练 */ }
    return { intent: "chat", pending: prev, reply, date: null };
  }
  const source = mealSource(userText).trim();
  const local = classifyUserText(source || userText);
  const hinted = local === "question" ? null : dateHint(userText, today);
  const gavePortion = portionsFromText(source || userText).length > 0;
  const uttered = parseUtterance(source || userText, library);
  const utteredFood = (uttered.kind === "record" || uttered.kind === "add" || uttered.kind === "revise") && uttered.foods.length > 0;
  const meal = source ? parseMealLog(source, library) : { kind: "none" as const, foods: [], names: [] };
  if (looksLikeLabel(userText)) {
    const labeled = fallbackTurn(prev, userText, today, library, pref);
    if (labeled) return labeled;
  }
  if (source && local !== "question" && hasManyPortions(meal)) return finishTurn(turnFromLocal(prev, meal, source, hinted, raw, pref), userText, raw);
  if (meal.kind === "grams" && prev.length === 1 && meal.grams) {
    const p = scalePending(withBase(prev[0]), meal.grams);
    return finishTurn({ intent: "revise", pending: [p], reply: `已按 ${meal.grams}g 估算 ${p.name}。点确认添加才会写入。`, date: hinted }, userText, raw);
  }
  if (source && local !== "question" && useLocal(meal)) return finishTurn(turnFromLocal(prev, meal, source, hinted, raw, pref), userText, raw);
  if (local === "question" && !gavePortion) {
    let reply = "这是营养问题，我不会把它记成食物，也不会改饮食记录。";
    try {
      const peeked = parseModelPayload(raw);
      if (peeked.reply) reply = peeked.reply;
    } catch { /* the question still must not become a food */ }
    return { intent: "chat", pending: prev, reply, date: null };
  }
  let parsed: ReturnType<typeof parseModelPayload>;
  try { parsed = parseModelPayload(raw); }
  catch (e) {
    const fb = fallbackTurn(prev, userText, today, library, pref);
    if (fb) return fb;
    return { intent: "chat", pending: prev, reply: "", error: e instanceof Error ? e.message : "AI返回内容无法解析", date: null };
  }
  if (parsed.intent === "chat" && !gavePortion && local !== "food" && !utteredFood && parseTrainUtterance(userText)?.kind !== "log") {
    const reply = parsed.reply || "这是营养问题，我不会把它记成食物，也不会改饮食记录。";
    return { intent: "chat", pending: prev, reply, date: null };
  }
  if (/清空|都不要了|不用记了|取消这些/.test(userText)) {
    return finishTurn({ intent: "revise", pending: [], reply: parsed.reply || "已清空待添加。饮食记录没有改动。", date: hinted }, userText, raw);
  }
  const incoming = parsed.pending ?? parsed.items;
  let next = parsed.explicitPending && parsed.pending != null ? keepUnmentioned(prev, dedupeIncoming(parsed.pending).map((it) => reconcile(prev, it)), source || userText) : upsert(prev, incoming);
  for (const op of parsed.ops) {
    if (op.op === "remove" && op.name) next = next.filter((p) => normName(p.name) !== normName(op.name) && !foodsMatch(p.name, op.name));
  }
  if (/去掉|删掉|不要/.test(userText)) {
    next = next.filter((p) => !userText.includes(p.name) && !(uttered.kind === "remove" && uttered.names.some((n) => foodsMatch(p.name, n))));
  }
  const applied = applyPortions(next.length ? next : prev, source || userText, parsed.reply);
  const names = applied.pending.map((p) => p.name);
  next = applied.pending.map((p) => (p.missing ? hydrateMissing(p, raw, names, library) : p));
  next = supplement(next, source || userText, library);
  if (!next.length) {
    return finishTurn({ intent: parsed.intent || "record", pending: prev, reply: parsed.reply || "没有识别出要记录的食物，待添加没有改。", date: hinted }, userText, raw);
  }
  let reply = parsed.reply || `整理了 ${next.length} 样待添加。这是估算，点确认添加才会写入记录。`;
  if (applied.applied && asksForGrams(reply)) {
    reply = `已按你给的份量估算：${next.map((p) => `${p.name} ${r0(p.grams)}g`).join("、")}。这是估算，点确认添加才会写入记录。`;
  } else if ((parsed.intent === "chat" || !parsed.reply) && utteredFood) {
    reply = localSummary(next);
  }
  return finishTurn({ intent: parsed.intent === "chat" ? "revise" : (parsed.intent || "record"), pending: next, reply: dedupeSentences(reply), date: hinted }, userText, raw);
}

export type ChatMsg = { role: "user" | "assistant"; content: string };

export function buildChatMessages(pending: PendingFood[], history: ChatMsg[], userText: string): { role: string; content: string }[] {
  const brief = pending.map((p) => ({ name: p.name, grams: p.grams, kcal: r0(p.kcal), protein: +p.protein.toFixed(1), carbs: +p.carbs.toFixed(1), fat: +p.fat.toFixed(1), meal: p.meal || "" }));
  const note = `当前待添加（还没写入饮食记录）：${JSON.stringify(brief)}`;
  return [
    { role: "system", content: `${AI_SYS}\n${note}` },
    ...history.slice(-6),
    { role: "user", content: userText.slice(0, 2000) },
  ];
}

export function chatRequestBody(model: string, messages: { role: string; content: unknown }[]) {
  return { model, temperature: 0.2, max_tokens: 2048, thinking: { type: "disabled" as const }, messages };
}

export function explainAiFailure(status: number, body: string, key = ""): string {
  let code = "";
  let msg = "";
  try {
    const err = JSON.parse(body)?.error;
    code = err?.code != null ? String(err.code) : "";
    msg = String(err?.message || "");
  } catch { msg = body.replace(/\s+/g, " ").trim().slice(0, 180); }
  const secret = key.trim();
  if (secret) msg = msg.split(secret).join("（Key 已隐藏）");
  const head = code && code !== String(status) ? `智谱返回 HTTP ${status}（错误码 ${code}）` : `智谱返回 HTTP ${status}`;
  const hint = code === "1003" ? " 本应用把 API Key 直接放在 Bearer 里，不另行签 JWT。请到智谱控制台复制一把新的 API Key。" : "";
  const modelHint = /模型不存在|1211|unknown model/i.test(`${code} ${msg}`) ? " 文字请用 glm-4.7-flash，拍照请用 glm-4.6v-flash。" : "";
  return `${head}${msg ? `：${msg}` : ""}${hint}${modelHint}`;
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((p) => (p && typeof p === "object" && "text" in p ? String((p as { text?: string }).text || "") : "")).join("");
}

export async function callAiRaw(cfg: AiCfg, messages: { role: string; content: unknown }[], modelName?: string, opts?: { vision?: boolean; timeoutMs?: number }): Promise<string> {
  const ready = normalizeAi(cfg);
  if (!ready.key || !ready.key.trim()) throw new Error("还没有设置智谱 API Key。请到右上角设置填写，Key 只保存在本机。");
  const model = (modelName || (opts?.vision ? ready.vm : ready.tm) || AI_DEF.tm).trim();
  const useModel = RETIRED_MODEL[model] || model;
  const body = chatRequestBody(useModel, messages);
  let r: Response;
  try {
    r = await fetch(ready.base + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${ready.key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts?.timeoutMs ?? (opts?.vision ? 45000 : 25000)),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "TimeoutError" || name === "AbortError") throw new Error("连接智谱超时。请检查网络后再试。文字记录可以先用内置食物表。");
    throw new Error("连不上智谱。open.bigmodel.cn 在国内可直连；如果浏览器报跨域，是预检响应没有允许头，不是 Key 丢了。文字记录可以先用内置食物表。");
  }
  if (!r.ok) throw new Error(explainAiFailure(r.status, typeof r.text === "function" ? await r.text() : "", ready.key));
  const j = await r.json().catch(() => null) as { choices?: { message?: { content?: unknown; reasoning_content?: unknown } }[] } | null;
  const message = j?.choices?.[0]?.message;
  const content = contentText(message?.content);
  const reason = contentText(message?.reasoning_content);
  const text = content.includes("{") ? content : (reason || content);
  if (!text.trim()) throw new Error("智谱返回 HTTP 200，但没有正文。请再试一次。文字记录可以先用内置食物表。");
  return text;
}

export async function testZhipu(cfg: AiCfg): Promise<string> {
  const ready = normalizeAi(cfg);
  const { chat } = await import("./aiClient");
  const result = await chat({ messages: [{ role: "user", content: "只回复两个字：连通" }], timeoutMs: 20000, provider: "zhipu", cfg: ready });
  const snippet = result.text.replace(/\s+/g, " ").trim().slice(0, 40);
  return `已连通 ${ready.tm}，HTTP 200。模型回复：${snippet || "（空）"}`;
}

export const PHOTO_SYS = `你在看一张手机照片，只做两件事里的一件：认餐盘上的食物，或抄包装上的营养成分表。
只输出严格 JSON，不要 markdown，不要解释。不要计算热量、蛋白、脂肪、碳水。
如果是一餐或几种食物：
{"kind":"foods","items":[{"name":"米饭","grams":200}]}
规则：name 用常见中文食材名，不要写菜名当食物（鸭腿饭要拆成鸭腿、米饭，不要再输出“鸭腿饭”）。grams 是你估计的可食部克数。括号可写做法，如“鸭腿（去皮去骨）”。看不清的不要编。
如果是包装营养成分表：
{"kind":"label","name":"产品名","per":"100g","servingGrams":null,"energy":266,"energyUnit":"kJ","protein":3,"fat":3.8,"carbs":4.4}
规则：energy 抄标签原数字。单位是千焦或 kJ 时 energyUnit 写 kJ，不要自己换成 kcal。读不到的数字写 null，不要写 0。每份有克数时写入 servingGrams。
两样都不是：{"kind":"none"}`;

type PhotoLabel = { name?: string; per?: string; servingGrams?: number | null; energy?: number | null; energyUnit?: string; protein?: number | null; fat?: number | null; carbs?: number | null };

function photoJson(raw: string): Record<string, unknown> | null {
  const cleaned = raw.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>; }
  catch { return null; }
}

function asNum(v: unknown): number | null {
  if (typeof v === "number" && isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const n = parseFloat(v);
    return isFinite(n) ? n : null;
  }
  return null;
}

export function pendingFromPhoto(raw: string, library?: readonly Food[], meal?: string): { pending: PendingFood[]; reply: string } {
  const data = photoJson(raw);
  if (!data) return { pending: [], reply: "模型返回的内容无法解析。请再拍一次，或改用文字记录。" };
  const kind = String(data.kind || "");
  const items = Array.isArray(data.items) ? data.items : Array.isArray(data.foods) ? data.foods : [];
  if (kind === "label" || (kind !== "foods" && (data.energy != null || data.protein != null || data.fat != null || data.carbs != null))) {
    const labeled = labelPending(data as PhotoLabel, meal);
    const unitNote = /kj|千焦/i.test(String(data.energyUnit || "")) ? "标签上的千焦已÷4.184。" : "";
    const reply = labeled.missing ? "营养成分表没读全，请补数字。没有按 0 千卡写入。" : `「${labeled.name}」按标签换算。${unitNote}可改克数，也能存为我的食物。点确认添加才会写入。`;
    return { pending: [labeled], reply };
  }
  const parsed = items.map((it) => {
    const row = it && typeof it === "object" ? it as Record<string, unknown> : {};
    const name = String(row.name || "").trim();
    const grams = asNum(row.grams) ?? 0;
    return { name, grams };
  }).filter((it) => it.name);
  const kept = parsed.filter((it, i) => {
    if (i !== 0 || parsed.length < 2) return true;
    if (!/(饭|面|粉|汤|煲)$/.test(it.name)) return true;
    return !parsed.slice(1).some((other) => it.name.includes(other.name.replace(/[（(].*$/, "").slice(0, 2)));
  });
  if (!kept.length || kind === "none") return { pending: [], reply: "这张照片没有认出食物或营养成分表。可以换一张，或改用文字记录。" };
  const pending = kept.map((it) => photoFood(it.name, it.grams > 0 ? it.grams : 100, library, meal));
  const missed = pending.filter((p) => p.missing).length;
  const reply = missed
    ? `认出 ${pending.length} 样。有 ${missed} 样没对上食物库，可以点下面接近的名字。营养是食物库估算，点确认添加才会写入。`
    : `认出 ${pending.length} 样。热量和碳蛋脂按食物库估算，可改克数，点确认添加才会写入。`;
  return { pending, reply };
}

function photoFood(name: string, grams: number, library: readonly Food[] | undefined, meal?: string): PendingFood {
  const local = parseMealLog(`${name}${grams}g`, library).foods[0];
  const hit = local && !local.missing ? local : null;
  const item = hit ? pendingFromMeal({ ...hit, grams, meal }) : pendingFromMeal({ name, grams, kcal: 0, protein: 0, carbs: 0, fat: 0, meal, missing: true, candidates: local?.candidates, matched: false, userMacros: false, explicit: true });
  item.source = "ai";
  if (hit) {
    const scaled = scalePending(withBase({ ...item, grams: hit.grams, kcal: hit.kcal, protein: hit.protein, carbs: hit.carbs, fat: hit.fat }), grams);
    return { ...scaled, meal: meal || scaled.meal, candidates: undefined, missing: false };
  }
  return { ...item, meal: meal || item.meal, grams, missing: true };
}

function labelPending(raw: PhotoLabel, meal?: string): PendingFood {
  const per = String(raw.per || "");
  const per100 = /100/.test(per);
  const serving = raw.servingGrams && raw.servingGrams > 0 ? Number(raw.servingGrams) : 0;
  const perServing = !per100 && /份/.test(per) && serving > 0;
  const basis = per100 ? 100 : (serving || 100);
  const energy = asNum(raw.energy);
  const unit = String(raw.energyUnit || "");
  const kcal100 = energy == null ? null : (/kj|千焦/i.test(unit) ? energy / 4.184 : energy);
  const protein = asNum(raw.protein);
  const carbs = asNum(raw.carbs);
  const fat = asNum(raw.fat);
  const grams = serving || basis;
  const readable = kcal100 != null || protein != null || carbs != null || fat != null;
  const m = per100 || perServing ? (basis > 0 ? grams / basis : 1) : 1;
  const p = (protein || 0) * m;
  const c = (carbs || 0) * m;
  const f = (fat || 0) * m;
  const k = kcal100 != null ? kcal100 * m : p * 4 + c * 4 + f * 9;
  return withBase({
    id: newPendingId(),
    name: String(raw.name || "").trim() || "包装食品",
    grams,
    kcal: readable ? k : 0,
    protein: protein == null ? 0 : p,
    carbs: carbs == null ? 0 : c,
    fat: fat == null ? 0 : f,
    meal,
    source: "table",
    missing: !readable,
  });
}

export type AiItem = { name: string; grams: number; kcal: number; protein: number; carbs: number; fat: number };
export async function callAi(cfg: AiCfg, text: string, img?: string): Promise<AiItem[]> {
  const content = img ? [{ type: "image_url", image_url: { url: img } }, { type: "text", text: text || "识别图片中的食物并估算营养" }] : text;
  const { chat } = await import("./aiClient");
  const result = await chat({
    messages: [{ role: "system", content: AI_SYS }, { role: "user", content }],
    vision: !!img,
    cfg,
  });
  const turn = resolveTurn([], text || "识别图片", result.text, formatShanghai(new Date()));
  if (turn.error) throw new Error(turn.error);
  return turn.pending.map((p) => ({ name: p.name, grams: p.grams, kcal: p.kcal, protein: p.protein, carbs: p.carbs, fat: p.fat }));
}

export function pendingToFood(p: PendingFood): Food {
  const g = p.grams > 0 ? p.grams : 100;
  const m = 100 / g;
  return { n: p.name, k: r0(p.kcal * m), p: +(p.protein * m).toFixed(1), c: +(p.carbs * m).toFixed(1), f: +(p.fat * m).toFixed(1), g, u: "100g", t: p.source === "barcode" ? "条码" : p.source === "table" ? "内置" : "AI", mine: true };
}

export function entriesFromPending(items: PendingFood[], fallbackMeal: string): { meal: string; name: string; grams: number; k: number; p: number; c: number; f: number }[] {
  return items.filter((p) => !p.missing).map((p) => ({
    meal: p.meal && MEAL_SET.has(p.meal) ? p.meal : fallbackMeal,
    name: p.name,
    grams: p.grams,
    k: p.kcal,
    p: p.protein,
    c: p.carbs,
    f: p.fat,
  }));
}

export function upsertPending(prev: PendingFood[], item: PendingFood): PendingFood[] {
  const i = prev.findIndex((p) => normName(p.name) === normName(item.name));
  if (i < 0) return [...prev, item];
  const next = [...prev];
  next[i] = { ...item, id: prev[i].id };
  return next;
}

export function per100(p: PendingFood): number {
  return p.grams > 0 ? r0(p.kcal * 100 / p.grams) : 0;
}

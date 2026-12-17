import { COMMON_FOODS, foodsMatch, type CatalogFood } from "./commonFoods";
import type { Food } from "./logic";

export type MealFood = {
  name: string;
  grams: number;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  meal?: string;
  missing?: boolean;
  candidates?: string[];
  matched: boolean;
  /** User wrote the macros for this portion, so they override the catalog. */
  userMacros: boolean;
  /** An energy number was written, so later macro lines must not replace it. */
  statedEnergy?: boolean;
  /** A number or counted unit was written, not a default serving. */
  explicit: boolean;
};

export type MealTotals = { kcal?: number; protein?: number; carbs?: number; fat?: number };

export type MealLog = {
  kind: "record" | "add" | "revise" | "remove" | "clear" | "grams" | "question" | "none";
  foods: MealFood[];
  grams?: number;
  target?: string;
  names: string[];
  /** User wrote these next to the whole meal, not for the last food. */
  totals?: MealTotals;
};

export type TalkCommand = "each" | "lock";

/** 「分开计算」和「以后都按这个格式」不是食物。 */
export function talkCommand(text: string): TalkCommand | null {
  const t = text.replace(/[\s。！？!?，,]/g, "");
  if (t === "分开计算" || t === "分开算") return "each";
  if (t === "之后全部按这个来" || t === "以后最后都按照这个格式" || t === "以后都按照这个格式" || t === "以后都按这个格式") return "lock";
  return null;
}

type Cat = {
  name: string;
  keys: string[];
  k: number;
  p: number;
  c: number;
  f: number;
  grams: number;
  units: Record<string, number>;
  scoop?: { grams: number; k: number; p: number; c: number; f: number };
  rank: number;
};

const BRANDS = ["三只松鼠", "农夫山泉", "良品铺子", "可口可乐", "海底捞", "肯德基", "麦当劳", "星巴克", "康师傅", "百草味", "周黑鸭", "华莱士", "必胜客", "老乡鸡", "真功夫", "蜜雪冰城", "奈雪", "瑞幸", "喜茶", "双汇", "伊利", "蒙牛", "光明", "三元", "君乐宝", "完达山", "旺旺", "统一", "今麦郎", "白象", "卫龙", "绝味", "雀巢", "德芙", "奥利奥", "乐事", "徐福记", "达利园", "盼盼", "桃李", "安井", "三全", "思念", "金锣", "雨润", "沙县", "兰州", "黄焖鸡", "kfc"].sort((a, b) => b.length - a.length);
const SKIP_PART = new Set(["均值", "代表", "制品", "其他", "其它", "含量"]);
const MACRO = "(?:热量|能量|千卡|大卡|卡路里|kcal|kj|千焦|蛋白质|碳水化合物|碳水|脂肪|蛋白)";
const MACRO_LINE = new RegExp(`^${MACRO}\\s*[:：]?\\s*(\\d+(?:\\.\\d+)?)\\s*(g|克|kcal|千卡|大卡|kj|千焦|卡)?$`, "i");
const MACRO_FIND = new RegExp(`${MACRO}\\s*[:：]?\\s*(\\d+(?:\\.\\d+)?)\\s*(g|克|kcal|千卡|大卡|kj|千焦|卡)?`, "gi");
const UNIT = "千克|公斤|kg|毫升|ml|克|g|个|只|份|碗|勺|匙|片|根|杯|掌|拳|块|把|盒|袋|瓶";
const CN = "半|十[一二三四五六七八九]?|[一二三四五六七八九]十[一二三四五六七八九]?|[一二两俩三四五六七八九]";
const COUNT_UNIT = `^(?:${CN}|\\d+(?:\\.\\d+)?)\\s*(?:${UNIT})$`;
const MASS = new Set(["g", "克", "ml", "毫升", "kg", "千克", "公斤"]);

const NICK: Record<string, string[]> = {
  青菜: ["小白菜", "油菜", "西兰花"],
  蔬菜: ["小白菜", "西兰花"],
  菜: ["小白菜", "西兰花"],
  鱼: ["鲈鱼", "草鱼"],
  鸡蛋清: ["鸡蛋白"],
  蛋清: ["鸡蛋白"],
  豆干: ["豆腐干"],
  香干: ["豆腐干"],
  白米饭: ["米饭"],
  水煮蛋: ["鸡蛋"],
  煮蛋: ["鸡蛋"],
  荷包蛋: ["鸡蛋"],
};

function normKey(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, "").replace(/[()（）[\]【】,，、]/g, "");
}

function cnCount(raw: string): number | null {
  if (/^\d+(?:\.\d+)?$/.test(raw)) return parseFloat(raw);
  if (raw === "半") return 0.5;
  const d: Record<string, number> = { 一: 1, 二: 2, 两: 2, 俩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (d[raw] != null) return d[raw];
  if (raw === "十") return 10;
  const mid = raw.match(/^([一二三四五六七八九])十([一二三四五六七八九])?$/);
  if (mid) return d[mid[1]] * 10 + (mid[2] ? d[mid[2]] : 0);
  const teen = raw.match(/^十([一二三四五六七八九])$/);
  if (teen) return 10 + d[teen[1]];
  return null;
}

function edit1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 2) return false;
  if (a.length === b.length) {
    let diff = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++diff > 1) return false;
    return diff === 1;
  }
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let used = false;
  while (i < s.length && j < l.length) {
    if (s[i] === l[j]) { i++; j++; continue; }
    if (used) return false;
    used = true;
    j++;
  }
  return true;
}

function keysOf(name: string, aliases: string[] = []): string[] {
  const out = new Set<string>();
  const add = (s: string) => {
    const k = normKey(s);
    if (k && k.length >= 2 && !SKIP_PART.has(k)) out.add(k);
  };
  add(name);
  add(name.replace(/[（(].*?[）)]/g, "").replace(/\[[^\]]*\]/g, ""));
  for (const part of name.split(/[（()）\[\]【】,，、]/)) add(part);
  aliases.forEach(add);
  for (const a of aliases) if (a.length === 1) out.add(a);
  return [...out];
}

function fromCommon(food: CatalogFood, rank: number): Cat {
  return { name: food.name, keys: keysOf(food.name, food.aliases), k: food.k, p: food.p, c: food.c, f: food.f, grams: food.grams, units: { ...food.units }, scoop: food.scoop, rank };
}

function fromFood(food: Food, rank: number): Cat {
  const scoop = food.su === "勺" && /乳清|蛋白粉|whey/i.test(food.n) ? { grams: 30, k: food.k, p: food.p, c: food.c, f: food.f } : undefined;
  const per = scoop ? 30 : 0;
  return { name: food.n, keys: keysOf(food.n), k: per ? food.k / per * 100 : food.k, p: per ? food.p / per * 100 : food.p, c: per ? food.c / per * 100 : food.c, f: per ? food.f / per * 100 : food.f, grams: scoop ? 30 : (food.g || 100), units: scoop ? { 勺: 30 } : {}, scoop, rank };
}

function catalog(library?: readonly Food[]): Cat[] {
  const list: Cat[] = COMMON_FOODS.map((f) => fromCommon(f, 2));
  const have = new Set(list.map((c) => c.name));
  for (const food of library || []) {
    if (!food?.n || have.has(food.n)) {
      const hit = list.find((c) => c.name === food.n);
      if (hit && food.mine) hit.rank = 3;
      continue;
    }
    list.push(fromFood(food, food.mine ? 3 : 1));
    have.add(food.n);
  }
  for (const [alias, targets] of Object.entries(NICK)) {
    const host = targets.map((t) => list.find((c) => c.keys.includes(normKey(t)) || c.name.startsWith(t))).find(Boolean);
    if (!host) continue;
    if (!host.keys.includes(alias)) host.keys.push(alias);
    for (const other of list) {
      if (other !== host && other.name === alias) other.keys = other.keys.filter((k) => k !== alias);
    }
  }
  return list;
}

function scoreCat(cat: Cat, query: string): number {
  const q = normKey(query);
  if (!q) return 0;
  let best = 0;
  for (const key of cat.keys) {
    if (!key) continue;
    if (key.length < 2 && key !== q) continue;
    if (key === q) best = Math.max(best, 100 + key.length);
    else if (q.length >= 2 && key.length > q.length && key.startsWith(q)) best = Math.max(best, 78 + q.length);
    else if (q.length >= 2 && key.length >= 2 && (key.includes(q) || q.includes(key))) best = Math.max(best, 64 + Math.min(key.length, q.length));
    else if (edit1(q, key)) best = Math.max(best, 56);
    else if (q.length >= 2 && key.length >= 2) {
      let share = 0;
      for (let i = 0; i < q.length - 1; i++) if (key.includes(q.slice(i, i + 2))) share += 1;
      if (share) best = Math.max(best, 12 * share);
    }
  }
  return best;
}

function rankMatch(cats: Cat[], query: string): { cat: Cat; score: number }[] {
  const q = query.trim();
  const scored = cats.map((cat) => ({ cat, score: scoreCat(cat, q) })).filter((x) => x.score >= 40);
  scored.sort((a, b) => b.score - a.score || b.cat.rank - a.cat.rank || a.cat.name.length - b.cat.name.length);
  if (scored[0] && scored[0].score >= 90) return scored;
  for (const brand of BRANDS) {
    if (!q.startsWith(brand) || q.length <= brand.length + 1) continue;
    const again = rankMatch(cats, q.slice(brand.length));
    if (again[0] && again[0].score >= 78) return again;
  }
  return scored;
}

type Qty = { count: number; unit: string | null; mass: boolean; rest: string; arabic: boolean };

function parseQty(seg: string): Qty {
  const lead = seg.match(new RegExp(`^(${CN}|\\d+(?:\\.\\d+)?)\\s*(${UNIT})\\s*(.*)$`, "i"));
  if (lead) {
    const count = cnCount(lead[1]) ?? 1;
    return { count, unit: lead[2], mass: MASS.has(lead[2].toLowerCase()), rest: lead[3].trim(), arabic: /^\d/.test(lead[1]) };
  }
  const tail = seg.match(new RegExp(`^(.*?)(${CN}|\\d+(?:\\.\\d+)?)\\s*(${UNIT})\\s*$`, "i"));
  if (tail && tail[1].trim()) {
    const count = cnCount(tail[2]) ?? 1;
    return { count, unit: tail[3], mass: MASS.has(tail[3].toLowerCase()), rest: tail[1].trim(), arabic: /^\d/.test(tail[2]) };
  }
  const bare = seg.match(/^(.*?)(\d+(?:\.\d+)?)\s*$/);
  if (bare && bare[1].trim()) return { count: parseFloat(bare[2]), unit: "g", mass: true, rest: bare[1].trim(), arabic: true };
  return { count: 1, unit: null, mass: false, rest: seg.trim(), arabic: false };
}

function gramsOf(cat: Cat | null, qty: Qty): number {
  // 「30个豆腐」里的 30 是克数。食物表没有按「个」计的份量时，两位以上的阿拉伯数字按克。
  if (!qty.mass && qty.arabic && qty.count >= 20 && (qty.unit === "个" || qty.unit === "只") && !cat?.units[qty.unit]) return qty.count;
  if (qty.mass) {
    const u = (qty.unit || "g").toLowerCase();
    if (u === "kg" || qty.unit === "千克" || qty.unit === "公斤") return qty.count * 1000;
    return qty.count;
  }
  const unit = qty.unit === "匙" ? "勺" : qty.unit;
  const n = qty.count > 0 ? qty.count : 1;
  if (cat?.scoop && unit === "勺") return cat.scoop.grams * n;
  if (unit && cat?.units[unit]) return cat.units[unit] * n;
  const fallback: Record<string, number> = { 个: 100, 只: 50, 碗: 200, 杯: 250, 勺: 15, 片: 30, 根: 120, 份: 150, 掌: 100, 拳: 150, 块: 80, 把: 30, 盒: 250, 袋: 100, 瓶: 500 };
  if (unit && fallback[unit]) return fallback[unit] * n;
  return (cat?.grams || 100) * n;
}

type Macros = { k?: number; p?: number; c?: number; f?: number; per100: boolean };

function macroKind(word: string): "k" | "p" | "c" | "f" | null {
  const s = word.toLowerCase();
  if (/蛋白质|^蛋白$/.test(s)) return "p";
  if (/碳水/.test(s)) return "c";
  if (/脂肪/.test(s)) return "f";
  if (/热量|能量|kcal|千卡|大卡|卡路里|kj|千焦/.test(s)) return "k";
  return null;
}

function pullMacros(text: string): { rest: string; macros: Macros } {
  const per100 = /每\s*100/.test(text);
  const macros: Macros = { per100 };
  const rest = text.replace(MACRO_FIND, (full, num: string, unit: string | undefined) => {
    const word = full.slice(0, full.search(/[\d:：]/)).trim();
    const kind = macroKind(word);
    const value = parseFloat(num);
    if (!kind || !(value >= 0)) return full;
    if (kind === "k") {
      const kj = unit ? /kj|千焦/i.test(unit) : false;
      macros.k = kj ? value / 4.184 : value;
    } else macros[kind] = value;
    return " ";
  }).replace(/\s+/g, " ").trim();
  return { rest, macros };
}

function hasMacro(m: Macros): boolean {
  return m.k != null || m.p != null || m.c != null || m.f != null;
}

function notedName(raw: string): string {
  const notes: string[] = [];
  const base = raw.replace(/[（(]([^）)]*)[）)]/g, (_all, note: string) => { notes.push(note); return ""; }).replace(/\s+/g, "").trim();
  const note = notes.join("");
  if (/去皮/.test(note) && /鸭/.test(base)) return "鸭胸脯肉";
  return base || raw.trim();
}

function realize(name: string, qty: Qty, macros: Macros, meal: string | undefined, cats: Cat[]): MealFood {
  const query = notedName(name);
  const explicit = qty.mass || !!qty.unit;
  const ranked = query ? rankMatch(cats, query) : [];
  const best = ranked[0];
  const matched = !!best && best.score >= 78;
  const cat = matched ? best.cat : null;
  let grams = gramsOf(cat, explicit ? qty : { ...qty, count: 1 });
  const userMacros = hasMacro(macros);
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  if (userMacros) {
    const scale = macros.per100 && grams > 0 ? grams / 100 : 1;
    protein = (macros.p || 0) * scale;
    carbs = (macros.c || 0) * scale;
    fat = (macros.f || 0) * scale;
    kcal = (macros.k != null ? macros.k * scale : protein * 4 + carbs * 4 + fat * 9);
  } else if (cat?.scoop && (qty.unit === "勺" || qty.unit === "匙")) {
    const n = qty.count > 0 ? qty.count : 1;
    grams = cat.scoop.grams * n;
    kcal = cat.scoop.k * n;
    protein = cat.scoop.p * n;
    carbs = cat.scoop.c * n;
    fat = cat.scoop.f * n;
  } else if (cat) {
    const m = grams / 100;
    kcal = cat.k * m;
    protein = cat.p * m;
    carbs = cat.c * m;
    fat = cat.f * m;
  }
  const candidates = matched ? undefined : ranked.slice(0, 4).map((x) => x.cat.name);
  return {
    name: userMacros || !cat ? query : cat.name,
    grams,
    kcal,
    protein,
    carbs,
    fat,
    meal,
    missing: !userMacros && !cat,
    candidates,
    matched: !!cat && !userMacros ? true : !!cat,
    userMacros,
    explicit,
  };
}

function loosen(text: string): string {
  return text
    .replace(/(\d+(?:\.\d+)?\s*(?:千克|公斤|kg|毫升|ml|克|g|个|只|份|碗|勺|匙|片|根|杯|掌|拳|块|把|盒|袋|瓶))(?=[\u4e00-\u9fffA-Za-z])/gi, "$1 ")
    .replace(/(?<=[\u4e00-\u9fff])[:：](?=[\u4e00-\u9fff])/g, " ");
}

function isDishTitle(name: string, later: string[]): boolean {
  const base = name.replace(/[（(][^）)]*[）)]/g, "").trim();
  if (base.length < 2 || /\d/.test(base)) return false;
  if (/(?:饭|面|粉|汤|煲|套餐|盖浇|米线|拉面|炒饭|拌饭|饺子|馄饨|沙拉|便当|盒饭|盖饭)$/.test(base)) return true;
  return later.some((raw) => {
    const other = raw.replace(/[（(][^）)]*[）)]/g, "").replace(/\d.*$/, "").trim();
    return other.length >= 2 && (base.includes(other) || other.includes(base));
  });
}

function qtyOnlyToken(t: string): boolean {
  return new RegExp(COUNT_UNIT, "i").test(t) || /^\d+(?:\.\d+)?$/.test(t);
}

function tokenHasQty(t: string): boolean {
  if (qtyOnlyToken(t)) return true;
  return new RegExp(`(?:${CN}|\\d+(?:\\.\\d+)?)\\s*(?:${UNIT})`, "i").test(t) || /\d+(?:\.\d+)?\s*$/.test(t);
}

function splitPieces(text: string): string[] {
  const rough = loosen(text).split(/[、,，;；]|\s*(?:\+|和|与|跟|以及|还有)\s*/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const part of rough) {
    const tokens = part.split(/\s+/).filter(Boolean);
    if (tokens.length <= 1) { out.push(part); continue; }
    let cur = "";
    const unitWord = (t: string) => /^(?:kcal|kj|千卡|大卡|千焦|卡|克|毫升|千克|公斤|g|ml|kg)$/i.test(t);
    const flush = () => { if (cur) { out.push(cur); cur = ""; } };
    for (const token of tokens) {
      if (!cur) { cur = token; continue; }
      if (unitWord(token)) { cur = `${cur} ${token}`; continue; }
      const curOnly = qtyOnlyToken(cur);
      const nextOnly = qtyOnlyToken(token);
      if (curOnly && !nextOnly) { cur = `${cur} ${token}`; continue; }
      if (!tokenHasQty(cur) && nextOnly) { cur = `${cur} ${token}`; continue; }
      flush();
      cur = token;
    }
    flush();
  }
  return out;
}

function cleanLead(s: string): string {
  return s.replace(/^(今天|刚才|我|想|要|帮我|请|记一下|记录一下|记录|吃了|吃的|来了|来份|来点|加了|的|了)+/, "").replace(/^[：:，,、\s]+/, "").replace(/[的了啊呀吧呢：:\s]+$/g, "").trim();
}

function mealChunks(text: string): { meal?: string; text: string }[] {
  const re = /(早餐|训练后|午餐|晚餐|加餐)/g;
  const found = [...text.matchAll(re)];
  if (!found.length) return [{ text }];
  const chunks: { meal?: string; text: string }[] = [];
  if ((found[0].index || 0) > 0) chunks.push({ text: text.slice(0, found[0].index) });
  found.forEach((m, i) => {
    const start = (m.index || 0) + m[0].length;
    const end = found[i + 1]?.index ?? text.length;
    chunks.push({ meal: m[0], text: text.slice(start, end) });
  });
  return chunks.filter((c) => c.text.trim());
}

function explicitPiece(piece: string): boolean {
  const qty = parseQty(cleanLead(pullMacros(piece).rest));
  return qty.mass || !!qty.unit;
}

function foodsFrom(text: string, cats: Cat[], meal?: string): MealFood[] {
  const segments = splitPieces(text);
  const later = segments.slice(1);
  const pieces = segments.length > 1 && !explicitPiece(segments[0]) && later.some(explicitPiece) && isDishTitle(segments[0], later)
    ? later
    : segments;
  const out: MealFood[] = [];
  for (const piece of pieces) {
    const line = piece.trim();
    if (!line) continue;
    if (MACRO_LINE.test(line)) {
      const { macros } = pullMacros(line);
      const prev = out[out.length - 1];
      if (prev) applyMacro(prev, macros);
      continue;
    }
    const { rest, macros } = pullMacros(line);
    const qty = parseQty(cleanLead(rest));
    const name = qty.rest.replace(/^[和与跟、,，:：\s]+/, "").replace(/[和与跟、,，:：\s]+$/g, "").trim();
    if (!name || name.length < 1) {
      const prev = out[out.length - 1];
      if (prev && hasMacro(macros)) applyMacro(prev, macros);
      continue;
    }
    if (/^(你好|谢谢|好的|嗯嗯|可以)$/.test(name)) continue;
    const food = realize(name, qty, macros, meal, cats);
    if (food.name) out.push(food);
  }
  return out;
}

function applyMacro(food: MealFood, macros: Macros) {
  const scale = macros.per100 && food.grams > 0 ? food.grams / 100 : 1;
  if (macros.p != null) food.protein = macros.p * scale;
  if (macros.c != null) food.carbs = macros.c * scale;
  if (macros.f != null) food.fat = macros.f * scale;
  if (macros.k != null) {
    food.kcal = macros.k * scale;
    food.statedEnergy = true;
  } else if (!food.statedEnergy) food.kcal = food.protein * 4 + food.carbs * 4 + food.fat * 9;
  food.userMacros = true;
  food.missing = false;
}

function fixTypos(s: string): string {
  return s.replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)).replace(/：/g, ":").replace(/鸡旦/g, "鸡蛋").replace(/蛋白份/g, "蛋白粉");
}

function totalsFrom(macros: Macros): MealTotals | null {
  const totals: MealTotals = {};
  if (macros.k != null) totals.kcal = macros.k;
  if (macros.p != null) totals.protein = macros.p;
  if (macros.c != null) totals.carbs = macros.c;
  if (macros.f != null) totals.fat = macros.f;
  if (totals.kcal == null) return null;
  if (totals.protein == null && totals.fat == null && totals.carbs == null) return null;
  return totals;
}

function macroOnly(line: string): Macros | null {
  const t = line.trim();
  if (!t || !MACRO_LINE.test(t)) return null;
  const { macros, rest } = pullMacros(t);
  if (rest.replace(/[\s:：]/g, "")) return null;
  return hasMacro(macros) ? macros : null;
}

/** A trailing block of 热量 plus protein/fat/carbs belongs to the whole meal. */
function peelMealTotals(text: string): { body: string; totals: MealTotals | null } {
  const lines = text.split(/\n/);
  const bag: Macros = { per100: false };
  let end = lines.length;
  while (end > 0) {
    const macros = macroOnly(lines[end - 1]);
    if (!macros) break;
    if (macros.k != null) bag.k = macros.k;
    if (macros.p != null) bag.p = macros.p;
    if (macros.c != null) bag.c = macros.c;
    if (macros.f != null) bag.f = macros.f;
    end--;
  }
  if (end < lines.length) {
    const totals = totalsFrom(bag);
    if (totals) return { body: lines.slice(0, end).join("\n").trim(), totals };
  }
  const trail = text.match(/((?:\s*(?:热量|能量|千卡|大卡|卡路里|kcal|蛋白质|碳水化合物|碳水|脂肪|蛋白)\s*[:：]?\s*\d+(?:\.\d+)?\s*(?:g|克|kcal|千卡|大卡|kj|千焦|卡)?){2,})\s*$/i);
  if (!trail || trail.index == null || trail.index <= 0) return { body: text, totals: null };
  const { macros, rest } = pullMacros(trail[1]);
  if (rest.replace(/[\s:：]/g, "")) return { body: text, totals: null };
  const totals = totalsFrom(macros);
  if (!totals) return { body: text, totals: null };
  return { body: text.slice(0, trail.index).trim(), totals };
}

function sharesOf(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return weights.map(() => 0);
  const tenths = Math.round(total * 10);
  const raw = weights.map((w) => (tenths * w) / sum);
  const base = raw.map((n) => Math.floor(n));
  let left = tenths - base.reduce((a, b) => a + b, 0);
  const order = raw.map((n, i) => ({ i, frac: n - Math.floor(n) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; k < left; k++) base[order[k % order.length].i] += 1;
  return base.map((n) => n / 10);
}

function applyMealTotals(foods: MealFood[], totals: MealTotals): MealFood[] {
  const weights = foods.map((f) => (f.grams > 0 ? f.grams : 1));
  const kcal = totals.kcal != null ? sharesOf(totals.kcal, weights) : null;
  const protein = totals.protein != null ? sharesOf(totals.protein, weights) : null;
  const fat = totals.fat != null ? sharesOf(totals.fat, weights) : null;
  const carbs = totals.carbs != null ? sharesOf(totals.carbs, weights) : null;
  return foods.map((f, i) => ({
    ...f,
    kcal: kcal ? kcal[i] : f.kcal,
    protein: protein ? protein[i] : f.protein,
    fat: fat ? fat[i] : f.fat,
    carbs: carbs ? carbs[i] : f.carbs,
    userMacros: true,
    missing: false,
    candidates: undefined,
  }));
}

export function parseMealLog(input: string, library?: readonly Food[]): MealLog {
  const text = fixTypos(String(input || "")).replace(/\u3000/g, " ").trim();
  const empty = (kind: MealLog["kind"]): MealLog => ({ kind, foods: [], names: [] });
  if (!text) return empty("none");
  if (talkCommand(text)) return empty("none");
  const question = /[?？]|吗|多少|为什么|怎么样|如何|热量高|够不够|什么是|区别/.test(text);
  const logging = /吃了|记一下|记录|再加|加上|还要|改成|改为|换成/.test(text);
  if (question && !logging) return empty("question");
  if (/清空|都不要了|不用记了|取消这些/.test(text)) return empty("clear");
  const bare = text.match(/^(\d+(?:\.\d+)?)\s*(g|克|ml|毫升|kg|千克|公斤)?$/i);
  if (bare) {
    let grams = parseFloat(bare[1]);
    if (/kg|千克|公斤/i.test(bare[2] || "")) grams *= 1000;
    return { kind: "grams", foods: [], names: [], grams };
  }
  const cats = catalog(library);
  const removed = text.match(/(?:去掉|删掉|不要了?)(.+)/);
  if (removed && !/改成|改为|换成/.test(text)) {
    const foods = foodsFrom(removed[1], cats);
    return { kind: "remove", foods, names: foods.map((f) => f.name) };
  }
  const revised = text.match(/(.+?)(?:改成|改为|换成)(.+)/);
  if (revised) {
    const foods = foodsFrom(revised[2], cats);
    const mass = revised[2].match(/(\d+(?:\.\d+)?)\s*(g|克|ml|毫升|kg|千克|公斤)?/i);
    let grams = mass ? parseFloat(mass[1]) : undefined;
    if (grams && mass && /kg|千克|公斤/i.test(mass[2] || "")) grams *= 1000;
    if (!grams && foods[0]?.explicit) grams = foods[0].grams;
    return { kind: "revise", foods, names: [cleanLead(revised[1])].filter(Boolean), grams, target: cleanLead(revised[1]) };
  }
  const body = text.replace(/再加|加上|还要|再来/g, " ");
  const peeled = peelMealTotals(body);
  const peeledFoods = mealChunks(peeled.body).flatMap((c) => foodsFrom(c.text, cats, c.meal));
  const useTotals = !!peeled.totals && peeledFoods.length >= 2;
  const foods = useTotals && peeled.totals ? applyMealTotals(peeledFoods, peeled.totals) : mealChunks(body).flatMap((c) => foodsFrom(c.text, cats, c.meal));
  if (!foods.length) return empty("none");
  const kind = /再加|加上|还要|再来/.test(text) ? "add" : "record";
  return { kind, foods, names: foods.map((f) => f.name), totals: useTotals ? peeled.totals || undefined : undefined };
}

export function portionFromName(name: string, grams: number, library?: readonly Food[]): MealFood | null {
  const cats = catalog(library);
  const hit = rankMatch(cats, name)[0];
  if (!hit || hit.score < 56) return null;
  const cat = hit.cat;
  const m = (grams > 0 ? grams : cat.grams) / 100;
  const g = grams > 0 ? grams : cat.grams;
  return { name: cat.name, grams: g, kcal: cat.k * m, protein: cat.p * m, carbs: cat.c * m, fat: cat.f * m, matched: true, userMacros: false, explicit: grams > 0, missing: false };
}

export function foodsMatchName(a: string, b: string): boolean {
  return foodsMatch(a, b) || normKey(a) === normKey(b);
}

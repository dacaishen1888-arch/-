import { r0, type Food } from "./logic";
import { namePinyin } from "./pinyin";

export type ChainRow = {
  n: string;
  p: number;
  c: number;
  f: number;
  brand: string;
  source: string;
  date: string;
  estimate: boolean;
  kj?: number;
  kcal?: number;
};

const MCD = "麦当劳中国官网产品页";
const MCD_DATE = "2025-04";

/** 官网页面按能量从小到大列出多规格，杯型名称页面没有单独写清，所以名称里保留千焦。 */
const OFFICIAL: ChainRow[] = [
  { n: "麦当劳·巨无霸", kj: 2146, p: 27, f: 26, c: 42, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·汉堡包", kj: 1039, p: 13, f: 8, c: 29, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·吉士汉堡包", kj: 1231, p: 16, f: 12, c: 30, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·双层吉士汉堡", kj: 1796, p: 27, f: 22, c: 31, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·麦辣鸡腿汉堡", kj: 2029, p: 24, f: 24, c: 42, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·板烧鸡腿堡", kj: 1638, p: 23, f: 17, c: 35, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·麦香鸡", kj: 1546, p: 15, f: 17, c: 39, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·麦香鱼", kj: 1359, p: 16, f: 13, c: 35, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·麦乐鸡5块", kj: 890, p: 12, f: 12, c: 13, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·麦辣鸡翅", kj: 937, p: 13, f: 15, c: 9, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·薯条迷你", kj: 444, p: 2, f: 4, c: 14, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·薯条小", kj: 877, p: 3, f: 9, c: 28, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·薯条中", kj: 1210, p: 4, f: 12, c: 38, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·薯条大", kj: 1587, p: 6, f: 16, c: 50, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·玉米杯223千焦", kj: 223, p: 2, f: 1, c: 7, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·玉米杯365千焦", kj: 365, p: 4, f: 1, c: 12, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·菠萝派", kj: 925, p: 2, f: 11, c: 27, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·脆薯饼", kj: 612, p: 1, f: 9, c: 14, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·猪柳麦满分", kj: 1288, p: 16, f: 16, c: 24, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·原味板烧鸡腿麦满分", kj: 1029, p: 15, f: 9, c: 25, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·圆筒冰淇淋", kj: 391, p: 2, f: 3, c: 14, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·奥利奥麦旋风", kj: 1115, p: 5, f: 9, c: 40, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·纯牛奶盒装", kj: 541, p: 7, f: 7, c: 10, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·可口可乐446千焦", kj: 446, p: 0, f: 0, c: 26, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·可口可乐616千焦", kj: 616, p: 0, f: 0, c: 36, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·可口可乐936千焦", kj: 936, p: 0, f: 0, c: 55, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·雪碧319千焦", kj: 319, p: 0, f: 0, c: 19, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
  { n: "麦当劳·雪碧440千焦", kj: 440, p: 0, f: 0, c: 26, brand: "麦当劳", source: MCD, date: MCD_DATE, estimate: false },
];

const ESTIMATES: ChainRow[] = [
  { n: "外卖黄焖鸡米饭", kcal: 900, p: 40, c: 110, f: 28, brand: "外卖", source: "常见外卖份量估算，不是餐厅公布数据", date: "2026-12-17", estimate: true },
  { n: "沙县鸡腿饭", kcal: 780, p: 35, c: 95, f: 24, brand: "沙县", source: "常见外卖份量估算，不是餐厅公布数据", date: "2026-12-17", estimate: true },
  { n: "沙县蒸饺一盘", kcal: 420, p: 16, c: 48, f: 16, brand: "沙县", source: "常见外卖份量估算，不是餐厅公布数据", date: "2026-12-17", estimate: true },
  { n: "轻食鸡胸碗", kcal: 450, p: 42, c: 38, f: 12, brand: "轻食", source: "常见外卖份量估算，不是餐厅公布数据", date: "2026-12-17", estimate: true },
];

export const CHAIN_ROWS: ChainRow[] = [...OFFICIAL, ...ESTIMATES];

export const NO_OFFICIAL_MACRO_BRANDS = ["肯德基", "瑞幸", "星巴克", "赛百味", "华莱士"] as const;

function kcalOf(row: ChainRow): number {
  if (row.estimate) return row.kcal || 0;
  return r0((row.kj || 0) / 4.184);
}

export function chainFoods(): Food[] {
  return CHAIN_ROWS.map((row) => {
    const name = row.estimate ? `${row.n}（估算）` : row.n;
    const py = namePinyin(name);
    return {
      n: name,
      k: kcalOf(row),
      p: row.p,
      c: row.c,
      f: row.f,
      g: 1,
      su: "份",
      u: `一份 · ${row.source} · ${row.date}`,
      t: `${row.brand} ${row.estimate ? "估算 外卖" : "官方"}`,
      py: py.full,
      ini: py.ini,
    };
  });
}

export function chainSummary(): { brand: string; count: number; official: number; estimate: number }[] {
  const map = new Map<string, { brand: string; count: number; official: number; estimate: number }>();
  for (const row of CHAIN_ROWS) {
    const cur = map.get(row.brand) || { brand: row.brand, count: 0, official: 0, estimate: 0 };
    cur.count += 1;
    if (row.estimate) cur.estimate += 1;
    else cur.official += 1;
    map.set(row.brand, cur);
  }
  return [...map.values()];
}

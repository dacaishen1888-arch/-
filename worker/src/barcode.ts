import { HttpError } from "./http";

export const GET_PER_MINUTE = 60;
export const POST_PER_HOUR = 20;

export type BarcodeRow = {
  code: string;
  name: string;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  servingG: number | null;
  basis: "100g";
};

type Stored = BarcodeRow & { userId: string };

function num(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function normalizeBarcode(raw: unknown): Omit<BarcodeRow, "code" | "basis"> & { basis: "100g" } {
  if (!raw || typeof raw !== "object") throw new HttpError(400, "请求格式不对");
  const body = raw as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 40) : "";
  if (name.length < 1) throw new HttpError(400, "请填写食物名称");
  const basis = body.basis === "serving" ? "serving" : "100g";
  let kcal = num(body.kcal);
  let protein = num(body.protein);
  let carbs = num(body.carbs);
  let fat = num(body.fat);
  let servingG = num(body.servingG);
  if (kcal == null || protein == null || carbs == null || fat == null) throw new HttpError(400, "请填写热量和三大营养素");
  if (kcal < 0 || protein < 0 || carbs < 0 || fat < 0) throw new HttpError(400, "营养不能是负数");
  if (basis === "serving") {
    if (!(servingG && servingG > 0 && servingG <= 2000)) throw new HttpError(400, "每份请填写克数");
    const scale = 100 / servingG;
    kcal *= scale;
    protein *= scale;
    carbs *= scale;
    fat *= scale;
  } else if (!(servingG && servingG > 0 && servingG <= 2000)) {
    servingG = null;
  }
  if (kcal > 1000 || protein > 100 || carbs > 100 || fat > 100) throw new HttpError(400, "每100g的营养超出了包装范围");
  if (!(kcal > 0) && !(protein > 0) && !(carbs > 0) && !(fat > 0)) throw new HttpError(400, "营养不能全是 0");
  return { name, kcal: round1(kcal), protein: round1(protein), carbs: round1(carbs), fat: round1(fat), servingG: servingG ? round1(servingG) : null, basis: "100g" };
}

async function countEvents(db: D1Database, kind: string, actor: string, since: number): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM barcode_events WHERE kind = ? AND actor = ? AND at > ?").bind(kind, actor, since).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

async function note(db: D1Database, kind: string, actor: string, now: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM barcode_events WHERE at < ?").bind(now - 2 * 60 * 60_000),
    db.prepare("INSERT INTO barcode_events (kind, actor, at) VALUES (?, ?, ?)").bind(kind, actor, now),
  ]);
}

function present(code: string, row: { name: string; kcal: number; protein: number; carbs: number; fat: number; serving_g: number | null }): BarcodeRow {
  return { code, name: row.name, kcal: row.kcal, protein: row.protein, carbs: row.carbs, fat: row.fat, servingG: row.serving_g, basis: "100g" };
}

export async function getBarcode(db: D1Database, code: string, ip: string, now: number): Promise<BarcodeRow> {
  if (await countEvents(db, "get", ip, now - 60_000) >= GET_PER_MINUTE) throw new HttpError(429, "查询太频繁，请稍后再试");
  await note(db, "get", ip, now);
  const row = await db.prepare("SELECT name, kcal, protein, carbs, fat, serving_g FROM barcodes WHERE code = ?").bind(code).first<{ name: string; kcal: number; protein: number; carbs: number; fat: number; serving_g: number | null }>();
  if (!row) throw new HttpError(404, "没有这条条码");
  return present(code, row);
}

export async function putBarcode(db: D1Database, userId: string, code: string, raw: unknown, now: number): Promise<BarcodeRow> {
  if (await countEvents(db, "post", userId, now - 60 * 60_000) >= POST_PER_HOUR) throw new HttpError(429, "每小时最多贡献 20 条");
  const food = normalizeBarcode(raw);
  const existing = await db.prepare("SELECT user_id FROM barcodes WHERE code = ?").bind(code).first<{ user_id: string }>();
  if (existing && existing.user_id !== userId) throw new HttpError(409, "已有这条条码");
  await note(db, "post", userId, now);
  await db.prepare(
    `INSERT INTO barcodes (code, name, kcal, protein, carbs, fat, serving_g, updated_at, user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(code) DO UPDATE SET
       name = excluded.name,
       kcal = excluded.kcal,
       protein = excluded.protein,
       carbs = excluded.carbs,
       fat = excluded.fat,
       serving_g = excluded.serving_g,
       updated_at = excluded.updated_at
     WHERE barcodes.user_id = excluded.user_id`,
  ).bind(code, food.name, food.kcal, food.protein, food.carbs, food.fat, food.servingG, now, userId).run();
  return { code, ...food };
}

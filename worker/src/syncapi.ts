import { HttpError } from "./http";
import { validSyncKey } from "./keys";

export const MAX_USER_BYTES = 2_000_000;
export const MAX_VALUE_BYTES = 200_000;
export const MAX_ITEMS = 50_000;
export const MAX_PUT_ITEMS = 1000;
const MIN_TS = 1_577_836_800_000;

export type SyncItem = { key: string; value: string | null; updatedAt: number; deleted: boolean };

type Existing = { updated_at: number; n: number };

export function parseSyncItem(raw: unknown, now: number): SyncItem {
  if (!raw || typeof raw !== "object") throw new HttpError(400, "请求格式不对");
  const item = raw as Record<string, unknown>;
  if (typeof item.key !== "string" || !validSyncKey(item.key)) throw new HttpError(400, "包含不能同步的数据");
  if (typeof item.updatedAt !== "number" || !Number.isInteger(item.updatedAt) || item.updatedAt < MIN_TS || item.updatedAt > now + 86_400_000) {
    throw new HttpError(400, "同步时间无效");
  }
  const deleted = item.deleted === true;
  if (!deleted && (typeof item.value !== "string" || item.value.length > MAX_VALUE_BYTES)) {
    throw new HttpError(item.value && typeof item.value === "string" && item.value.length > MAX_VALUE_BYTES ? 413 : 400, item.value && typeof item.value === "string" ? "单条数据过大" : "请求格式不对");
  }
  return { key: item.key, value: deleted ? null : String(item.value), updatedAt: item.updatedAt, deleted };
}

export async function putSync(db: D1Database, userId: string, items: SyncItem[]): Promise<number> {
  if (items.length > MAX_PUT_ITEMS) throw new HttpError(400, "一次同步的条目过多");
  const existingRows = await db.prepare("SELECT key, updated_at, LENGTH(COALESCE(value, '')) AS n FROM sync_items WHERE user_id = ?")
    .bind(userId)
    .all<{ key: string; updated_at: number; n: number }>();
  const existing = new Map<string, Existing>();
  let bytes = 0;
  for (const row of existingRows.results) {
    existing.set(row.key, { updated_at: row.updated_at, n: Number(row.n) || 0 });
    bytes += Number(row.n) || 0;
  }
  let count = existing.size;
  const winners: SyncItem[] = [];
  for (const item of items) {
    const old = existing.get(item.key);
    if (old && item.updatedAt < old.updated_at) continue;
    const nextLen = item.deleted || item.value == null ? 0 : item.value.length;
    if (!old) {
      bytes += nextLen;
      count += 1;
    } else {
      bytes += nextLen - old.n;
    }
    existing.set(item.key, { updated_at: item.updatedAt, n: nextLen });
    winners.push(item);
  }
  if (bytes > MAX_USER_BYTES || count > MAX_ITEMS) throw new HttpError(413, "云端数据超出上限");
  const stmts = winners.map((item) => db.prepare(
    `INSERT INTO sync_items (user_id, key, value, updated_at, deleted)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at,
       deleted = excluded.deleted
     WHERE excluded.updated_at >= sync_items.updated_at`,
  ).bind(userId, item.key, item.value, item.updatedAt, item.deleted ? 1 : 0));
  for (let i = 0; i < stmts.length; i += 40) await db.batch(stmts.slice(i, i + 40));
  return winners.length;
}

export async function getSync(db: D1Database, userId: string): Promise<SyncItem[]> {
  const rows = await db.prepare("SELECT key, value, updated_at, deleted FROM sync_items WHERE user_id = ?")
    .bind(userId)
    .all<{ key: string; value: string | null; updated_at: number; deleted: number }>();
  return rows.results.map((row) => ({
    key: row.key,
    value: row.deleted ? null : row.value,
    updatedAt: row.updated_at,
    deleted: row.deleted === 1,
  }));
}

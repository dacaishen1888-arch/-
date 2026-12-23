import { onLocalDataChanged } from "./syncBus";

export const API_BASE = "https://kcal-api.9527.pro";
export const SYNC_STATE_KEY = "ct_sync_v1";
export const SYNC_APPLY_EVENT = "ct-sync-apply";
export const SEP = "\u001f";

export const DOC_KEYS = [
  "fl_profile_v2", "fl_myfoods", "fl_tpl", "fl_tpl_def", "fl_supp_list", "fl_water_btns", "fl_week_plan",
  "fl_remind", "fl_remind_seen", "fl_day_targets", "fl_profile_v29", "fl_profile_v35", "fl_supp_whey_v46", "ct_barcodes_v47",
  "fl_goal_pace", "fl_adapt_undo", "fl_carb_rules",
] as const;
export const SPLIT_KEYS = ["fl_log", "fl_body", "fl_water", "fl_supp", "fl_day_kind", "fl_lifts"] as const;
export const TOP_KEYS = [...DOC_KEYS, ...SPLIT_KEYS];
const FLAGS = new Set(["fl_remind", "fl_profile_v29", "fl_profile_v35", "fl_supp_whey_v46"]);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type Queued = { key: string; value: string | null; updatedAt: number; deleted: boolean };
export type SyncStatus = {
  loggedIn: boolean;
  email: string | null;
  phase: "off" | "ok" | "pending" | "syncing" | "error";
  lastSyncAt: number | null;
  lastError: string | null;
  queued: number;
};
type Clock = { t: number; d: 0 | 1; v: string | null };
type Persisted = {
  token: string | null;
  refreshToken: string | null;
  accessExpiresAt: number | null;
  email: string | null;
  isAdmin: boolean;
  qwenLinked: boolean;
  qwenMemberType: string | null;
  qwenPaid: boolean;
  bootstrapped: boolean;
  unseenDocs: string[];
  lastSyncAt: number | null;
  lastError: string | null;
  soft: boolean;
  queue: Queued[];
  clocks: Record<string, Clock>;
};
export type AccountProfile = {
  isAdmin: boolean;
  qwenLinked: boolean;
  qwenMemberType: string | null;
  qwenPaid: boolean;
};
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function memoryStorage(init: Record<string, string> = {}): StorageLike {
  const data = new Map(Object.entries(init));
  return {
    getItem: (key) => data.has(key) ? data.get(key)! : null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

export function validSyncKey(key: string): boolean {
  if (!key || key.length > 80 || key.includes("fl_ai")) return false;
  if ((DOC_KEYS as readonly string[]).includes(key)) return true;
  const parts = key.split(SEP);
  const date = parts[1];
  if (!date || !DATE.test(date)) return false;
  if (parts[0] === "fl_log" || parts[0] === "fl_lifts") return parts.length === 3 && /^\d{1,20}$/.test(parts[2] || "");
  if (parts[0] === "fl_body" || parts[0] === "fl_water" || parts[0] === "fl_supp" || parts[0] === "fl_day_kind") return parts.length === 2;
  return false;
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((key) => obj[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`).join(",")}}`;
}

function parseJson(raw: string | null | undefined): unknown {
  if (raw == null || raw === "") return undefined;
  try { return JSON.parse(raw) as unknown; } catch { return undefined; }
}
function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function isDate(value: string): boolean {
  return DATE.test(value);
}
function entryId(id: unknown): string | null {
  if (typeof id === "number" && Number.isFinite(id) && id >= 0 && id < 1e16) {
    const n = Math.trunc(id);
    if (n >= 0) return String(n);
  }
  if (typeof id === "string" && /^\d{1,20}$/.test(id)) return id;
  return null;
}

/** 把整包 localStorage 拆成可按条合并的单元格。fl_ai 不在里面。 */
export function explode(raw: Record<string, string | null | undefined>): Map<string, string> {
  const out = new Map<string, string>();
  for (const key of DOC_KEYS) {
    const value = raw[key];
    if (value == null || value === "") continue;
    if (FLAGS.has(key)) {
      const flag = value.trim();
      if (flag === "0" || flag === "1") out.set(key, flag);
      continue;
    }
    const parsed = parseJson(value);
    if (parsed !== undefined) out.set(key, stableStringify(parsed));
  }
  for (const root of ["fl_log", "fl_lifts"] as const) {
    for (const [date, entries] of Object.entries(asRecord(parseJson(raw[root])))) {
      if (!isDate(date) || !Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (!entry || typeof entry !== "object") continue;
        const id = entryId((entry as { id?: unknown }).id);
        if (!id) continue;
        // 统一成整数 id，避免小数 id 同步时丢条，或 key/value 不一致。
        const normalized = { ...(entry as Record<string, unknown>), id: Number(id) };
        out.set(`${root}${SEP}${date}${SEP}${id}`, stableStringify(normalized));
      }
    }
  }
  for (const row of asArray(parseJson(raw.fl_body))) {
    if (!row || typeof row !== "object") continue;
    const date = (row as { date?: unknown }).date;
    if (typeof date === "string" && isDate(date)) out.set(`fl_body${SEP}${date}`, stableStringify(row));
  }
  for (const [date, amount] of Object.entries(asRecord(parseJson(raw.fl_water)))) {
    if (isDate(date) && typeof amount === "number" && Number.isFinite(amount)) out.set(`fl_water${SEP}${date}`, stableStringify(amount));
  }
  for (const [date, names] of Object.entries(asRecord(parseJson(raw.fl_supp)))) {
    if (isDate(date) && Array.isArray(names)) out.set(`fl_supp${SEP}${date}`, stableStringify(names));
  }
  for (const [date, kind] of Object.entries(asRecord(parseJson(raw.fl_day_kind)))) {
    if (isDate(date) && (kind === "train" || kind === "cardio" || kind === "rest")) out.set(`fl_day_kind${SEP}${date}`, stableStringify(kind));
  }
  return out;
}

export function topFromCells(key: string, cells: readonly Queued[]): string {
  if (key === "fl_log" || key === "fl_lifts") {
    const log: Record<string, unknown[]> = {};
    for (const cell of cells) {
      if (cell.deleted || cell.value == null || !cell.key.startsWith(`${key}${SEP}`)) continue;
      const date = cell.key.split(SEP)[1];
      const entry = parseJson(cell.value);
      if (!date || entry === undefined) continue;
      (log[date] ||= []).push(entry);
    }
    for (const date of Object.keys(log)) log[date].sort((a, b) => Number((a as { id?: number }).id) - Number((b as { id?: number }).id));
    return stableStringify(log);
  }
  if (key === "fl_body") {
    const rows: unknown[] = [];
    for (const cell of cells) {
      if (cell.deleted || cell.value == null || !cell.key.startsWith(`fl_body${SEP}`)) continue;
      const row = parseJson(cell.value);
      if (row !== undefined) rows.push(row);
    }
    rows.sort((a, b) => String((a as { date?: string }).date).localeCompare(String((b as { date?: string }).date)));
    return stableStringify(rows);
  }
  if (key === "fl_water" || key === "fl_supp" || key === "fl_day_kind") {
    const obj: Record<string, unknown> = {};
    for (const cell of cells) {
      if (cell.deleted || cell.value == null || !cell.key.startsWith(`${key}${SEP}`)) continue;
      const date = cell.key.split(SEP)[1];
      const value = parseJson(cell.value);
      if (date && value !== undefined) obj[date] = value;
    }
    return stableStringify(obj);
  }
  const cell = cells.find((item) => item.key === key && !item.deleted && item.value != null);
  return cell?.value ?? "";
}

export function canonicalTop(key: string, raw: string | null): string {
  const present = explode({ [key]: raw });
  const cells = [...present.entries()].map(([itemKey, value]) => ({ key: itemKey, value, updatedAt: 0, deleted: false }));
  return topFromCells(key, cells);
}

/** 同一键取较新的 updatedAt。时间相同保留 local，这样首次合并时本机刚盖上的时间不会被云端旧墓碑清掉。 */
export function mergeCells(local: readonly Queued[], remote: readonly Queued[]): Queued[] {
  const map = new Map<string, Queued>();
  for (const item of remote) map.set(item.key, { ...item });
  for (const item of local) {
    const current = map.get(item.key);
    if (!current || item.updatedAt >= current.updatedAt) map.set(item.key, { ...item });
  }
  return [...map.values()];
}

/** 首次同步/未与云端对过账的整包资料：云端已有时以云端为准，本机独有的仍保留上传。 */
export function isEmptyDocValue(value: string | null): boolean {
  if (value == null) return true;
  const parsed = parseJson(value);
  if (Array.isArray(parsed)) return parsed.length === 0;
  if (parsed && typeof parsed === "object") return Object.keys(parsed).length === 0;
  return false;
}

export function mergeWithRemotePriority(local: readonly Queued[], remote: readonly Queued[], remoteWins: (key: string, item: Queued) => boolean): Queued[] {
  const map = new Map<string, Queued>();
  for (const item of remote) map.set(item.key, { ...item });
  for (const item of local) {
    const current = map.get(item.key);
    if (!current) { map.set(item.key, { ...item }); continue; }
    // 本机整包是空的（{} / []）、云端有内容时，空包永远不盖云端，防止常规等整包资料被空默认值冲掉。
    if ((DOC_KEYS as readonly string[]).includes(item.key) && !item.deleted && isEmptyDocValue(item.value) && !current.deleted && !isEmptyDocValue(current.value)) continue;
    if (remoteWins(item.key, item)) continue;
    if (item.updatedAt >= current.updatedAt) map.set(item.key, { ...item });
  }
  return [...map.values()];
}

/** 记下还没有时钟、没和云端对过账的整包资料。清缓存后页面生成的默认值就在这类里，不能盖云端。 */
function noteUnseenDocs(state: Persisted, raw: Record<string, string | null>): void {
  const present = explode(raw);
  for (const key of DOC_KEYS) {
    if (present.has(key) && !state.clocks[key] && !state.unseenDocs.includes(key)) state.unseenDocs.push(key);
  }
}

export function formatSyncTime(ms: number): string {
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
}

function emptyState(): Persisted {
  return {
    token: null, refreshToken: null, accessExpiresAt: null, email: null, isAdmin: false,
    qwenLinked: false, qwenMemberType: null, qwenPaid: false,
    bootstrapped: false, unseenDocs: [], lastSyncAt: null, lastError: null, soft: false, queue: [], clocks: {},
  };
}

function loadState(storage: StorageLike): Persisted {
  const parsed = parseJson(storage.getItem(SYNC_STATE_KEY));
  const raw = asRecord(parsed);
  const clocks: Record<string, Clock> = {};
  for (const [key, value] of Object.entries(asRecord(raw.clocks))) {
    const clock = asRecord(value);
    if (!validSyncKey(key) || typeof clock.t !== "number") continue;
    clocks[key] = { t: clock.t, d: clock.d === 1 ? 1 : 0, v: typeof clock.v === "string" ? clock.v : null };
  }
  const queue = asArray(raw.queue).map(asQueued).filter((item): item is Queued => !!item);
  return {
    token: typeof raw.token === "string" ? raw.token : null,
    refreshToken: typeof raw.refreshToken === "string" ? raw.refreshToken : null,
    accessExpiresAt: typeof raw.accessExpiresAt === "number" ? raw.accessExpiresAt : null,
    email: typeof raw.email === "string" ? raw.email : null,
    isAdmin: raw.isAdmin === true,
    qwenLinked: raw.qwenLinked === true,
    qwenMemberType: typeof raw.qwenMemberType === "string" ? raw.qwenMemberType : null,
    qwenPaid: raw.qwenPaid === true,
    bootstrapped: raw.bootstrapped === true,
    unseenDocs: asArray(raw.unseenDocs).filter((key): key is string => typeof key === "string" && (DOC_KEYS as readonly string[]).includes(key)),
    lastSyncAt: typeof raw.lastSyncAt === "number" ? raw.lastSyncAt : null,
    lastError: typeof raw.lastError === "string" ? raw.lastError : null,
    soft: raw.soft === true,
    queue,
    clocks,
  };
}

function asQueued(value: unknown): Queued | null {
  const item = asRecord(value);
  if (typeof item.key !== "string" || !validSyncKey(item.key) || typeof item.updatedAt !== "number") return null;
  const deleted = item.deleted === true;
  return { key: item.key, value: deleted || typeof item.value !== "string" ? null : item.value, updatedAt: item.updatedAt, deleted };
}

function saveState(storage: StorageLike, state: Persisted): void {
  storage.setItem(SYNC_STATE_KEY, JSON.stringify(state));
}

function readRaw(storage: StorageLike): Record<string, string | null> {
  const raw: Record<string, string | null> = {};
  for (const key of TOP_KEYS) raw[key] = storage.getItem(key);
  return raw;
}

export const EXPLICIT_DEL_KEY = "ct_explicit_del_v1";

function readExplicit(storage: StorageLike): Set<string> {
  const parsed = parseJson(storage.getItem(EXPLICIT_DEL_KEY));
  const out = new Set<string>();
  if (!Array.isArray(parsed)) return out;
  for (const key of parsed) if (typeof key === "string" && validSyncKey(key)) out.add(key);
  return out;
}

function writeExplicit(storage: StorageLike, keys: Set<string>): void {
  if (!keys.size) storage.removeItem(EXPLICIT_DEL_KEY);
  else storage.setItem(EXPLICIT_DEL_KEY, JSON.stringify([...keys]));
}

function entrySyncKey(root: "fl_log" | "fl_lifts", date: string, id: unknown): string | null {
  const nid = entryId(id);
  if (!nid || !DATE.test(date)) return null;
  return `${root}${SEP}${date}${SEP}${nid}`;
}

function storageOf(storage?: StorageLike): StorageLike | null {
  return storage ?? (typeof localStorage === "undefined" ? null : localStorage);
}

function noteEntries(root: "fl_log" | "fl_lifts", date: string, ids: readonly unknown[], deleted: boolean, storage?: StorageLike): void {
  const store = storageOf(storage);
  if (!store) return;
  const keys = readExplicit(store);
  for (const id of ids) {
    const key = entrySyncKey(root, date, id);
    if (!key) continue;
    if (deleted) keys.add(key);
    else keys.delete(key);
  }
  // 先记下亲手删除，再改饮食/训练包。这样同步若正好跑在 React 落盘之前，也不会把标记清掉。
  writeExplicit(store, keys);
  if (deleted) forgetStoredEntries(root, date, ids, store);
}

function forgetStoredEntries(root: "fl_log" | "fl_lifts", date: string, ids: readonly unknown[], storage: StorageLike): void {
  if (!DATE.test(date)) return;
  const parsed = parseJson(storage.getItem(root));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
  const record = parsed as Record<string, unknown>;
  const day = record[date];
  if (!Array.isArray(day)) return;
  const drop = new Set<string>();
  for (const id of ids) {
    const nid = entryId(id);
    if (nid) drop.add(nid);
  }
  if (!drop.size) return;
  const nextDay = day.filter((entry) => {
    if (!entry || typeof entry !== "object") return true;
    const nid = entryId((entry as { id?: unknown }).id);
    return !nid || !drop.has(nid);
  });
  if (nextDay.length === day.length) return;
  storage.setItem(root, JSON.stringify({ ...record, [date]: nextDay }));
}

function restoreStoredEntries(root: "fl_log" | "fl_lifts", date: string, entries: readonly { id?: unknown }[], storage: StorageLike): void {
  if (!DATE.test(date)) return;
  const parsed = parseJson(storage.getItem(root));
  const record = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? { ...(parsed as Record<string, unknown>) } : {};
  const day = Array.isArray(record[date]) ? [...(record[date] as unknown[])] : [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const nid = entryId(entry.id);
    if (!nid) continue;
    const idx = day.findIndex((item) => !!item && typeof item === "object" && entryId((item as { id?: unknown }).id) === nid);
    if (idx >= 0) day[idx] = entry;
    else day.push(entry);
  }
  record[date] = day;
  storage.setItem(root, JSON.stringify(record));
}

function reviveClocks(root: "fl_log" | "fl_lifts", date: string, ids: readonly unknown[], storage: StorageLike): void {
  const present = explode(readRaw(storage));
  const state = loadState(storage);
  const now = Date.now();
  let changed = false;
  for (const id of ids) {
    const key = entrySyncKey(root, date, id);
    if (!key) continue;
    const value = present.get(key);
    if (!value) continue;
    const stamp = Math.max(state.clocks[key]?.t ?? 0, now);
    state.queue = upsert(state.queue, { key, value, updatedAt: stamp, deleted: false });
    state.clocks[key] = { t: stamp, d: 0, v: value };
    changed = true;
  }
  if (changed) saveState(storage, state);
}

/** 用户亲手删掉的饮食记录。同步时只有这些缺失才会写成删除，避免部分丢失被当成删除。 */
export function noteLogEntriesDeleted(date: string, ids: readonly unknown[], storage?: StorageLike): void {
  noteEntries("fl_log", date, ids, true, storage);
}

export function noteLogEntriesRestored(date: string, ids: readonly unknown[], storage?: StorageLike): void {
  noteEntries("fl_log", date, ids, false, storage);
}

/** 撤销删除：写回本地记录，并取消还没盖过云端的墓碑，避免这一轮同步把刚撤销的条目再抹掉。 */
export function restoreLogEntries(date: string, entries: readonly { id?: unknown }[], storage?: StorageLike): void {
  const store = storageOf(storage);
  if (!store) return;
  restoreStoredEntries("fl_log", date, entries, store);
  noteLogEntriesRestored(date, entries.map((entry) => entry.id), store);
  reviveClocks("fl_log", date, entries.map((entry) => entry.id), store);
}

export function noteLiftEntriesDeleted(date: string, ids: readonly unknown[], storage?: StorageLike): void {
  noteEntries("fl_lifts", date, ids, true, storage);
}

function captureInto(state: Persisted, raw: Record<string, string | null>, now: number, storage: StorageLike): void {
  const present = explode(raw);
  const explicit = readExplicit(storage);
  const seen = new Set<string>();
  for (const [key, value] of present) {
    // 亲手删掉的条目又出现在本地包里（旧快照写回），按删除处理，绝不复活。
    if (explicit.has(key)) {
      const parts = key.split(SEP);
      if (parts[0] === "fl_log" || parts[0] === "fl_lifts") forgetStoredEntries(parts[0], parts[1], [parts[2]], storage);
      continue;
    }
    seen.add(key);
    const clock = state.clocks[key];
    if (clock && clock.d === 0 && clock.v === value) continue;
    state.queue = upsert(state.queue, { key, value, updatedAt: now, deleted: false });
    state.clocks[key] = { t: now, d: 0, v: value };
  }
  // 本地整包丢失（null）或拆不出任何条目，但时钟里还有活着的分片时，禁止批量写墓碑。
  // 否则一次空 localStorage / 损坏的 fl_log 会把云端历史全删掉。
  const protect = new Set<string>();
  for (const root of SPLIT_KEYS) {
    const prefix = `${root}${SEP}`;
    const liveClocks = Object.entries(state.clocks).filter(([key, clock]) => key.startsWith(prefix) && clock.d === 0).length;
    const livePresent = [...seen].filter((key) => key.startsWith(prefix)).length;
    // 饮食/训练整包拆不出条目时才防批量墓碑；日子类型/体测/饮水/补剂删掉最后一条是正常操作，
    // 若也挡住墓碑，云端旧值会把刚切回的高碳又写回低碳。
    const entryRoot = root === "fl_log" || root === "fl_lifts";
    if (liveClocks > 0 && (raw[root] == null || (entryRoot && livePresent === 0))) protect.add(root);
  }
  let explicitChanged = false;
  for (const [key, clock] of Object.entries(state.clocks)) {
    if (seen.has(key) || clock.d === 1) continue;
    const root = key.split(SEP)[0];
    const entryRoot = root === "fl_log" || root === "fl_lifts";
    // 整包为空时 protect 会挡住批量墓碑。用户亲手删掉的最后几条仍要放行，否则删不掉，还会被时钟写回。
    if (protect.has(root) && !(entryRoot && explicit.has(key))) continue;
    // 饮食和训练记录：本地少了不等于用户删除。没有亲手删除的标记时，保留时钟，随后从同步结果写回。
    if (entryRoot && !explicit.has(key)) continue;
    const stamp = Math.max(clock.t, now);
    state.queue = upsert(state.queue, { key, value: null, updatedAt: stamp, deleted: true });
    state.clocks[key] = { t: stamp, d: 1, v: null };
  }
  for (const key of [...explicit]) {
    if (state.clocks[key]) continue;
    const root = key.split(SEP)[0];
    if (root !== "fl_log" && root !== "fl_lifts") continue;
    state.queue = upsert(state.queue, { key, value: null, updatedAt: now, deleted: true });
    state.clocks[key] = { t: now, d: 1, v: null };
  }
  if (explicitChanged) writeExplicit(storage, explicit);
}

function tombstoneExplicit(cells: readonly Queued[], storage: StorageLike, now: number): Queued[] {
  const explicit = readExplicit(storage);
  if (!explicit.size) return cells.map((item) => ({ ...item }));
  const map = new Map(cells.map((item) => [item.key, { ...item }]));
  let changed = false;
  for (const key of explicit) {
    const root = key.split(SEP)[0];
    if (root !== "fl_log" && root !== "fl_lifts") continue;
    const current = map.get(key);
    if (!current) continue;
    if (!current.deleted) {
      const stamp = Math.max(current.updatedAt, now);
      map.set(key, { key, value: null, updatedAt: stamp, deleted: true });
    }
    explicit.delete(key);
    changed = true;
  }
  if (changed) writeExplicit(storage, explicit);
  return [...map.values()];
}

function upsert(queue: Queued[], item: Queued): Queued[] {
  return [...queue.filter((queued) => queued.key !== item.key), item];
}

function cellsFromClocks(clocks: Record<string, Clock>): Queued[] {
  return Object.entries(clocks).map(([key, clock]) => ({ key, value: clock.d ? null : clock.v, updatedAt: clock.t, deleted: clock.d === 1 }));
}

function clocksFrom(cells: readonly Queued[]): Record<string, Clock> {
  const clocks: Record<string, Clock> = {};
  for (const cell of cells) clocks[cell.key] = { t: cell.updatedAt, d: cell.deleted ? 1 : 0, v: cell.deleted ? null : cell.value };
  return clocks;
}

function writeSnapshot(storage: StorageLike, cells: readonly Queued[], raw: Record<string, string | null>): Record<string, string | null> | null {
  const patch: Record<string, string | null> = {};
  let changed = false;
  for (const key of TOP_KEYS) {
    const next = topFromCells(key, cells);
    if (canonicalTop(key, raw[key]) === next) continue;
    if (next === "") storage.removeItem(key);
    else storage.setItem(key, next);
    patch[key] = next === "" ? null : next;
    changed = true;
  }
  return changed ? patch : null;
}

function needsPush(merged: readonly Queued[], remote: Map<string, Queued>): Queued[] {
  const out: Queued[] = [];
  for (const item of merged) {
    const current = remote.get(item.key);
    if (!current) {
      if (!item.deleted) out.push(item);
      continue;
    }
    if (item.updatedAt > current.updatedAt || (item.updatedAt === current.updatedAt && (item.deleted !== current.deleted || item.value !== current.value))) out.push(item);
  }
  return out;
}

class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export type EngineOptions = {
  storage: StorageLike;
  fetchImpl?: typeof fetch;
  now?: () => number;
  online?: () => boolean;
  onApply?: (patch: Record<string, string | null>) => void;
};

export class SyncEngine {
  private timer = 0;
  private flying: Promise<void> | null = null;
  private again = false;
  private syncing = false;
  private subs = new Set<(status: SyncStatus) => void>();
  constructor(private opts: EngineOptions) {}

  private storage() { return this.opts.storage; }
  private now() { return this.opts.now ? this.opts.now() : Date.now(); }
  private online() { return this.opts.online ? this.opts.online() : typeof navigator === "undefined" || navigator.onLine !== false; }
  private fetchImpl() { return this.opts.fetchImpl ?? fetch; }

  private signedIn(state: Persisted): boolean {
    return !!(state.token || state.refreshToken);
  }

  status(): SyncStatus {
    const state = loadState(this.storage());
    const loggedIn = this.signedIn(state);
    let phase: SyncStatus["phase"] = "off";
    if (loggedIn) {
      if (this.syncing) phase = "syncing";
      else if (state.lastError && !state.soft) phase = "error";
      else if (state.queue.length > 0 || !this.online()) phase = "pending";
      else phase = "ok";
    }
    return {
      loggedIn,
      email: loggedIn ? state.email : null,
      phase,
      lastSyncAt: state.lastSyncAt,
      lastError: state.lastError,
      queued: state.queue.length,
    };
  }

  subscribe(fn: (status: SyncStatus) => void): () => void {
    this.subs.add(fn);
    fn(this.status());
    return () => this.subs.delete(fn);
  }

  profile(): AccountProfile {
    const state = loadState(this.storage());
    const loggedIn = this.signedIn(state);
    return {
      isAdmin: loggedIn && state.isAdmin,
      qwenLinked: loggedIn && state.qwenLinked,
      qwenMemberType: loggedIn ? state.qwenMemberType : null,
      qwenPaid: loggedIn && state.qwenPaid,
    };
  }

  private emit() { const status = this.status(); for (const fn of this.subs) fn(status); }

  schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = 0; void this.sync(); }, 1500) as unknown as number;
  }

  cancelSchedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = 0;
  }

  sync(): Promise<void> {
    if (this.flying) { this.again = true; return this.flying; }
    const run = async () => {
      let n = 0;
      do { this.again = false; await this.once(); n += 1; } while (this.again && n < 3);
    };
    this.flying = run().finally(() => { this.flying = null; });
    return this.flying;
  }

  async sendCode(email: string): Promise<void> {
    await this.request("/auth/send", { method: "POST", body: { email } });
  }

  async login(email: string, code: string): Promise<void> {
    const json = await this.request("/auth/verify", { method: "POST", body: { email, code } });
    const state = loadState(this.storage());
    const nextEmail = String(json.email || email).trim().toLowerCase();
    if (state.email && state.email !== nextEmail) {
      state.clocks = {};
      state.queue = [];
      state.bootstrapped = false;
      state.unseenDocs = [];
    }
    state.token = String(json.token || "");
    state.refreshToken = typeof json.refreshToken === "string" ? json.refreshToken : null;
    state.accessExpiresAt = typeof json.expiresAt === "number" ? json.expiresAt : null;
    state.email = nextEmail;
    state.isAdmin = json.isAdmin === true;
    state.qwenLinked = false;
    state.qwenMemberType = null;
    state.qwenPaid = false;
    state.lastError = null;
    state.soft = false;
    if (!state.token) throw new ApiError("登录失败", 500);
    saveState(this.storage(), state);
    this.emit();
    await this.sync();
  }

  async logout(): Promise<void> {
    const token = loadState(this.storage()).token;
    if (token) { try { await this.request("/auth/logout", { method: "POST", token, body: {} }); } catch { /* 本地照样退出 */ } }
    const state = loadState(this.storage());
    state.token = null;
    state.refreshToken = null;
    state.accessExpiresAt = null;
    state.isAdmin = false;
    state.qwenLinked = false;
    state.qwenMemberType = null;
    state.qwenPaid = false;
    state.lastError = null;
    state.soft = false;
    saveState(this.storage(), state);
    this.emit();
  }

  noteQwen(linked: boolean, memberType: string | null, paid: boolean): void {
    const state = loadState(this.storage());
    state.qwenLinked = linked;
    state.qwenMemberType = memberType;
    state.qwenPaid = paid;
    saveState(this.storage(), state);
    this.emit();
  }

  async refreshProfile(): Promise<void> {
    const state = loadState(this.storage());
    if (!this.signedIn(state)) return;
    const json = await this.request("/me", { method: "GET", token: state.token || "refresh" });
    this.applyProfile(json);
  }

  async authed(path: string, body?: unknown, method = "POST"): Promise<Record<string, unknown>> {
    const state = loadState(this.storage());
    if (!this.signedIn(state)) throw new ApiError("请先登录", 401);
    return this.request(path, { method, token: state.token || "refresh", body });
  }

  async deleteAccount(): Promise<void> {
    const token = loadState(this.storage()).token;
    if (!token) return;
    await this.request("/account", { method: "DELETE", token });
    saveState(this.storage(), emptyState());
    this.emit();
  }

  private async once(): Promise<void> {
    let state = loadState(this.storage());
    if (!this.signedIn(state) && !state.bootstrapped) return;
    // 未完成过一次拉取合并、或本地时钟已被清掉，都按首次同步处理：
    // 先拉云端再合并，绝不先把本地刚生成的默认整包资料推上去盖掉云端头像昵称。
    const firstSync = this.signedIn(state) && (!state.bootstrapped || Object.keys(state.clocks).length === 0);
    if (firstSync) state.bootstrapped = false;
    let raw = readRaw(this.storage());
    noteUnseenDocs(state, raw);
    captureInto(state, raw, this.now(), this.storage());
    saveState(this.storage(), state);
    if (!this.signedIn(state)) { this.emit(); return; }
    if (!this.online()) {
      state.lastError = "网络不可用，更改会在联网后同步";
      state.soft = true;
      saveState(this.storage(), state);
      this.emit();
      return;
    }
    if (!(await this.ensureAccess(false))) {
      this.emit();
      return;
    }
    state = loadState(this.storage());
    const token = state.token;
    if (!token) { this.emit(); return; }
    this.syncing = true;
    this.emit();
    try {
      const remote = await this.get(token);
      state = loadState(this.storage());
      // 拉取期间本机可能又记了饮食/训练或亲手删了条目，合并前再抓一次本地。
      raw = readRaw(this.storage());
      noteUnseenDocs(state, raw);
      captureInto(state, raw, this.now(), this.storage());
      const unseen = new Set(state.unseenDocs);
      const localCells = tombstoneExplicit(cellsFromClocks(state.clocks), this.storage(), this.now());
      const merged = mergeWithRemotePriority(localCells, remote, (key, item) => {
        // 亲手删除的饮食/训练条目即使首次同步也以删除为准，不能被云端副本盖回来。
        const explicitTombstone = item.deleted && (key.startsWith(`fl_log${SEP}`) || key.startsWith(`fl_lifts${SEP}`));
        if (explicitTombstone) return false;
        return firstSync || unseen.has(key);
      });
      const patch = writeSnapshot(this.storage(), merged, readRaw(this.storage()));
      state.clocks = clocksFrom(merged);
      state.bootstrapped = true;
      state.unseenDocs = [];
      state.lastSyncAt = this.now();
      state.lastError = null;
      state.soft = false;
      state.queue = needsPush(merged, new Map(remote.map((item) => [item.key, item])));
      saveState(this.storage(), state);
      // 同步成功后把本地已落盘的全部资料交给界面刷新，不只饮食记录：
      // 存储里已经是云端头像昵称、但界面还停在默认值时，writeSnapshot 认为没变化，不会发 patch。
      const applied: Record<string, string | null> = { ...(patch || {}) };
      // 只补发资料整包（头像昵称可能已在存储里、界面还是默认值）。
      // 其余键若本次同步没改动存储，就不能拿存储快照覆盖界面上更新的编辑，
      // 否则刚删掉/改小的食物会被旧快照写回，圆环数值不减少。
      const storedProfile = this.storage().getItem("fl_profile_v2");
      if (storedProfile != null) applied.fl_profile_v2 = storedProfile;
      if (Object.keys(applied).length) this.opts.onApply?.(applied);
      if (state.queue.length) {
        const more = state.queue.map((item) => ({ ...item }));
        await this.put(token, more);
        const after = loadState(this.storage());
        const sentMore = new Map(more.map((item) => [item.key, item.updatedAt]));
        after.queue = after.queue.filter((item) => (sentMore.get(item.key) ?? -1) < item.updatedAt);
        after.lastError = null;
        after.soft = false;
        saveState(this.storage(), after);
      }
      try { await this.refreshProfile(); } catch { /* 资料刷新失败不影响已经同步的记录 */ }
    } catch (error) {
      const current = loadState(this.storage());
      const status = error instanceof ApiError ? error.status : 0;
      if (status === 401) {
        current.token = null;
        current.refreshToken = null;
        current.accessExpiresAt = null;
        current.isAdmin = false;
        current.qwenLinked = false;
        current.qwenMemberType = null;
        current.qwenPaid = false;
        current.lastError = "登录已失效，请重新登录";
        current.soft = false;
      } else if (status === 0) {
        current.lastError = "网络不可用，更改会在联网后同步";
        current.soft = true;
      } else {
        current.lastError = error instanceof Error && error.message ? error.message : "同步失败，稍后再试";
        current.soft = false;
      }
      saveState(this.storage(), current);
    } finally {
      this.syncing = false;
      this.emit();
    }
  }

  private async put(token: string, items: Queued[]): Promise<void> {
    for (let i = 0; i < items.length; i += 400) await this.request("/sync", { method: "PUT", token, body: { items: items.slice(i, i + 400) } });
  }

  private async get(token: string): Promise<Queued[]> {
    const json = await this.request("/sync", { method: "GET", token });
    return asArray(json.items).map(asQueued).filter((item): item is Queued => !!item);
  }

  private refreshing: Promise<boolean> | null = null;

  private async ensureAccess(force: boolean): Promise<boolean> {
    const state = loadState(this.storage());
    const hasRefresh = !!state.refreshToken;
    const fresh = !!state.token && typeof state.accessExpiresAt === "number" && state.accessExpiresAt > this.now() + 30_000;
    if (!force && (fresh || (!hasRefresh && !!state.token))) return true;
    if (!hasRefresh) return !force && !!state.token;
    if (!this.online()) return !!state.token;
    if (!this.refreshing) {
      const refreshToken = state.refreshToken || "";
      this.refreshing = this.doRefresh(refreshToken).finally(() => { this.refreshing = null; });
    }
    return this.refreshing;
  }

  private async doRefresh(refreshToken: string): Promise<boolean> {
    try {
      const json = await this.requestRaw("/auth/refresh", { method: "POST", body: { refreshToken } });
      const state = loadState(this.storage());
      state.token = String(json.token || "");
      state.refreshToken = typeof json.refreshToken === "string" ? json.refreshToken : refreshToken;
      state.accessExpiresAt = typeof json.expiresAt === "number" ? json.expiresAt : this.now() + 12 * 60 * 60 * 1000;
      if (typeof json.email === "string" && json.email) state.email = json.email;
      state.isAdmin = json.isAdmin === true;
      state.lastError = null;
      if (!state.token) return false;
      saveState(this.storage(), state);
      this.emit();
      return true;
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        const state = loadState(this.storage());
        state.token = null;
        state.refreshToken = null;
        state.accessExpiresAt = null;
        state.isAdmin = false;
        state.qwenLinked = false;
        state.lastError = "登录已失效，请重新登录";
        state.soft = false;
        saveState(this.storage(), state);
        this.emit();
        return false;
      }
      return !!loadState(this.storage()).token;
    }
  }

  private applyProfile(json: Record<string, unknown>): void {
    const state = loadState(this.storage());
    if (!this.signedIn(state)) return;
    if (typeof json.email === "string" && json.email) state.email = json.email;
    if (typeof json.isAdmin === "boolean") state.isAdmin = json.isAdmin;
    const qwen = asRecord(json.qwen);
    if (typeof qwen.linked === "boolean") state.qwenLinked = qwen.linked;
    state.qwenMemberType = typeof qwen.memberType === "string" ? qwen.memberType : null;
    state.qwenPaid = qwen.paid === true;
    saveState(this.storage(), state);
    this.emit();
  }

  private async request(path: string, opts: { method: string; token?: string; body?: unknown; retried?: boolean }): Promise<Record<string, unknown>> {
    let token = opts.token;
    if (token && !opts.retried) {
      await this.ensureAccess(false);
      token = loadState(this.storage()).token || undefined;
      if (!token) throw new ApiError("登录已失效，请重新登录", 401);
    }
    try {
      return await this.requestRaw(path, { ...opts, token });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401 && opts.token && !opts.retried) {
        const ok = await this.ensureAccess(true);
        const next = loadState(this.storage()).token;
        if (ok && next) return this.request(path, { ...opts, token: next, retried: true });
      }
      throw error;
    }
  }

  private async requestRaw(path: string, opts: { method: string; token?: string; body?: unknown }): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.fetchImpl()(`${API_BASE}${path}`, {
        method: opts.method,
        headers: {
          ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
          ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
    } catch {
      throw new ApiError("网络不可用，更改会在联网后同步", 0);
    }
    let json: Record<string, unknown> = {};
    try { json = asRecord(await response.json()); } catch { json = {}; }
    if (!response.ok) throw new ApiError(typeof json.error === "string" ? json.error : "同步失败，稍后再试", response.status);
    return json;
  }
}

export function createSyncEngine(opts: EngineOptions): SyncEngine {
  return new SyncEngine(opts);
}

let shared: SyncEngine | null = null;

export function getEngine(): SyncEngine {
  if (!shared) {
    shared = createSyncEngine({
      storage: {
        getItem: (key) => localStorage.getItem(key),
        setItem: (key, value) => localStorage.setItem(key, value),
        removeItem: (key) => localStorage.removeItem(key),
      },
      onApply(patch) {
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SYNC_APPLY_EVENT, { detail: patch }));
      },
    });
  }
  return shared;
}

export function syncSendCode(email: string) { return getEngine().sendCode(email); }
export function syncLogin(email: string, code: string) { return getEngine().login(email, code); }
export function syncLogout() { return getEngine().logout(); }
export function syncDeleteAccount() { return getEngine().deleteAccount(); }
export function syncNow() { return getEngine().sync(); }
export function subscribeSync(fn: (status: SyncStatus) => void) { return getEngine().subscribe(fn); }

export function installCloudSync(): () => void {
  const engine = getEngine();
  const off = onLocalDataChanged(() => engine.schedule());
  const onVis = () => { if (document.visibilityState === "visible") void engine.sync(); };
  const onOn = () => { void engine.sync(); };
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("online", onOn);
  // 等本轮迁移和首次 save 落盘后再同步，避免把迁移前的资料传上去。
  const start = window.setTimeout(() => { void engine.sync(); }, 0);
  return () => {
    off();
    window.clearTimeout(start);
    engine.cancelSchedule();
    document.removeEventListener("visibilitychange", onVis);
    window.removeEventListener("online", onOn);
  };
}

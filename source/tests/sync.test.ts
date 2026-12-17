import { describe, expect, it } from "vitest";
import { API_BASE, SEP, canonicalTop, createSyncEngine, explode, memoryStorage, mergeCells, stableStringify, topFromCells, validSyncKey, type Queued, type StorageLike } from "../src/sync";

function entry(id: number, name: string) {
  return { id, meal: "午餐", name, grams: 100, k: 116, p: 2.6, c: 25.9, f: 0.3 };
}

function readIds(storage: StorageLike): number[] {
  const log = JSON.parse(storage.getItem("fl_log") || "{}") as Record<string, { id: number }[]>;
  return Object.values(log).flat().map((item) => item.id).sort((a, b) => a - b);
}

describe("sync merge", () => {
  it("points the app at the custom domain and never syncs the zhipu key", () => {
    expect(API_BASE).toBe("https://kcal-api.9527.pro");
    expect(validSyncKey("fl_ai")).toBe(false);
    expect([...explode({ fl_ai: "{\"key\":\"secret\"}", fl_remind: "0" }).keys()]).toEqual(["fl_remind"]);
    const raw = JSON.stringify({ "2026-12-02": [entry(9, "苹果")], "2026-12-01": [entry(3, "米饭"), entry(1, "鸡蛋")] });
    const canon = canonicalTop("fl_log", raw);
    expect(canonicalTop("fl_log", canon)).toBe(canon);
    expect(canon).toContain("苹果");
    expect(canon.indexOf("鸡蛋")).toBeLessThan(canon.indexOf("米饭"));
  });

  it("unions both sides and lets the newer tombstone remove one entry", () => {
    const rice = { key: `fl_log${SEP}2026-12-01${SEP}1`, value: stableStringify(entry(1, "米饭")), updatedAt: 30, deleted: false };
    const remote: Queued[] = [
      { key: `fl_body${SEP}2026-12-02`, value: stableStringify({ date: "2026-12-02", w: 79, waist: 89 }), updatedAt: 12, deleted: false },
      { key: rice.key, value: null, updatedAt: 20, deleted: true },
      { key: `fl_log${SEP}2026-12-01${SEP}2`, value: stableStringify(entry(2, "鸡胸")), updatedAt: 11, deleted: false },
    ];
    const local: Queued[] = [
      rice,
      { key: `fl_body${SEP}2026-12-01`, value: stableStringify({ date: "2026-12-01", w: 80, waist: 90 }), updatedAt: 10, deleted: false },
    ];
    const merged = mergeCells(local, remote);
    const log = JSON.parse(topFromCells("fl_log", merged)) as Record<string, { id: number }[]>;
    expect(log["2026-12-01"].map((item) => item.id)).toEqual([1, 2]);
    const body = JSON.parse(topFromCells("fl_body", merged)) as { date: string }[];
    expect(body.map((item) => item.date)).toEqual(["2026-12-01", "2026-12-02"]);
    const removed = mergeCells(
      [{ key: rice.key, value: rice.value, updatedAt: 10, deleted: false }],
      [{ key: rice.key, value: null, updatedAt: 40, deleted: true }],
    );
    expect(topFromCells("fl_log", removed)).toBe("{}");
  });

  it("keeps records from both devices, honors a delete, and flushes the offline queue", async () => {
    let now = 1_700_000_000_000;
    let online = true;
    const items = new Map<string, Queued>();
    const fetchImpl: typeof fetch = async (input, init) => {
      if (!String(input).endsWith("/sync")) return new Response("no", { status: 404 });
      if ((init?.method ?? "GET") === "PUT") {
        const body = JSON.parse(String(init?.body)) as { items: Queued[] };
        for (const item of body.items) {
          const current = items.get(item.key);
          if (!current || item.updatedAt >= current.updatedAt) items.set(item.key, { ...item });
        }
        return Response.json({ ok: true });
      }
      return Response.json({ items: [...items.values()], serverTime: now });
    };
    const session = { token: "a".repeat(64), email: "a@b.cn", bootstrapped: false, lastSyncAt: null, lastError: null, soft: false, queue: [], clocks: {} };
    const A = memoryStorage({ fl_log: JSON.stringify({ "2026-12-01": [entry(1, "米饭")] }), ct_sync_v1: JSON.stringify(session) });
    const B = memoryStorage({ fl_log: JSON.stringify({ "2026-12-01": [entry(2, "鸡胸")] }), ct_sync_v1: JSON.stringify(session) });
    const engine = (storage: StorageLike) => createSyncEngine({ storage, fetchImpl, now: () => now, online: () => online });
    const a = engine(A);
    const b = engine(B);
    await a.sync();
    await b.sync();
    await a.sync();
    expect(readIds(A)).toEqual([1, 2]);
    expect(readIds(B)).toEqual([1, 2]);

    now += 5000;
    const left = JSON.parse(A.getItem("fl_log") || "{}") as Record<string, { id: number }[]>;
    left["2026-12-01"] = left["2026-12-01"].filter((item) => item.id !== 1);
    A.setItem("fl_log", JSON.stringify(left));
    await a.sync();
    await b.sync();
    expect(readIds(A)).toEqual([2]);
    expect(readIds(B)).toEqual([2]);

    now += 5000;
    online = false;
    const more = JSON.parse(B.getItem("fl_log") || "{}") as Record<string, ReturnType<typeof entry>[]>;
    more["2026-12-01"].push(entry(3, "西兰花"));
    B.setItem("fl_log", JSON.stringify(more));
    await b.sync();
    expect(b.status().queued).toBeGreaterThan(0);
    expect(b.status().lastError).toContain("网络不可用");
    expect([...items.values()].some((item) => item.value?.includes("西兰花"))).toBe(false);
    online = true;
    const resumed = engine(B);
    await resumed.sync();
    await a.sync();
    expect(readIds(A)).toEqual([2, 3]);
    expect(readIds(B)).toEqual([2, 3]);
    expect(resumed.status().queued).toBe(0);
  });
});

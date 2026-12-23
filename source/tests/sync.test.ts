import { describe, expect, it } from "vitest";
import { API_BASE, EXPLICIT_DEL_KEY, SEP, canonicalTop, createSyncEngine, explode, memoryStorage, mergeCells, mergeWithRemotePriority, noteLiftEntriesDeleted, noteLogEntriesDeleted, restoreLogEntries, stableStringify, topFromCells, validSyncKey, type Queued, type StorageLike } from "../src/sync";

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
    noteLogEntriesDeleted("2026-12-01", [1], A);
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

  it("uploads existing local records on first login and still records offline", async () => {
    let now = 1_700_000_000_000;
    let online = true;
    const items = new Map<string, Queued>();
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/auth/verify")) return Response.json({ token: "b".repeat(64), refreshToken: "c".repeat(64), expiresAt: now + 3_600_000, email: "a@b.cn", isAdmin: false });
      if (url.endsWith("/me")) return Response.json({ email: "a@b.cn", isAdmin: false, qwen: { linked: false, memberType: null, paid: false } });
      if (!url.endsWith("/sync")) return new Response("no", { status: 404 });
      if ((init?.method ?? "GET") === "PUT") {
        const body = JSON.parse(String(init?.body)) as { items: Queued[] };
        for (const item of body.items) items.set(item.key, { ...item });
        return Response.json({ ok: true });
      }
      return Response.json({ items: [...items.values()], serverTime: now });
    };
    const storage = memoryStorage({ fl_log: JSON.stringify({ "2026-12-01": [entry(1, "米饭")] }) });
    const engine = createSyncEngine({ storage, fetchImpl, now: () => now, online: () => online });
    await engine.login("a@b.cn", "123456");
    expect([...items.values()].some((item) => item.value?.includes("米饭"))).toBe(true);
    expect(engine.status().loggedIn).toBe(true);
    online = false;
    now += 5000;
    const log = JSON.parse(storage.getItem("fl_log") || "{}") as Record<string, ReturnType<typeof entry>[]>;
    log["2026-12-01"].push(entry(4, "西兰花"));
    storage.setItem("fl_log", JSON.stringify(log));
    await engine.sync();
    expect(engine.status().loggedIn).toBe(true);
    expect(engine.status().lastError).toContain("网络不可用");
    expect([...items.values()].some((item) => item.value?.includes("西兰花"))).toBe(false);
  });

  it("refreshes an expired access token before the next sync", async () => {
    let used = "";
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/auth/refresh")) return Response.json({ token: "d".repeat(64), refreshToken: "e".repeat(64), expiresAt: Date.now() + 3_600_000, email: "a@b.cn", isAdmin: true });
      if (url.endsWith("/me")) return Response.json({ email: "a@b.cn", isAdmin: true, qwen: { linked: true, memberType: "plus", paid: true } });
      if (url.endsWith("/sync")) {
        used = new Headers(init?.headers).get("authorization") || "";
        return Response.json({ items: [], serverTime: Date.now() });
      }
      return new Response("no", { status: 404 });
    };
    const storage = memoryStorage({
      ct_sync_v1: JSON.stringify({
        token: "a".repeat(64), refreshToken: "c".repeat(64), accessExpiresAt: 1, email: "a@b.cn",
        isAdmin: false, qwenLinked: false, qwenMemberType: null, qwenPaid: false, bootstrapped: true,
        lastSyncAt: null, lastError: null, soft: false, queue: [], clocks: {},
      }),
    });
    const engine = createSyncEngine({ storage, fetchImpl, now: () => Date.now(), online: () => true });
    await engine.sync();
    expect(used).toBe(`Bearer ${"d".repeat(64)}`);
    expect(engine.profile()).toMatchObject({ isAdmin: true, qwenLinked: true, qwenPaid: true });
  });

  it("keeps fractional local ids in explode so a frequent-food add is not dropped", () => {
    const frac = { id: 1797508356384.384, meal: "晚餐", name: "橙子", grams: 200, k: 94, p: 1.8, c: 23.6, f: 0.2 };
    const keys = [...explode({ fl_log: JSON.stringify({ "2026-12-17": [frac] }) }).keys()];
    expect(keys).toEqual([`fl_log${SEP}2026-12-17${SEP}1797508356384`]);
    const rebuilt = JSON.parse(topFromCells("fl_log", [{ key: keys[0], value: explode({ fl_log: JSON.stringify({ "2026-12-17": [frac] }) }).get(keys[0])!, updatedAt: 1, deleted: false }]));
    expect(rebuilt["2026-12-17"][0].id).toBe(1797508356384);
    expect(rebuilt["2026-12-17"][0].name).toBe("橙子");
  });

  it("does not tombstone cloud food logs when local fl_log was wiped", async () => {
    let now = 1_700_000_000_000;
    const items = new Map<string, Queued>();
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/auth/verify")) return Response.json({ token: "b".repeat(64), refreshToken: "c".repeat(64), expiresAt: now + 3_600_000, email: "a@b.cn", isAdmin: false });
      if (url.endsWith("/me")) return Response.json({ email: "a@b.cn", isAdmin: false, qwen: { linked: false, memberType: null, paid: false } });
      if (!url.endsWith("/sync")) return new Response("no", { status: 404 });
      if ((init?.method ?? "GET") === "PUT") {
        const body = JSON.parse(String(init?.body)) as { items: Queued[] };
        for (const item of body.items) items.set(item.key, { ...item });
        return Response.json({ ok: true });
      }
      return Response.json({ items: [...items.values()], serverTime: now });
    };
    const storage = memoryStorage({ fl_log: JSON.stringify({ "2026-12-01": [entry(1, "米饭"), entry(2, "鸡蛋")] }) });
    const engine = createSyncEngine({ storage, fetchImpl, now: () => now, online: () => true });
    await engine.login("a@b.cn", "123456");
    expect([...items.values()].filter((item) => !item.deleted).map((item) => item.key).sort()).toEqual([
      `fl_log${SEP}2026-12-01${SEP}1`,
      `fl_log${SEP}2026-12-01${SEP}2`,
    ]);
    now += 5000;
    storage.removeItem("fl_log");
    await engine.sync();
    const live = [...items.values()].filter((item) => item.key.startsWith(`fl_log${SEP}`) && !item.deleted);
    expect(live.map((item) => item.key).sort()).toEqual([
      `fl_log${SEP}2026-12-01${SEP}1`,
      `fl_log${SEP}2026-12-01${SEP}2`,
    ]);
    expect(readIds(storage)).toEqual([1, 2]);
  });

  it("restores a partly missing food log instead of deleting it from the cloud", async () => {
    let now = 1_700_000_000_000;
    const items = new Map<string, Queued>();
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/auth/verify")) return Response.json({ token: "b".repeat(64), refreshToken: "c".repeat(64), expiresAt: now + 3_600_000, email: "a@b.cn", isAdmin: false });
      if (url.endsWith("/me")) return Response.json({ email: "a@b.cn", isAdmin: false, qwen: { linked: false, memberType: null, paid: false } });
      if (!url.endsWith("/sync")) return new Response("no", { status: 404 });
      if ((init?.method ?? "GET") === "PUT") {
        const body = JSON.parse(String(init?.body)) as { items: Queued[] };
        for (const item of body.items) {
          const prev = items.get(item.key);
          if (!prev || item.updatedAt >= prev.updatedAt) items.set(item.key, { ...item });
        }
        return Response.json({ ok: true });
      }
      return Response.json({ items: [...items.values()], serverTime: now });
    };
    const storage = memoryStorage({ fl_log: JSON.stringify({ "2026-12-16": [entry(1, "香蕉"), entry(2, "鸭腿饭"), entry(3, "馒头")] }) });
    const engine = createSyncEngine({ storage, fetchImpl, now: () => now, online: () => true });
    await engine.login("a@b.cn", "123456");
    now += 5000;
    storage.setItem("fl_log", JSON.stringify({ "2026-12-16": [entry(1, "香蕉"), entry(3, "馒头")] }));
    await engine.sync();
    const live = [...items.values()].filter((item) => item.key.startsWith(`fl_log${SEP}`) && !item.deleted);
    expect(live.map((item) => item.key).sort()).toEqual([
      `fl_log${SEP}2026-12-16${SEP}1`,
      `fl_log${SEP}2026-12-16${SEP}2`,
      `fl_log${SEP}2026-12-16${SEP}3`,
    ]);
    expect(readIds(storage).sort()).toEqual([1, 2, 3]);
  });

  it("still deletes a food log the user removed on purpose", async () => {
    let now = 1_700_000_000_000;
    const items = new Map<string, Queued>();
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/auth/verify")) return Response.json({ token: "b".repeat(64), refreshToken: "c".repeat(64), expiresAt: now + 3_600_000, email: "a@b.cn", isAdmin: false });
      if (url.endsWith("/me")) return Response.json({ email: "a@b.cn", isAdmin: false, qwen: { linked: false, memberType: null, paid: false } });
      if (!url.endsWith("/sync")) return new Response("no", { status: 404 });
      if ((init?.method ?? "GET") === "PUT") {
        const body = JSON.parse(String(init?.body)) as { items: Queued[] };
        for (const item of body.items) {
          const prev = items.get(item.key);
          if (!prev || item.updatedAt >= prev.updatedAt) items.set(item.key, { ...item });
        }
        return Response.json({ ok: true });
      }
      return Response.json({ items: [...items.values()], serverTime: now });
    };
    const storage = memoryStorage({ fl_log: JSON.stringify({ "2026-12-16": [entry(1, "香蕉"), entry(2, "鸭腿饭"), entry(3, "馒头")] }) });
    const engine = createSyncEngine({ storage, fetchImpl, now: () => now, online: () => true });
    await engine.login("a@b.cn", "123456");
    now += 5000;
    noteLogEntriesDeleted("2026-12-16", [2], storage);
    storage.setItem("fl_log", JSON.stringify({ "2026-12-16": [entry(1, "香蕉"), entry(3, "馒头")] }));
    await engine.sync();
    const duck = items.get(`fl_log${SEP}2026-12-16${SEP}2`);
    expect(duck?.deleted).toBe(true);
    expect(readIds(storage).sort()).toEqual([1, 3]);
  });

  it("writes the delete into storage before react saves, so an in-flight sync cannot forget it", () => {
    const storage = memoryStorage({ fl_log: JSON.stringify({ "2026-12-16": [entry(1, "香蕉"), entry(2, "鸭腿饭")] }) });
    noteLogEntriesDeleted("2026-12-16", [2], storage);
    expect(readIds(storage)).toEqual([1]);
    expect(JSON.parse(storage.getItem(EXPLICIT_DEL_KEY) || "[]")).toContain(`fl_log${SEP}2026-12-16${SEP}2`);
  });

  it("restores an emptied food log when the user did not delete it", async () => {
    const { items, storage, engine, clock } = loggedFoods();
    await engine.login();
    clock.now += 5000;
    storage.setItem("fl_log", "{}");
    await engine.sync();
    expect([...items.values()].filter((item) => item.key.startsWith(`fl_log${SEP}`) && item.deleted)).toEqual([]);
    expect(readIds(storage).sort()).toEqual([1, 2, 3]);
  });

  it("still deletes the last food entries the user removed on purpose", async () => {
    const { items, storage, engine, clock } = loggedFoods();
    await engine.login();
    clock.now += 5000;
    noteLogEntriesDeleted("2026-12-16", [1, 2, 3], storage);
    storage.setItem("fl_log", "{}");
    await engine.sync();
    for (const id of [1, 2, 3]) expect(items.get(`fl_log${SEP}2026-12-16${SEP}${id}`)?.deleted).toBe(true);
    expect(readIds(storage)).toEqual([]);
  });

  it("still deletes the last lift the user removed on purpose", async () => {
    let now = 1_700_000_000_000;
    const items = new Map<string, Queued>();
    const storage = memoryStorage({ fl_lifts: JSON.stringify({ "2026-12-16": [{ id: 7, name: "卧推" }] }) });
    const engine = createSyncEngine({ storage, fetchImpl: cloudFetch(items, () => now), now: () => now, online: () => true });
    await engine.login("a@b.cn", "123456");
    now += 5000;
    noteLiftEntriesDeleted("2026-12-16", [7], storage);
    storage.setItem("fl_lifts", "{}");
    await engine.sync();
    expect(items.get(`fl_lifts${SEP}2026-12-16${SEP}7`)?.deleted).toBe(true);
    expect(storage.getItem("fl_lifts")).toBe("{}");
  });

  it("does not resurrect an explicit delete that lands while the cloud read is in flight", async () => {
    let now = 1_700_000_000_000;
    const items = new Map<string, Queued>();
    let getHits = 0;
    let releaseGet: () => void = () => {};
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/auth/verify")) return Response.json({ token: "b".repeat(64), refreshToken: "c".repeat(64), expiresAt: now + 3_600_000, email: "a@b.cn", isAdmin: false });
      if (url.endsWith("/me")) return Response.json({ email: "a@b.cn", isAdmin: false, qwen: { linked: false, memberType: null, paid: false } });
      if (!url.endsWith("/sync")) return new Response("no", { status: 404 });
      if ((init?.method ?? "GET") === "PUT") {
        const body = JSON.parse(String(init?.body)) as { items: Queued[] };
        for (const item of body.items) {
          const prev = items.get(item.key);
          if (!prev || item.updatedAt >= prev.updatedAt) items.set(item.key, { ...item });
        }
        return Response.json({ ok: true });
      }
      getHits += 1;
      if (getHits > 1) await new Promise<void>((resolve) => { releaseGet = resolve; });
      return Response.json({ items: [...items.values()], serverTime: now });
    };
    const storage = memoryStorage({ fl_log: JSON.stringify({ "2026-12-16": [entry(1, "香蕉"), entry(2, "鸭腿饭"), entry(3, "馒头")] }) });
    const engine = createSyncEngine({ storage, fetchImpl, now: () => now, online: () => true });
    await engine.login("a@b.cn", "123456");
    now += 5000;
    const pending = engine.sync();
    for (let i = 0; i < 50 && getHits < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getHits).toBe(2);
    noteLogEntriesDeleted("2026-12-16", [2], storage);
    releaseGet();
    await pending;
    expect(items.get(`fl_log${SEP}2026-12-16${SEP}2`)?.deleted).toBe(true);
    expect(readIds(storage).sort()).toEqual([1, 3]);
  });

  it("puts an undone delete back even if that sync already sent the tombstone", async () => {
    let now = 1_700_000_000_000;
    const items = new Map<string, Queued>();
    let getHits = 0;
    let releaseGet: () => void = () => {};
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/auth/verify")) return Response.json({ token: "b".repeat(64), refreshToken: "c".repeat(64), expiresAt: now + 3_600_000, email: "a@b.cn", isAdmin: false });
      if (url.endsWith("/me")) return Response.json({ email: "a@b.cn", isAdmin: false, qwen: { linked: false, memberType: null, paid: false } });
      if (!url.endsWith("/sync")) return new Response("no", { status: 404 });
      if ((init?.method ?? "GET") === "PUT") {
        const body = JSON.parse(String(init?.body)) as { items: Queued[] };
        for (const item of body.items) {
          const prev = items.get(item.key);
          if (!prev || item.updatedAt >= prev.updatedAt) items.set(item.key, { ...item });
        }
        return Response.json({ ok: true });
      }
      getHits += 1;
      if (getHits > 1) await new Promise<void>((resolve) => { releaseGet = resolve; });
      return Response.json({ items: [...items.values()], serverTime: now });
    };
    const storage = memoryStorage({ fl_log: JSON.stringify({ "2026-12-16": [entry(1, "香蕉"), entry(2, "鸭腿饭")] }) });
    const engine = createSyncEngine({ storage, fetchImpl, now: () => now, online: () => true });
    await engine.login("a@b.cn", "123456");
    now += 5000;
    noteLogEntriesDeleted("2026-12-16", [2], storage);
    const pending = engine.sync();
    for (let i = 0; i < 50 && getHits < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getHits).toBe(2);
    restoreLogEntries("2026-12-16", [entry(2, "鸭腿饭")], storage);
    releaseGet();
    await pending;
    expect(items.get(`fl_log${SEP}2026-12-16${SEP}2`)?.deleted).toBe(false);
    expect(readIds(storage).sort()).toEqual([1, 2]);
  });

  it("does not overwrite cloud avatar and nickname with local defaults on first sync", async () => {
    const now = 1_700_000_000_000;
    const cloudProfile = stableStringify({ name: "FLYGO", avatar: "data:image/jpeg;base64,cloud-avatar", sex: "male" });
    const items = new Map<string, Queued>([
      ["fl_profile_v2", { key: "fl_profile_v2", value: cloudProfile, updatedAt: now - 100_000, deleted: false }],
      [`fl_log${SEP}2026-12-01${SEP}1`, { key: `fl_log${SEP}2026-12-01${SEP}1`, value: stableStringify(entry(1, "米饭")), updatedAt: now - 100_000, deleted: false }],
    ]);
    // 清缓存/换设备后页面先生成的默认资料（没头像没昵称），外加离线记下的一条饮食。
    const storage = memoryStorage({
      fl_profile_v2: JSON.stringify({ name: "", avatar: "", sex: "male" }),
      fl_log: JSON.stringify({ "2026-12-01": [entry(2, "鸡胸")] }),
    });
    const applied: Record<string, string | null>[] = [];
    const engine = createSyncEngine({ storage, fetchImpl: cloudFetch(items, () => now), now: () => now, online: () => true, onApply: (patch) => applied.push(patch) });
    await engine.login("a@b.cn", "123456");
    // 云端头像昵称没被默认值盖掉，本地资料被云端更新，界面也收到整包资料刷新。
    expect(items.get("fl_profile_v2")?.value).toBe(cloudProfile);
    expect(JSON.parse(storage.getItem("fl_profile_v2") || "{}")).toMatchObject({ name: "FLYGO", avatar: "data:image/jpeg;base64,cloud-avatar" });
    expect(applied.some((patch) => (patch.fl_profile_v2 || "").includes("FLYGO"))).toBe(true);
    // 离线分片记录保留并上传，云端原有记录也还在。
    expect(readIds(storage)).toEqual([1, 2]);
    expect(items.get(`fl_log${SEP}2026-12-01${SEP}2`)?.deleted).toBe(false);
  });

  it("restores cloud profile when local clocks were cleared but bootstrapped flag remained", async () => {
    const now = 1_700_000_000_000;
    const cloudProfile = stableStringify({ name: "FLYGO", avatar: "data:image/jpeg;base64,cloud-avatar" });
    const items = new Map<string, Queued>([
      ["fl_profile_v2", { key: "fl_profile_v2", value: cloudProfile, updatedAt: now - 100_000, deleted: false }],
    ]);
    const storage = memoryStorage({
      fl_profile_v2: JSON.stringify({ name: "", avatar: "" }),
      ct_sync_v1: JSON.stringify({
        token: "a".repeat(64), refreshToken: null, accessExpiresAt: now + 3_600_000, email: "a@b.cn",
        isAdmin: false, qwenLinked: false, qwenMemberType: null, qwenPaid: false, bootstrapped: true,
        lastSyncAt: now - 100_000, lastError: null, soft: false, queue: [], clocks: {},
      }),
    });
    const engine = createSyncEngine({ storage, fetchImpl: cloudFetch(items, () => now), now: () => now, online: () => true });
    await engine.sync();
    expect(items.get("fl_profile_v2")?.value).toBe(cloudProfile);
    expect(JSON.parse(storage.getItem("fl_profile_v2") || "{}")).toMatchObject({ name: "FLYGO", avatar: "data:image/jpeg;base64,cloud-avatar" });
  });

  it("does not overwrite a cloud doc the local device has never reconciled", async () => {
    const now = 1_700_000_000_000;
    const cloudProfile = stableStringify({ name: "FLYGO", avatar: "data:image/jpeg;base64,cloud-avatar" });
    const logKey = `fl_log${SEP}2026-12-01${SEP}1`;
    const items = new Map<string, Queued>([
      ["fl_profile_v2", { key: "fl_profile_v2", value: cloudProfile, updatedAt: now - 100_000, deleted: false }],
      [logKey, { key: logKey, value: stableStringify(entry(1, "米饭")), updatedAt: now - 100_000, deleted: false }],
    ]);
    const storage = memoryStorage({
      fl_profile_v2: JSON.stringify({ name: "", avatar: "" }),
      fl_log: JSON.stringify({ "2026-12-01": [entry(1, "米饭")] }),
      ct_sync_v1: JSON.stringify({
        token: "a".repeat(64), refreshToken: null, accessExpiresAt: now + 3_600_000, email: "a@b.cn",
        isAdmin: false, qwenLinked: false, qwenMemberType: null, qwenPaid: false, bootstrapped: true,
        lastSyncAt: now - 100_000, lastError: null, soft: false, queue: [],
        clocks: { [logKey]: { t: now - 100_000, d: 0, v: stableStringify(entry(1, "米饭")) } },
      }),
    });
    const engine = createSyncEngine({ storage, fetchImpl: cloudFetch(items, () => now), now: () => now, online: () => true });
    await engine.sync();
    expect(items.get("fl_profile_v2")?.value).toBe(cloudProfile);
    expect(JSON.parse(storage.getItem("fl_profile_v2") || "{}")).toMatchObject({ name: "FLYGO" });
    expect(readIds(storage)).toEqual([1]);
  });

});

function cloudFetch(items: Map<string, Queued>, now: () => number): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    if (url.endsWith("/auth/verify")) return Response.json({ token: "b".repeat(64), refreshToken: "c".repeat(64), expiresAt: now() + 3_600_000, email: "a@b.cn", isAdmin: false });
    if (url.endsWith("/me")) return Response.json({ email: "a@b.cn", isAdmin: false, qwen: { linked: false, memberType: null, paid: false } });
    if (!url.endsWith("/sync")) return new Response("no", { status: 404 });
    if ((init?.method ?? "GET") === "PUT") {
      const body = JSON.parse(String(init?.body)) as { items: Queued[] };
      for (const item of body.items) {
        const prev = items.get(item.key);
        if (!prev || item.updatedAt >= prev.updatedAt) items.set(item.key, { ...item });
      }
      return Response.json({ ok: true });
    }
    return Response.json({ items: [...items.values()], serverTime: now() });
  };
}

function loggedFoods() {
  const clock = { now: 1_700_000_000_000 };
  const items = new Map<string, Queued>();
  const storage = memoryStorage({ fl_log: JSON.stringify({ "2026-12-16": [entry(1, "香蕉"), entry(2, "鸭腿饭"), entry(3, "馒头")] }) });
  const engine = createSyncEngine({ storage, fetchImpl: cloudFetch(items, () => clock.now), now: () => clock.now, online: () => true });
  return { items, storage, engine: { login: () => engine.login("a@b.cn", "123456"), sync: () => engine.sync() }, clock };
}

describe("empty doc guard", () => {
  it("an empty local doc never overwrites a non-empty cloud doc", () => {
    const local: Queued[] = [{ key: "fl_tpl", value: "{}", updatedAt: 2000, deleted: false }];
    const remote: Queued[] = [{ key: "fl_tpl", value: '{"鸡胸常规":[]}', updatedAt: 1000, deleted: false }];
    const merged = mergeWithRemotePriority(local, remote, () => false);
    expect(merged.find((i) => i.key === "fl_tpl")?.value).toBe('{"鸡胸常规":[]}');
    const edited: Queued[] = [{ key: "fl_tpl", value: '{"新常规":[]}', updatedAt: 2000, deleted: false }];
    expect(mergeWithRemotePriority(edited, remote, () => false).find((i) => i.key === "fl_tpl")?.value).toBe('{"新常规":[]}');
  });
});

describe("deleted food stays deleted", () => {
  it("a stale snapshot writing a deleted entry back does not resurrect it", async () => {
    const { items, storage, engine, clock } = loggedFoods();
    await engine.login();
    clock.now += 5000;
    noteLogEntriesDeleted("2026-12-16", [2], storage);
    // 旧快照把删掉的鸭腿饭又写回本地包（界面曾被旧快照覆盖的情形）。
    storage.setItem("fl_log", JSON.stringify({ "2026-12-16": [entry(1, "香蕉"), entry(2, "鸭腿饭"), entry(3, "馒头")] }));
    await engine.sync();
    expect(items.get(`fl_log${SEP}2026-12-16${SEP}2`)?.deleted).toBe(true);
    expect(readIds(storage).sort()).toEqual([1, 3]);
  });

  it("onApply does not replay an unchanged fl_log snapshot over newer UI edits", async () => {
    const clock = { now: 1_700_000_000_000 };
    const items = new Map<string, Queued>();
    const storage = memoryStorage({ fl_log: JSON.stringify({ "2026-12-16": [entry(1, "香蕉")] }) });
    const applied: Record<string, string | null>[] = [];
    const engine = createSyncEngine({ storage, fetchImpl: cloudFetch(items, () => clock.now), now: () => clock.now, online: () => true, onApply: (patch) => applied.push(patch) });
    await engine.login("a@b.cn", "123456");
    applied.length = 0;
    clock.now += 5000;
    await engine.sync();
    expect(applied.every((patch) => !("fl_log" in patch))).toBe(true);
  });
});

describe("day kind revert stays reverted", () => {
  it("clearing the only manual day kind is not resurrected from cloud", async () => {
    const clock = { now: 1_700_000_000_000 };
    const items = new Map<string, Queued>();
    const storage = memoryStorage({ fl_day_kind: JSON.stringify({ "2026-12-23": "rest" }) });
    const engine = createSyncEngine({ storage, fetchImpl: cloudFetch(items, () => clock.now), now: () => clock.now, online: () => true });
    await engine.login("a@b.cn", "123456");
    expect(items.get(`fl_day_kind${SEP}2026-12-23`)?.deleted).toBe(false);
    clock.now += 5000;
    storage.setItem("fl_day_kind", "{}");
    await engine.sync();
    expect(items.get(`fl_day_kind${SEP}2026-12-23`)?.deleted).toBe(true);
    expect(JSON.parse(storage.getItem("fl_day_kind") || "{}")).toEqual({});
  });
});

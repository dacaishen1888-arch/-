import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { SEP } from "../src/keys";
import { MAX_VALUE_BYTES } from "../src/syncapi";
import { api, codeIn, recordingMailer, resetDb } from "./helpers";
import type { OutboundMail } from "../src/channel";

let now = 1_700_000_000_000;
let sent: OutboundMail[] = [];
const deps = () => ({ mailer: recordingMailer(sent), now: () => now });

async function login(email: string): Promise<string> {
  const sentRes = await api("/auth/send", { method: "POST", body: { email }, deps: deps() });
  expect(sentRes.status).toBe(200);
  const code = codeIn(sent[sent.length - 1].text);
  const res = await api("/auth/verify", { method: "POST", body: { email, code }, deps: deps() });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

describe("sync", () => {
  beforeEach(async () => {
    now = 1_700_000_000_000;
    sent = [];
    await resetDb();
  });

  it("merges log rows by entry and keeps a newer tombstone", async () => {
    const token = await login("a@b.cn");
    const meal = (id: number, name: string) => JSON.stringify({ id, meal: "午餐", name, grams: 100, k: 100, p: 1, c: 1, f: 1 });
    const a = `fl_log${SEP}2026-12-01${SEP}1`;
    const b = `fl_log${SEP}2026-12-01${SEP}2`;
    const weight = `fl_body${SEP}2026-12-01`;
    const put = await api("/sync", {
      method: "PUT",
      token,
      body: { items: [
        { key: a, value: meal(1, "米饭"), updatedAt: now, deleted: false },
        { key: b, value: meal(2, "鸡胸"), updatedAt: now, deleted: false },
        { key: weight, value: JSON.stringify({ date: "2026-12-01", w: 80, waist: 90 }), updatedAt: now, deleted: false },
      ] },
      deps: deps(),
    });
    expect(put.status).toBe(200);
    now += 1000;
    expect((await api("/sync", {
      method: "PUT",
      token,
      body: { items: [{ key: a, value: meal(1, "米饭"), updatedAt: now - 5000, deleted: false }] },
      deps: deps(),
    })).status).toBe(200);
    now += 1000;
    expect((await api("/sync", {
      method: "PUT",
      token,
      body: { items: [{ key: a, value: null, updatedAt: now, deleted: true }] },
      deps: deps(),
    })).status).toBe(200);
    const got = await api("/sync", { token, deps: deps() });
    const items = ((await got.json()) as { items: { key: string; deleted: boolean; value: string | null }[] }).items;
    const byKey = new Map(items.map((item) => [item.key, item]));
    expect(byKey.get(a)?.deleted).toBe(true);
    expect(byKey.get(b)?.deleted).toBe(false);
    expect(byKey.get(b)?.value).toContain("鸡胸");
    expect(byKey.get(weight)?.value).toContain("80");
    const users = await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_items WHERE user_id != (SELECT user_id FROM identities WHERE value = 'a@b.cn')").first<{ n: number }>();
    expect(Number(users?.n ?? 0)).toBe(0);
  });

  it("does not let one user read another", async () => {
    const a = await login("a@b.cn");
    now += 61_000;
    const b = await login("b@b.cn");
    await api("/sync", { method: "PUT", token: a, body: { items: [{ key: "fl_remind", value: "0", updatedAt: now, deleted: false }] }, deps: deps() });
    const got = await api("/sync", { token: b, deps: deps() });
    expect(((await got.json()) as { items: unknown[] }).items).toEqual([]);
  });

  it("rejects the zhipu key, oversized values, and anonymous reads", async () => {
    const token = await login("a@b.cn");
    const banned = await api("/sync", { method: "PUT", token, body: { items: [{ key: "fl_ai", value: "{}", updatedAt: now, deleted: false }] }, deps: deps() });
    expect(banned.status).toBe(400);
    const huge = await api("/sync", { method: "PUT", token, body: { items: [{ key: "fl_myfoods", value: "x".repeat(MAX_VALUE_BYTES + 1), updatedAt: now, deleted: false }] }, deps: deps() });
    expect(huge.status).toBe(413);
    expect((await api("/sync", { deps: deps() })).status).toBe(401);
  });
});

import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { bindIdentity } from "../src/auth";
import { phoneChannel, SmsNotImplementedError, type OutboundMail } from "../src/channel";
import { api, codeIn, recordingMailer, resetDb } from "./helpers";

let now = 1_700_000_000_000;
let sent: OutboundMail[] = [];

function deps() {
  return { mailer: recordingMailer(sent), now: () => now };
}

async function send(email: string, ip = "203.0.113.10") {
  return api("/auth/send", { method: "POST", body: { email }, ip, deps: deps() });
}

describe("email login", () => {
  beforeEach(async () => {
    now = 1_700_000_000_000;
    sent = [];
    await resetDb();
  });

  it("keeps users separate from email and phone identities", async () => {
    const users = await env.DB.prepare("PRAGMA table_info(users)").all<{ name: string }>();
    expect(users.results.map((row) => row.name).sort()).toEqual(["created_at", "id"]);
    const identities = await env.DB.prepare("PRAGMA table_info(identities)").all<{ name: string }>();
    expect(identities.results.map((row) => row.name)).toEqual(expect.arrayContaining(["user_id", "type", "value"]));
  });

  it("sends a short Chinese code and stores only a hash", async () => {
    const res = await send("User@Example.com");
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("user@example.com");
    expect(sent[0].subject).toContain("验证码");
    expect(sent[0].text).toContain("10 分钟内有效");
    const code = codeIn(sent[0].text);
    const row = await env.DB.prepare("SELECT code_hash, salt, target FROM auth_codes").first<{ code_hash: string; salt: string; target: string }>();
    expect(row?.target).toBe("user@example.com");
    expect(row?.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(code);
  });

  it("does not resend within 60 seconds and caps an email per hour", async () => {
    expect((await send("a@b.cn")).status).toBe(200);
    const blocked = await send("a@b.cn");
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error).toContain("秒");
    expect(sent).toHaveLength(1);
    for (let i = 0; i < 4; i++) {
      now += 61_000;
      expect((await send("a@b.cn")).status).toBe(200);
    }
    now += 61_000;
    expect((await send("a@b.cn")).status).toBe(429);
    expect(sent).toHaveLength(5);
    now += 60 * 60_000;
    expect((await send("a@b.cn")).status).toBe(200);
  });

  it("rate limits an IP across mailboxes", async () => {
    for (let i = 0; i < 20; i++) {
      if (i) now += 1100;
      expect((await send(`u${i}@b.cn`, "198.51.100.8")).status).toBe(200);
    }
    now += 1100;
    const blocked = await send("overflow@b.cn", "198.51.100.8");
    expect(blocked.status).toBe(429);
    expect((await send("overflow@b.cn", "198.51.100.9")).status).toBe(200);
  });

  it("rejects a bad email without sending", async () => {
    const res = await send("不是邮箱");
    expect(res.status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("logs in, revokes after five misses, and issues a revocable session", async () => {
    await send("a@b.cn");
    const code = codeIn(sent[0].text);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 4; i++) {
      const res = await api("/auth/verify", { method: "POST", body: { email: "a@b.cn", code: wrong }, deps: deps() });
      expect(res.status).toBe(401);
      expect((await res.json()).error).toBe("验证码不正确");
    }
    const killed = await api("/auth/verify", { method: "POST", body: { email: "a@b.cn", code: wrong }, deps: deps() });
    expect((await killed.json()).error).toBe("验证码已作废，请重新获取");
    const stale = await api("/auth/verify", { method: "POST", body: { email: "a@b.cn", code }, deps: deps() });
    expect(stale.status).toBe(401);
    now += 61_000;
    await send("a@b.cn");
    const next = codeIn(sent[sent.length - 1].text);
    const ok = await api("/auth/verify", { method: "POST", body: { email: "A@B.cn", code: next }, deps: deps() });
    expect(ok.status).toBe(200);
    const body = await ok.json() as { token: string; email: string };
    expect(body.email).toBe("a@b.cn");
    expect(body.token).toMatch(/^[0-9a-f]{64}$/);
    const stored = await env.DB.prepare("SELECT token_hash FROM sessions").first<{ token_hash: string }>();
    expect(stored?.token_hash).not.toBe(body.token);
    expect(JSON.stringify(stored)).not.toContain(body.token);
    const sync = await api("/sync", { token: body.token, deps: deps() });
    expect(sync.status).toBe(200);
    const bye = await api("/auth/logout", { method: "POST", token: body.token, body: {}, deps: deps() });
    expect(bye.status).toBe(200);
    expect((await api("/sync", { token: body.token, deps: deps() })).status).toBe(401);
  });

  it("expires a code after 10 minutes", async () => {
    await send("a@b.cn");
    const code = codeIn(sent[0].text);
    now += 10 * 60_000 + 1;
    const res = await api("/auth/verify", { method: "POST", body: { email: "a@b.cn", code }, deps: deps() });
    expect((await res.json()).error).toBe("验证码已过期");
  });

  it("can bind a phone onto the email user without a second account", async () => {
    await send("a@b.cn");
    const ok = await api("/auth/verify", { method: "POST", body: { email: "a@b.cn", code: codeIn(sent[0].text) }, deps: deps() });
    const row = await env.DB.prepare("SELECT user_id FROM identities WHERE type = 'email' AND value = ?").bind("a@b.cn").first<{ user_id: string }>();
    expect(await bindIdentity(env.DB, row!.user_id, "phone", "+8613800138000", now)).toBe("linked");
    expect(await bindIdentity(env.DB, row!.user_id, "phone", "+8613800138000", now)).toBe("already");
    now += 61_000;
    await send("b@b.cn");
    await api("/auth/verify", { method: "POST", body: { email: "b@b.cn", code: codeIn(sent[sent.length - 1].text) }, deps: deps() });
    const other = await env.DB.prepare("SELECT user_id FROM identities WHERE type = 'email' AND value = 'b@b.cn'").first<{ user_id: string }>();
    expect(await bindIdentity(env.DB, other!.user_id, "phone", "+8613800138000", now)).toBe("taken");
    const users = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
    expect(Number(users?.n)).toBe(2);
    const phones = await env.DB.prepare("SELECT user_id FROM identities WHERE type = 'phone'").all<{ user_id: string }>();
    expect(phones.results.map((item) => item.user_id)).toEqual([row!.user_id]);
    expect((await ok.json()) as { email: string }).toBeTruthy();
  });

  it("deletes the account and every row that belongs to it", async () => {
    await send("a@b.cn");
    const token = ((await (await api("/auth/verify", { method: "POST", body: { email: "a@b.cn", code: codeIn(sent[0].text) }, deps: deps() })).json()) as { token: string }).token;
    const user = await env.DB.prepare("SELECT user_id FROM identities WHERE value = 'a@b.cn'").first<{ user_id: string }>();
    expect(await bindIdentity(env.DB, user!.user_id, "phone", "+8613800138000", now)).toBe("linked");
    expect((await api("/sync", { method: "PUT", token, body: { items: [{ key: "fl_remind", value: "1", updatedAt: now, deleted: false }] }, deps: deps() })).status).toBe(200);
    expect((await api("/account", { method: "DELETE", token, deps: deps() })).status).toBe(200);
    expect((await api("/sync", { token, deps: deps() })).status).toBe(401);
    expect(Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>())?.n)).toBe(0);
    expect(Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM identities").first<{ n: number }>())?.n)).toBe(0);
    expect(Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_items").first<{ n: number }>())?.n)).toBe(0);
    expect(Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions").first<{ n: number }>())?.n)).toBe(0);
  });

  it("keeps a refresh token, tells the admin apart, and rejects the refresh token as a bearer", async () => {
    await send("Owner@Example.com");
    const ok = await api("/auth/verify", { method: "POST", body: { email: "owner@example.com", code: codeIn(sent[0].text) }, deps: deps() });
    const session = await ok.json() as { token: string; refreshToken: string; expiresAt: number; isAdmin: boolean; email: string };
    expect(session.isAdmin).toBe(true);
    expect(session.email).toBe("owner@example.com");
    expect(session.refreshToken).toMatch(/^[0-9a-f]{64}$/);
    expect(session.refreshToken).not.toBe(session.token);
    expect(session.expiresAt).toBe(now + 12 * 60 * 60 * 1000);
    const me = await api("/me", { token: session.token, deps: deps() });
    expect(await me.json()).toMatchObject({ email: "owner@example.com", isAdmin: true, qwen: { linked: false } });
    expect((await api("/sync", { token: session.refreshToken, deps: deps() })).status).toBe(401);
    expect((await api("/me", { token: session.refreshToken, deps: deps() })).status).toBe(401);

    now += 12 * 60 * 60 * 1000 + 1;
    expect((await api("/sync", { token: session.token, deps: deps() })).status).toBe(401);
    const refreshed = await api("/auth/refresh", { method: "POST", body: { refreshToken: session.refreshToken }, deps: deps() });
    expect(refreshed.status).toBe(200);
    const next = await refreshed.json() as { token: string; refreshToken: string; isAdmin: boolean };
    expect(next.token).not.toBe(session.token);
    expect(next.refreshToken).not.toBe(session.refreshToken);
    expect(next.isAdmin).toBe(true);
    expect((await api("/sync", { token: next.token, deps: deps() })).status).toBe(200);
    const reused = await api("/auth/refresh", { method: "POST", body: { refreshToken: session.refreshToken }, deps: deps() });
    expect(reused.status).toBe(401);
    expect((await api("/sync", { token: next.token, deps: deps() })).status).toBe(401);

    now += 61_000;
    await send("guest@example.com");
    const guest = await api("/auth/verify", { method: "POST", body: { email: "guest@example.com", code: codeIn(sent[sent.length - 1].text) }, deps: deps() });
    const guestBody = await guest.json() as { token: string; isAdmin: boolean };
    expect(guestBody.isAdmin).toBe(false);
    expect((await (await api("/me", { token: guestBody.token, deps: deps() })).json()) as { isAdmin: boolean }).toMatchObject({ isAdmin: false });
  });

  it("leaves SMS as an unimplemented channel", async () => {
    const sms = phoneChannel();
    expect(sms.type).toBe("phone");
    expect(sms.normalize("138 0013 8000")).toBe("+8613800138000");
    expect(sms.normalize("12345")).toBeNull();
    await expect(sms.sendCode("+8613800138000", "123456")).rejects.toBeInstanceOf(SmsNotImplementedError);
  });
});

describe("cors", () => {
  beforeEach(async () => {
    now = 1_700_000_000_000;
    sent = [];
    await resetDb();
  });

  it("allows the pages origin and local dev, and rejects everyone else", async () => {
    const pages = await api("/auth/send", { method: "POST", body: { email: "a@b.cn" }, origin: "https://dacaishen1888-arch.github.io", deps: deps() });
    expect(pages.headers.get("access-control-allow-origin")).toBe("https://dacaishen1888-arch.github.io");
    const kcal = await api("/auth/send", { method: "POST", body: { email: "a@b.cn" }, origin: "https://kcal.9527.pro", deps: deps() });
    expect(kcal.headers.get("access-control-allow-origin")).toBe("https://kcal.9527.pro");
    const local = await api("/auth/send", { method: "OPTIONS", origin: "http://127.0.0.1:5173", deps: deps() });
    expect(local.status).toBe(204);
    expect(local.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:5173");
    const localhost = await api("/auth/send", { method: "OPTIONS", origin: "http://localhost:4173", deps: deps() });
    expect(localhost.status).toBe(204);
    const evil = await api("/auth/send", { method: "POST", body: { email: "a@b.cn" }, origin: "https://evil.example", deps: deps() });
    expect(evil.status).toBe(403);
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
  });
});

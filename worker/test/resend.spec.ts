import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { RESEND_DAILY_MAX, RESEND_PER_SECOND } from "../src/auth";
import { FROM_HEADER, RESEND_EMAILS_URL, resendMailer } from "../src/channel";
import { api, resetDb } from "./helpers";

let now = 1_700_000_000_000;

beforeEach(async () => {
  now = 1_700_000_000_000;
  await resetDb();
});

function jsonResponse(status: number, body: unknown, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

async function fillSent(count: number, createdAt: number): Promise<void> {
  const stmts = [];
  for (let i = 0; i < count; i++) {
    stmts.push(env.DB.prepare(
      "INSERT INTO auth_codes (id, channel, target, code_hash, salt, ip, expires_at, attempts, consumed, created_at) VALUES (?, 'email', ?, 'h', 's', '203.0.113.9', ?, 0, 1, ?)",
    ).bind(`bulk-${createdAt}-${i}`, `bulk${i}@t.cn`, createdAt + 600_000, createdAt));
  }
  for (let i = 0; i < stmts.length; i += 40) await env.DB.batch(stmts.slice(i, i + 40));
}

describe("Resend mail", () => {
  it("posts the code to Resend with the Chinese from address", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init: init ?? {} });
      return jsonResponse(200, { id: "email_1" });
    };
    const res = await api("/auth/send", { method: "POST", body: { email: "User@Example.com" }, deps: { now: () => now, fetch: fetchImpl } });
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(RESEND_EMAILS_URL);
    const headers = new Headers(calls[0].init.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${env.RESEND_API_KEY}`);
    const body = JSON.parse(String(calls[0].init.body)) as { from: string; to: string[]; subject: string; text: string };
    expect(body.from).toBe(FROM_HEADER);
    expect(body.from).toBe("我的卡路里 <noreply@9527.pro>");
    expect(body.to).toEqual(["user@example.com"]);
    expect(body.subject).toContain("验证码");
    expect(body.text).toContain("10 分钟内有效");
    expect(JSON.stringify(calls[0].init.headers)).not.toContain(body.text.match(/\d{6}/)?.[0] ?? "missing");
  });

  it("turns a daily quota response into a Chinese error and does not keep the code", async () => {
    let called = 0;
    const fetchImpl: typeof fetch = async () => {
      called += 1;
      return jsonResponse(429, { name: "daily_quota_exceeded", message: "You have exceeded your daily email sending quota." });
    };
    const res = await api("/auth/send", { method: "POST", body: { email: "a@b.cn" }, deps: { now: () => now, fetch: fetchImpl } });
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("今天的验证码邮件已发完，请明天再试");
    expect(called).toBe(1);
    expect(Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM auth_codes").first<{ n: number }>())?.n)).toBe(0);
  });

  it("turns a per-second limit into a Chinese retry hint", async () => {
    const fetchImpl: typeof fetch = async () => jsonResponse(429, { name: "rate_limit_exceeded", message: "Too many requests." }, { "retry-after": "2" });
    const res = await api("/auth/send", { method: "POST", body: { email: "a@b.cn" }, deps: { now: () => now, fetch: fetchImpl } });
    expect((await res.json()).error).toBe("发送太频繁，请 2 秒后再试");
  });

  it("turns a monthly quota into a Chinese error", async () => {
    const fetchImpl: typeof fetch = async () => jsonResponse(429, { name: "monthly_quota_exceeded", message: "You have exceeded your monthly email sending quota." });
    const res = await api("/auth/send", { method: "POST", body: { email: "a@b.cn" }, deps: { now: () => now, fetch: fetchImpl } });
    expect((await res.json()).error).toBe("本月的验证码邮件已发完");
  });

  it("reports a network failure in Chinese", async () => {
    const fetchImpl: typeof fetch = async () => { throw new Error("network down"); };
    const res = await api("/auth/send", { method: "POST", body: { email: "a@b.cn" }, deps: { now: () => now, fetch: fetchImpl } });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("验证码邮件发送失败，请稍后再试");
  });

  it("stops before Resend once today's 100 sends are used", async () => {
    await fillSent(RESEND_DAILY_MAX, now - 60_000);
    let called = 0;
    const fetchImpl: typeof fetch = async () => { called += 1; return jsonResponse(200, { id: "nope" }); };
    const res = await api("/auth/send", { method: "POST", body: { email: "fresh@b.cn" }, deps: { now: () => now, fetch: fetchImpl } });
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("今天的验证码邮件已发完，请明天再试");
    expect(called).toBe(0);
  });

  it("stops before Resend when this second already has 10 sends", async () => {
    await fillSent(RESEND_PER_SECOND, now);
    let called = 0;
    const fetchImpl: typeof fetch = async () => { called += 1; return jsonResponse(200, { id: "nope" }); };
    const res = await api("/auth/send", { method: "POST", body: { email: "fresh@b.cn" }, deps: { now: () => now, fetch: fetchImpl } });
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("发送太频繁，请稍后再试");
    expect(called).toBe(0);
  });

  it("refuses to call Resend without an API key", async () => {
    let called = 0;
    await expect(resendMailer("", async () => { called += 1; return jsonResponse(200, {}); }).send({ to: "a@b.cn", subject: "s", text: "t" })).rejects.toMatchObject({ status: 500, message: "服务器未配置完成" });
    expect(called).toBe(0);
  });
});

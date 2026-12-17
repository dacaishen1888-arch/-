import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { authorizePage, qwenPaid } from "../src/qwen";
import { api, codeIn, recordingMailer, resetDb } from "./helpers";
import type { OutboundMail } from "../src/channel";

let now = 1_700_000_000_000;
let sent: OutboundMail[] = [];
const ACCESS = "qwen-access-token-SECRET-VALUE";
const REFRESH = "qwen-refresh-token-SECRET-VALUE";
const DEVICE = "qwen-device-code-SECRET-VALUE";

function mailDeps(fetchImpl?: typeof fetch) {
  return { mailer: recordingMailer(sent), now: () => now, fetch: fetchImpl };
}

async function login(email = "a@b.cn"): Promise<string> {
  const sentRes = await api("/auth/send", { method: "POST", body: { email }, deps: mailDeps() });
  expect(sentRes.status).toBe(200);
  const code = codeIn(sent[sent.length - 1].text);
  const verified = await api("/auth/verify", { method: "POST", body: { email, code }, deps: mailDeps() });
  expect(verified.status).toBe(200);
  return ((await verified.json()) as { token: string }).token;
}

function qwenFetch(script: { member?: string; polls?: Array<"pending" | "slow" | "ok">; chat?: string; chatStatus?: number }) {
  const polls = [...(script.polls || ["ok"])];
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    expect(headers.get("user-agent") || "").toContain("Chrome");
    if (url.endsWith("/device/code")) {
      return Response.json({
        device_code: DEVICE,
        user_code: "ABCD-1234",
        verification_uri: "https://chat.qwen.ai/device",
        verification_uri_complete: "https://chat.qwen.ai/device?user_code=ABCD-1234",
        expires_in: 600,
        interval: 5,
      });
    }
    if (url.endsWith("/oauth/token")) {
      const form = String(init?.body || "");
      if (form.includes("grant_type=refresh_token")) {
        return Response.json({ access_token: "refreshed-access", refresh_token: "refreshed-refresh", expires_in: 3600 });
      }
      const step = polls.shift() || "ok";
      if (step === "pending") return Response.json({ error: "authorization_pending" }, { status: 400 });
      if (step === "slow") return Response.json({ error: "slow_down" }, { status: 400 });
      expect(form).toContain(encodeURIComponent(DEVICE));
      return Response.json({ access_token: ACCESS, refresh_token: REFRESH, expires_in: 3600 });
    }
    if (url.endsWith("/userinfo")) return Response.json({ member_type: script.member ?? "plus" });
    if (url.endsWith("/chat/completions")) {
      expect(headers.get("authorization")).toBe(`Bearer ${ACCESS}`);
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe("qwen3.8-flash");
      if (script.chatStatus) return Response.json({ error: { message: script.chat || "no" } }, { status: script.chatStatus });
      return Response.json({ choices: [{ message: { content: script.chat || "{\"ok\":true}" } }] });
    }
    if (url.endsWith("/revoke")) return Response.json({ revoked: true });
    return new Response(`unexpected ${url}`, { status: 500 });
  };
}

describe("qwen proxy", () => {
  beforeEach(async () => {
    now = 1_700_000_000_000;
    sent = [];
    await resetDb();
  });

  it("treats plus and pro as paid and free as not", () => {
    expect(qwenPaid("Plus")).toBe(true);
    expect(qwenPaid("pro")).toBe(true);
    expect(qwenPaid("free")).toBe(false);
    expect(qwenPaid("")).toBe(false);
    expect(qwenPaid("basic")).toBe(false);
  });

  it("stores tokens encrypted, polls on the server, and never returns them", async () => {
    const token = await login();
    const fetchImpl = qwenFetch({ member: "plus", polls: ["pending", "ok"] });
    const startRes = await api("/qwen/start", { method: "POST", token, body: {}, deps: mailDeps(fetchImpl) });
    expect(startRes.status).toBe(200);
    const start = await startRes.json() as { userCode: string; verificationUriComplete: string; interval: number };
    expect(start.userCode).toBe("ABCD-1234");
    expect(start.verificationUriComplete).toContain("chat.qwen.ai");
    expect(JSON.stringify(start)).not.toContain(DEVICE);
    const early = await api("/qwen/poll", { method: "POST", token, body: {}, deps: mailDeps(fetchImpl) });
    expect(await early.json()).toMatchObject({ status: "pending" });
    now += 5000;
    const pending = await api("/qwen/poll", { method: "POST", token, body: {}, deps: mailDeps(fetchImpl) });
    expect(await pending.json()).toMatchObject({ status: "pending" });
    now += 5000;
    const done = await api("/qwen/poll", { method: "POST", token, body: {}, deps: mailDeps(fetchImpl) });
    expect(done.status).toBe(200);
    const connected = await done.json() as { status: string; paid: boolean; memberType: string };
    expect(connected).toMatchObject({ status: "connected", paid: true, memberType: "plus" });
    expect(JSON.stringify(connected)).not.toContain(ACCESS);
    const stored = await env.DB.prepare("SELECT token_enc, member_type FROM qwen_links").first<{ token_enc: string; member_type: string }>();
    expect(stored?.member_type).toBe("plus");
    expect(stored?.token_enc || "").not.toContain(ACCESS);
    expect(stored?.token_enc || "").not.toContain(REFRESH);
    const me = await api("/me", { token, deps: mailDeps(fetchImpl) });
    expect(await me.json()).toMatchObject({ qwen: { linked: true, paid: true, memberType: "plus" } });
    const chat = await api("/qwen/chat", {
      method: "POST",
      token,
      body: { messages: [{ role: "user", content: [{ type: "text", text: "米饭" }, { type: "image_url", image_url: { url: "data:image/jpeg;base64,aaaa" } }] }] },
      deps: mailDeps(fetchImpl),
    });
    expect(chat.status).toBe(200);
    expect(await chat.json()).toMatchObject({ content: "{\"ok\":true}", model: "qwen3.8-flash" });
    const remote = await api("/qwen/chat", {
      method: "POST",
      token,
      body: { messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "https://evil.example/a.jpg" } }] }] },
      deps: mailDeps(fetchImpl),
    });
    expect(remote.status).toBe(400);
    expect((await api("/qwen/chat", { method: "POST", body: { messages: [{ role: "user", content: "你好" }] }, deps: mailDeps(fetchImpl) })).status).toBe(401);
  });

  it("refuses a free member before calling the model and falls back to a Chinese error", async () => {
    const token = await login();
    let chats = 0;
    const fetchImpl = qwenFetch({ member: "free" });
    const wrapped: typeof fetch = async (input, init) => {
      if (String(input).endsWith("/chat/completions")) chats += 1;
      return fetchImpl(input, init);
    };
    expect((await api("/qwen/start", { method: "POST", token, body: {}, deps: mailDeps(wrapped) })).status).toBe(200);
    now += 5000;
    const connected = await api("/qwen/poll", { method: "POST", token, body: {}, deps: mailDeps(wrapped) });
    expect(await connected.json()).toMatchObject({ status: "connected", paid: false, memberType: "free" });
    const chat = await api("/qwen/chat", { method: "POST", token, body: { messages: [{ role: "user", content: "你好" }] }, deps: mailDeps(wrapped) });
    expect(chat.status).toBe(402);
    expect((await chat.json()).error).toContain("不是 Plus/Pro");
    expect(chats).toBe(0);
  });

  it("slows down, disconnects, and drops tokens when the account is deleted", async () => {
    const token = await login();
    const fetchImpl = qwenFetch({ polls: ["slow", "ok"], member: "pro" });
    expect((await api("/qwen/start", { method: "POST", token, body: {}, deps: mailDeps(fetchImpl) })).status).toBe(200);
    now += 5000;
    const slowed = await api("/qwen/poll", { method: "POST", token, body: {}, deps: mailDeps(fetchImpl) });
    expect(await slowed.json()).toMatchObject({ status: "pending", slowDown: true, interval: 10 });
    const tooSoon = await api("/qwen/poll", { method: "POST", token, body: {}, deps: mailDeps(fetchImpl) });
    expect(await tooSoon.json()).toMatchObject({ status: "pending" });
    now += 10_000;
    expect((await api("/qwen/poll", { method: "POST", token, body: {}, deps: mailDeps(fetchImpl) })).status).toBe(200);
    let revoked = 0;
    const fetchWithRevoke: typeof fetch = async (input, init) => {
      if (String(input).endsWith("/revoke")) revoked += 1;
      return fetchImpl(input, init);
    };
    expect((await api("/qwen/disconnect", { method: "POST", token, body: {}, deps: mailDeps(fetchWithRevoke) })).status).toBe(200);
    expect(revoked).toBe(1);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM qwen_links").first<{ n: number }>()).toMatchObject({ n: 0 });
    expect((await api("/qwen/chat", { method: "POST", token, body: { messages: [{ role: "user", content: "你好" }] }, deps: mailDeps(fetchImpl) })).status).toBe(404);

    expect((await api("/qwen/start", { method: "POST", token, body: {}, deps: mailDeps(fetchImpl) })).status).toBe(200);
    now += 5000;
    expect((await api("/qwen/poll", { method: "POST", token, body: {}, deps: mailDeps(fetchImpl) })).status).toBe(200);
    expect((await api("/account", { method: "DELETE", token, deps: mailDeps(fetchImpl) })).status).toBe(200);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM qwen_links").first<{ n: number }>()).toMatchObject({ n: 0 });
  });

  it("rate limits chat per user", async () => {
    const token = await login();
    const fetchImpl = qwenFetch({ member: "plus" });
    expect((await api("/qwen/start", { method: "POST", token, body: {}, deps: mailDeps(fetchImpl) })).status).toBe(200);
    now += 5000;
    expect((await api("/qwen/poll", { method: "POST", token, body: {}, deps: mailDeps(fetchImpl) })).status).toBe(200);
    for (let i = 0; i < 20; i++) {
      const res = await api("/qwen/chat", { method: "POST", token, body: { messages: [{ role: "user", content: "米饭" }] }, deps: mailDeps(fetchImpl) });
      expect(res.status).toBe(200);
    }
    const blocked = await api("/qwen/chat", { method: "POST", token, body: { messages: [{ role: "user", content: "米饭" }] }, deps: mailDeps(fetchImpl) });
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error).toContain("频繁");
  });
  it("points the authorization link at chat.qwen.ai/authorize instead of /device", async () => {
    expect(authorizePage("https://chat.qwen.ai/device?user_code=ABCD-1234", "ABCD-1234")).toBe("https://chat.qwen.ai/authorize?user_code=ABCD-1234&client=cli");
    expect(authorizePage("https://chat.qwen.ai/device", "ABCD-1234")).toBe("https://chat.qwen.ai/authorize?user_code=ABCD-1234&client=cli");
    expect(authorizePage(undefined, "ABCD-1234")).toBe("https://chat.qwen.ai/authorize?user_code=ABCD-1234&client=cli");
    expect(authorizePage("https://evil.example/device", "ABCD-1234")).toBe("https://chat.qwen.ai/authorize?user_code=ABCD-1234&client=cli");
    const token = await login();
    const res = await api("/qwen/start", { method: "POST", token, body: {}, deps: mailDeps(qwenFetch({})) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      userCode: "ABCD-1234",
      verificationUri: "https://chat.qwen.ai/authorize?user_code=ABCD-1234&client=cli",
      verificationUriComplete: "https://chat.qwen.ai/authorize?user_code=ABCD-1234&client=cli",
    });
  });

  it("explains an upstream block in Chinese", async () => {
    const token = await login();
    const blocked: typeof fetch = async () => new Response("<html>405</html>", { status: 405, headers: { "content-type": "text/html" } });
    const res = await api("/qwen/start", { method: "POST", token, body: {}, deps: mailDeps(blocked) });
    expect(res.status).toBe(502);
    expect((await res.json() as { error: string }).error).toContain("HTTP 405");
  });
});

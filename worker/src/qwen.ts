import { isAdminEmail } from "./admin";
import { openJson, sealJson } from "./crypto";
import { emailOf } from "./auth";
import { HttpError } from "./http";

const DEVICE_URL = "https://auth.qwen.ai/api/oauth/device/code";
const TOKEN_URL = "https://auth.qwen.ai/api/oauth/token";
const USERINFO_URL = "https://auth.qwen.ai/api/oauth/userinfo";
const REVOKE_URL = "https://auth.qwen.ai/api/oauth/revoke";
const CHAT_URL = "https://api.qwen.ai/compatible-mode/v1/chat/completions";
const CLIENT_ID = "qwen-code-cli";
const SCOPE = "model:invoke profile:read";
/** 阿里 WAF 会拦掉一部分脚本 UA，转发时用普通浏览器 UA。 */
export const QWEN_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export const QWEN_MODELS = ["qwen3.8-flash", "qwen3.8-max", "qwen4-max"] as const;
const TEXT_MODEL = "qwen3.8-flash";
const VISION_MODEL = "qwen3.8-flash";

const CHAT_PER_MINUTE = 20;
const CHAT_PER_DAY = 300;
const START_PER_HOUR = 8;

type FetchImpl = typeof fetch;
type Tokens = { access: string; refresh: string; expiresAt: number };
type QwenEnv = { DB: D1Database; QWEN_TOKEN_KEY?: string };

export type QwenPublic = { linked: boolean; memberType: string | null; paid: boolean };

const FREE = new Set(["", "free", "none", "basic", "trial", "guest", "anonymous"]);

/** member_type 含 plus / pro / premium / paid / vip 才算付费订阅。 */
export function qwenPaid(memberType: string | null | undefined): boolean {
  const value = (memberType || "").trim().toLowerCase();
  if (FREE.has(value)) return false;
  return /plus|pro|premium|paid|vip/.test(value);
}

function tokenKey(env: QwenEnv): string {
  const key = env.QWEN_TOKEN_KEY || "";
  if (key.length < 16) throw new HttpError(500, "服务器未配置千问密钥");
  return key;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function oauthError(body: unknown): string {
  const err = asRecord(body).error;
  if (typeof err === "string") return err;
  if (err && typeof err === "object") return String(asRecord(err).code || asRecord(err).message || "");
  return "";
}

function upstreamText(body: unknown): string {
  const err = asRecord(body).error;
  if (typeof err === "string") return err;
  if (err && typeof err === "object") return String(asRecord(err).message || asRecord(err).code || "");
  return "";
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return {};
  try { return JSON.parse(text) as unknown; } catch { return { unparsed: true }; }
}

async function postForm(fetchImpl: FetchImpl, url: string, fields: Record<string, string>, bearer?: string): Promise<{ status: number; body: unknown }> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
        "user-agent": QWEN_UA,
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      },
      body: new URLSearchParams(fields).toString(),
    });
  } catch {
    throw new HttpError(502, "连不上千问服务，请稍后再试");
  }
  return { status: res.status, body: await readBody(res) };
}

/**
 * 千问设备码接口返回的 verification_uri 是 https://chat.qwen.ai/device?user_code=…，
 * 但 chat.qwen.ai 前端没有 /device 路由，打开只会落到首页，看不到授权页。
 * 官方 qwen-code 的订阅登录用的是 https://chat.qwen.ai/authorize?user_code=…&client=cli，这里统一改过去。
 * /authorize 页面从链接里读 user_code，用户不用输入验证码，只需点确认。
 */
export const QWEN_AUTHORIZE_PAGE = "https://chat.qwen.ai/authorize";
export function authorizePage(raw: unknown, userCode: string): string {
  const fallback = QWEN_AUTHORIZE_PAGE + "?user_code=" + encodeURIComponent(userCode) + "&client=cli";
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.hostname !== "chat.qwen.ai") return fallback;
    if (url.pathname === "/device" || url.pathname === "/device/") url.pathname = "/authorize";
    if (url.pathname !== "/authorize" && url.pathname !== "/authorize/") return fallback;
    if (!url.searchParams.get("user_code")) url.searchParams.set("user_code", userCode);
    // /authorize 页面要求同时带 client 参数，否则会跳回首页。官方订阅登录带的是 client=cli。
    if (!url.searchParams.get("client")) url.searchParams.set("client", "cli");
    return url.toString();
  } catch {
    return fallback;
  }
}

function startFailure(status: number, body: unknown): string {
  if (asRecord(body).unparsed === true && (status === 405 || status === 403)) {
    return "千问授权服务拒绝了服务器的请求（HTTP " + status + "），请稍后再试";
  }
  const detail = oauthError(body);
  return detail
    ? "千问授权服务暂时不可用（HTTP " + status + "：" + detail.slice(0, 80) + "），请稍后再试"
    : "千问授权服务暂时不可用（HTTP " + status + "），请稍后再试";
}

export async function hit(db: D1Database, userId: string, kind: string, now: number, windowMs: number, max: number, message: string): Promise<void> {
  const since = now - windowMs;
  const row = await db.prepare("SELECT COUNT(*) AS n FROM qwen_hits WHERE user_id = ? AND kind = ? AND at > ?")
    .bind(userId, kind, since)
    .first<{ n: number }>();
  if (Number(row?.n ?? 0) >= max) throw new HttpError(429, message);
  await db.batch([
    db.prepare("INSERT INTO qwen_hits (user_id, kind, at) VALUES (?, ?, ?)").bind(userId, kind, now),
    db.prepare("DELETE FROM qwen_hits WHERE at < ?").bind(now - 2 * 24 * 60 * 60 * 1000),
  ]);
}

export async function qwenStatus(db: D1Database, userId: string): Promise<QwenPublic> {
  const row = await db.prepare("SELECT member_type FROM qwen_links WHERE user_id = ?").bind(userId).first<{ member_type: string | null }>();
  if (!row) return { linked: false, memberType: null, paid: false };
  const memberType = row.member_type || null;
  return { linked: true, memberType, paid: qwenPaid(memberType) };
}

export async function accountView(db: D1Database, userId: string, adminEmails: string | undefined): Promise<{ email: string | null; isAdmin: boolean; qwen: QwenPublic }> {
  const email = await emailOf(db, userId);
  return { email, isAdmin: isAdminEmail(adminEmails, email), qwen: await qwenStatus(db, userId) };
}

async function userinfo(fetchImpl: FetchImpl, access: string): Promise<string | null> {
  let res: Response;
  try {
    res = await fetchImpl(USERINFO_URL, { headers: { authorization: `Bearer ${access}`, accept: "application/json", "user-agent": QWEN_UA } });
  } catch {
    return null;
  }
  const body = asRecord(await readBody(res));
  const value = body.member_type ?? body.memberType;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export async function qwenStart(env: QwenEnv, fetchImpl: FetchImpl, userId: string, now: number): Promise<Record<string, unknown>> {
  const key = tokenKey(env);
  await hit(env.DB, userId, "start", now, 60 * 60_000, START_PER_HOUR, "连接千问太频繁，请一小时后再试");
  const { status, body } = await postForm(fetchImpl, DEVICE_URL, { client_id: CLIENT_ID, scope: SCOPE });
  const rec = asRecord(body);
  const deviceCode = typeof rec.device_code === "string" ? rec.device_code : "";
  const userCode = typeof rec.user_code === "string" ? rec.user_code : "";
  if (status >= 400 || !deviceCode || !userCode || asRecord(body).unparsed === true) {
    throw new HttpError(502, startFailure(status, body));
  }
  const interval = Math.max(5, Number(rec.interval) || 5);
  const expiresIn = Math.max(30, Number(rec.expires_in) || 600);
  const deviceEnc = await sealJson(key, { deviceCode });
  await env.DB.prepare(`INSERT INTO qwen_pending (user_id, device_enc, user_code, interval_ms, expires_at, last_poll_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET device_enc = excluded.device_enc, user_code = excluded.user_code, interval_ms = excluded.interval_ms, expires_at = excluded.expires_at, last_poll_at = excluded.last_poll_at, created_at = excluded.created_at`)
    .bind(userId, deviceEnc, userCode, interval * 1000, now + expiresIn * 1000, now, now)
    .run();
  return {
    userCode,
    verificationUri: authorizePage(rec.verification_uri, userCode),
    verificationUriComplete: authorizePage(rec.verification_uri_complete, userCode),
    expiresIn,
    interval,
  };
}

async function takeDevice(env: QwenEnv, userId: string): Promise<{ deviceCode: string; intervalMs: number; expiresAt: number; lastPollAt: number } | null> {
  const row = await env.DB.prepare("SELECT device_enc, interval_ms, expires_at, last_poll_at FROM qwen_pending WHERE user_id = ?")
    .bind(userId)
    .first<{ device_enc: string; interval_ms: number; expires_at: number; last_poll_at: number }>();
  if (!row) return null;
  const saved = await openJson<{ deviceCode?: string }>(tokenKey(env), row.device_enc);
  if (!saved.deviceCode) return null;
  return { deviceCode: saved.deviceCode, intervalMs: row.interval_ms, expiresAt: row.expires_at, lastPollAt: row.last_poll_at };
}

export async function qwenPoll(env: QwenEnv, fetchImpl: FetchImpl, userId: string, now: number): Promise<Record<string, unknown>> {
  const pending = await takeDevice(env, userId);
  if (!pending) throw new HttpError(404, "没有进行中的千问授权，请重新连接");
  if (pending.expiresAt <= now) {
    await env.DB.prepare("DELETE FROM qwen_pending WHERE user_id = ?").bind(userId).run();
    return { status: "expired", error: "授权已过期，请重新连接" };
  }
  const waitMs = pending.lastPollAt > 0 ? pending.intervalMs - (now - pending.lastPollAt) : 0;
  if (waitMs > 0) return { status: "pending", interval: Math.max(1, Math.ceil(waitMs / 1000)) };
  const { body } = await postForm(fetchImpl, TOKEN_URL, {
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    client_id: CLIENT_ID,
    device_code: pending.deviceCode,
  });
  if (asRecord(body).unparsed === true) throw new HttpError(502, "千问授权服务暂时不可用，请稍后再试");
  const err = oauthError(body);
  if (err === "authorization_pending") {
    await env.DB.prepare("UPDATE qwen_pending SET last_poll_at = ? WHERE user_id = ?").bind(now, userId).run();
    return { status: "pending", interval: Math.max(1, Math.ceil(pending.intervalMs / 1000)) };
  }
  if (err === "slow_down") {
    const intervalMs = pending.intervalMs + 5000;
    await env.DB.prepare("UPDATE qwen_pending SET interval_ms = ?, last_poll_at = ? WHERE user_id = ?").bind(intervalMs, now, userId).run();
    return { status: "pending", interval: Math.ceil(intervalMs / 1000), slowDown: true };
  }
  if (err === "access_denied") {
    await env.DB.prepare("DELETE FROM qwen_pending WHERE user_id = ?").bind(userId).run();
    throw new HttpError(401, "千问授权被拒绝");
  }
  if (err === "expired_token") {
    await env.DB.prepare("DELETE FROM qwen_pending WHERE user_id = ?").bind(userId).run();
    return { status: "expired", error: "授权已过期，请重新连接" };
  }
  const rec = asRecord(body);
  const access = typeof rec.access_token === "string" ? rec.access_token : "";
  const refresh = typeof rec.refresh_token === "string" ? rec.refresh_token : "";
  if (!access || !refresh) throw new HttpError(502, "千问授权没有返回令牌，请重新连接");
  const memberType = await userinfo(fetchImpl, access);
  const tokens: Tokens = { access, refresh, expiresAt: now + (Number(rec.expires_in) || 3600) * 1000 };
  await saveTokens(env, userId, tokens, memberType, now);
  await env.DB.prepare("DELETE FROM qwen_pending WHERE user_id = ?").bind(userId).run();
  return { status: "connected", memberType, paid: qwenPaid(memberType) };
}

async function saveTokens(env: QwenEnv, userId: string, tokens: Tokens, memberType: string | null, now: number): Promise<void> {
  const tokenEnc = await sealJson(tokenKey(env), tokens);
  await env.DB.prepare(`INSERT INTO qwen_links (user_id, token_enc, member_type, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET token_enc = excluded.token_enc, member_type = excluded.member_type, updated_at = excluded.updated_at`)
    .bind(userId, tokenEnc, memberType, now)
    .run();
}

async function loadTokens(env: QwenEnv, userId: string): Promise<{ tokens: Tokens; memberType: string | null }> {
  const row = await env.DB.prepare("SELECT token_enc, member_type FROM qwen_links WHERE user_id = ?")
    .bind(userId)
    .first<{ token_enc: string; member_type: string | null }>();
  if (!row) throw new HttpError(404, "还没有连接千问账号");
  const tokens = await openJson<Tokens>(tokenKey(env), row.token_enc);
  if (!tokens.access || !tokens.refresh) throw new HttpError(500, "千问登录信息已损坏，请重新连接");
  return { tokens, memberType: row.member_type };
}

async function refreshTokens(env: QwenEnv, fetchImpl: FetchImpl, userId: string, tokens: Tokens, memberType: string | null, now: number): Promise<Tokens> {
  const { body } = await postForm(fetchImpl, TOKEN_URL, {
    grant_type: "refresh_token",
    client_id: CLIENT_ID,
    refresh_token: tokens.refresh,
  });
  const rec = asRecord(body);
  const access = typeof rec.access_token === "string" ? rec.access_token : "";
  if (!access || oauthError(body)) throw new HttpError(401, "千问登录已过期，请在设置里重新连接");
  const next: Tokens = {
    access,
    refresh: typeof rec.refresh_token === "string" && rec.refresh_token ? rec.refresh_token : tokens.refresh,
    expiresAt: now + (Number(rec.expires_in) || 3600) * 1000,
  };
  const freshType = await userinfo(fetchImpl, access);
  await saveTokens(env, userId, next, freshType || memberType, now);
  return next;
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text?: string }).text || "") : "")).join("");
}

export function sanitizeMessages(raw: unknown): { messages: unknown[]; vision: boolean } {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 40) throw new HttpError(400, "请求格式不对");
  let vision = false;
  const messages = raw.map((item) => {
    const rec = asRecord(item);
    const role = rec.role === "system" || rec.role === "assistant" || rec.role === "user" ? rec.role : "";
    if (!role) throw new HttpError(400, "请求格式不对");
    if (typeof rec.content === "string") {
      if (rec.content.length > 12000) throw new HttpError(413, "文本过长");
      return { role, content: rec.content };
    }
    if (!Array.isArray(rec.content) || rec.content.length > 8) throw new HttpError(400, "请求格式不对");
    const content = rec.content.map((part) => {
      const row = asRecord(part);
      if (row.type === "text") {
        const text = String(row.text || "");
        if (text.length > 12000) throw new HttpError(413, "文本过长");
        return { type: "text", text };
      }
      if (row.type === "image_url") {
        const url = String(asRecord(row.image_url).url || "");
        if (!/^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(url) || url.length > 2_500_000) {
          throw new HttpError(400, "图片需要先在本机压缩后再识别");
        }
        vision = true;
        return { type: "image_url", image_url: { url } };
      }
      throw new HttpError(400, "请求格式不对");
    });
    return { role, content };
  });
  return { messages, vision };
}

function subscriptionMessage(memberType: string | null): string {
  const shown = memberType || "未知";
  return `这个千问账号不是 Plus/Pro 订阅（当前：${shown}）。请先在 chat.qwen.ai 升级，或断开后换一个已订阅的账号。`;
}

export async function qwenChat(env: QwenEnv, fetchImpl: FetchImpl, userId: string, raw: unknown, now: number): Promise<{ content: string; model: string; memberType: string | null }> {
  await hit(env.DB, userId, "chat", now, 60_000, CHAT_PER_MINUTE, "千问调用太频繁，请一分钟后再试");
  await hit(env.DB, userId, "chat-day", now, 24 * 60 * 60_000, CHAT_PER_DAY, "今天的千问调用次数已用完，请明天再试");
  const body = asRecord(raw);
  const { messages, vision } = sanitizeMessages(body.messages);
  const requested = typeof body.model === "string" ? body.model : "";
  const model = (QWEN_MODELS as readonly string[]).includes(requested) ? requested : (vision ? VISION_MODEL : TEXT_MODEL);
  let { tokens, memberType } = await loadTokens(env, userId);
  if (!qwenPaid(memberType)) throw new HttpError(402, subscriptionMessage(memberType));
  if (tokens.expiresAt <= now + 60_000) tokens = await refreshTokens(env, fetchImpl, userId, tokens, memberType, now);
  const run = (access: string) => fetchImpl(CHAT_URL, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${access}`, "user-agent": QWEN_UA },
    body: JSON.stringify({ model, temperature: 0.2, max_tokens: 2048, messages }),
  });
  let res: Response;
  try { res = await run(tokens.access); } catch { throw new HttpError(502, "连不上千问模型，请稍后再试"); }
  if (res.status === 401) {
    tokens = await refreshTokens(env, fetchImpl, userId, tokens, memberType, now);
    try { res = await run(tokens.access); } catch { throw new HttpError(502, "连不上千问模型，请稍后再试"); }
  }
  const parsed = await readBody(res);
  if (res.status === 401 || res.status === 403) throw new HttpError(401, "千问登录已过期，请在设置里重新连接");
  const detail = upstreamText(parsed);
  if (!res.ok) {
    if (/upgrade|subscription|订阅|请升级|plus\/pro/i.test(detail)) throw new HttpError(402, subscriptionMessage(memberType));
    throw new HttpError(502, detail ? `千问没有完成这次识别：${detail.slice(0, 180)}` : "千问没有完成这次识别，请稍后再试");
  }
  const choices = asRecord(parsed).choices;
  const choice = Array.isArray(choices) ? asRecord(choices[0]) : {};
  const message = asRecord(choice.message);
  const content = contentText(message.content) || contentText(message.reasoning_content);
  if (!content.trim()) throw new HttpError(502, "千问返回了空内容，请再试一次");
  return { content, model, memberType };
}

export async function qwenDisconnect(env: QwenEnv, fetchImpl: FetchImpl, userId: string): Promise<void> {
  const row = await env.DB.prepare("SELECT token_enc FROM qwen_links WHERE user_id = ?").bind(userId).first<{ token_enc: string }>();
  if (row) {
    try {
      const tokens = await openJson<Tokens>(tokenKey(env), row.token_enc);
      if (tokens.refresh) {
        await postForm(fetchImpl, REVOKE_URL, { client_id: CLIENT_ID, token: tokens.refresh, token_type_hint: "refresh_token" });
      }
    } catch { /* 本地仍然断开 */ }
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM qwen_links WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM qwen_pending WHERE user_id = ?").bind(userId),
  ]);
}

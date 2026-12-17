import { isAdminEmail } from "./admin";
import { hashCode, randomCode, randomSalt, randomToken, sha256Hex, timingSafeHex } from "./crypto";
import type { IdentityType, OtpChannel } from "./channel";
import { HttpError } from "./http";

export const EMAIL_COOLDOWN_MS = 60_000;
export const EMAIL_HOURLY_MAX = 5;
export const IP_HOURLY_MAX = 20;
/** Resend 免费版：每个 UTC 日 100 封，默认每秒 10 次请求。 */
export const RESEND_DAILY_MAX = 100;
export const RESEND_PER_SECOND = 10;
export const CODE_TTL_MS = 10 * 60_000;
export const MAX_ATTEMPTS = 5;
/** 访问令牌。过期后用刷新令牌换新的，不用把人踢下线。 */
export const ACCESS_MS = 12 * 60 * 60 * 1000;
/** 刷新令牌。每次成功刷新都顺延，常用的手机会一直保持登录。 */
export const REFRESH_MS = 180 * 24 * 60 * 60 * 1000;
export const SESSION_MS = REFRESH_MS;

export type IssuedSession = {
  token: string;
  refreshToken: string;
  expiresAt: number;
  email: string;
  isAdmin: boolean;
};

type CodeRow = {
  id: string;
  code_hash: string;
  salt: string;
  expires_at: number;
  attempts: number;
  consumed: number;
};

async function countOf(db: D1Database, sql: string, binds: unknown[]): Promise<number> {
  const row = await db.prepare(sql).bind(...binds).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

export async function findIdentity(db: D1Database, type: IdentityType, value: string): Promise<{ user_id: string } | null> {
  return db.prepare("SELECT user_id FROM identities WHERE type = ? AND value = ?").bind(type, value).first<{ user_id: string }>();
}

/**
 * 把已验证的登录标识挂到已有用户上。
 * 短信开通后：校验 phone 验证码，再对当前 session 的 userId 调用本函数。
 */
export async function bindIdentity(db: D1Database, userId: string, type: IdentityType, value: string, now: number): Promise<"linked" | "already" | "taken"> {
  const existing = await findIdentity(db, type, value);
  if (existing?.user_id === userId) return "already";
  if (existing) return "taken";
  const user = await db.prepare("SELECT id FROM users WHERE id = ?").bind(userId).first<{ id: string }>();
  if (!user) throw new HttpError(404, "账号不存在");
  await db.prepare("INSERT INTO identities (id, user_id, type, value, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), userId, type, value, now)
    .run();
  return "linked";
}

async function userForIdentity(db: D1Database, type: IdentityType, value: string, now: number): Promise<string> {
  const existing = await findIdentity(db, type, value);
  if (existing) return existing.user_id;
  const userId = crypto.randomUUID();
  try {
    await db.batch([
      db.prepare("INSERT INTO users (id, created_at) VALUES (?, ?)").bind(userId, now),
      db.prepare("INSERT INTO identities (id, user_id, type, value, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), userId, type, value, now),
    ]);
    return userId;
  } catch (error) {
    const again = await findIdentity(db, type, value);
    if (again) return again.user_id;
    throw error;
  }
}

export async function emailOf(db: D1Database, userId: string): Promise<string | null> {
  const row = await db.prepare("SELECT value FROM identities WHERE user_id = ? AND type = 'email' LIMIT 1")
    .bind(userId)
    .first<{ value: string }>();
  return row?.value ?? null;
}

export async function sendEmailCode(db: D1Database, channel: OtpChannel, pepper: string, rawEmail: string, ip: string, now: number): Promise<void> {
  if (!pepper || pepper.length < 8) throw new HttpError(500, "服务器未配置完成");
  const email = channel.normalize(rawEmail);
  if (!email || channel.type !== "email") throw new HttpError(400, "请填写有效邮箱");
  const latest = await db.prepare("SELECT created_at FROM auth_codes WHERE channel = ? AND target = ? ORDER BY created_at DESC LIMIT 1")
    .bind("email", email)
    .first<{ created_at: number }>();
  if (latest && now - latest.created_at < EMAIL_COOLDOWN_MS) {
    const retryAfter = Math.ceil((latest.created_at + EMAIL_COOLDOWN_MS - now) / 1000);
    throw new HttpError(429, `请 ${retryAfter} 秒后再获取验证码`);
  }
  const hourAgo = now - 60 * 60_000;
  const emailCount = await countOf(db, "SELECT COUNT(*) AS n FROM auth_codes WHERE channel = ? AND target = ? AND created_at > ?", ["email", email, hourAgo]);
  if (emailCount >= EMAIL_HOURLY_MAX) throw new HttpError(429, "这个邮箱发送次数过多，请一小时后再试");
  const ipCount = await countOf(db, "SELECT COUNT(*) AS n FROM auth_codes WHERE ip = ? AND created_at > ?", [ip, hourAgo]);
  if (ipCount >= IP_HOURLY_MAX) throw new HttpError(429, "发送次数过多，请稍后再试");
  const dayStart = utcDayStart(now);
  const dayCount = await countOf(db, "SELECT COUNT(*) AS n FROM auth_codes WHERE channel = 'email' AND created_at >= ?", [dayStart]);
  if (dayCount >= RESEND_DAILY_MAX) throw new HttpError(429, "今天的验证码邮件已发完，请明天再试");
  const burst = await countOf(db, "SELECT COUNT(*) AS n FROM auth_codes WHERE channel = 'email' AND created_at > ?", [now - 1000]);
  if (burst >= RESEND_PER_SECOND) throw new HttpError(429, "发送太频繁，请稍后再试");
  const code = randomCode();
  const salt = randomSalt();
  const codeHash = await hashCode(pepper, salt, code);
  try {
    await channel.sendCode(email, code);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.error(JSON.stringify({ message: "otp send failed", channel: "email", error: error instanceof Error ? error.message : String(error) }));
    throw new HttpError(502, "验证码邮件发送失败，请稍后再试");
  }
  await db.batch([
    db.prepare("UPDATE auth_codes SET consumed = 1 WHERE channel = ? AND target = ? AND consumed = 0").bind("email", email),
    db.prepare("INSERT INTO auth_codes (id, channel, target, code_hash, salt, ip, expires_at, attempts, consumed, created_at) VALUES (?, 'email', ?, ?, ?, ?, ?, 0, 0, ?)")
      .bind(crypto.randomUUID(), email, codeHash, salt, ip, now + CODE_TTL_MS, now),
  ]);
  console.log(JSON.stringify({ message: "otp sent", channel: "email" }));
}

function utcDayStart(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

async function issueFamily(db: D1Database, userId: string, now: number, family: string): Promise<{ token: string; refreshToken: string; expiresAt: number }> {
  const token = randomToken();
  const refreshToken = randomToken();
  const expiresAt = now + ACCESS_MS;
  await db.batch([
    db.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at, revoked_at, kind, family) VALUES (?, ?, ?, ?, NULL, 'refresh', ?)")
      .bind(await sha256Hex(refreshToken), userId, now, now + REFRESH_MS, family),
    db.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at, revoked_at, kind, family) VALUES (?, ?, ?, ?, NULL, 'access', ?)")
      .bind(await sha256Hex(token), userId, now, expiresAt, family),
  ]);
  return { token, refreshToken, expiresAt };
}

async function bundle(db: D1Database, userId: string, issued: { token: string; refreshToken: string; expiresAt: number }, adminEmails: string): Promise<IssuedSession> {
  const email = (await emailOf(db, userId)) || "";
  return { ...issued, email, isAdmin: isAdminEmail(adminEmails, email) };
}

export async function verifyEmailCode(db: D1Database, pepper: string, rawEmail: string, rawCode: string, now: number, adminEmails = ""): Promise<IssuedSession> {
  if (!pepper || pepper.length < 8) throw new HttpError(500, "服务器未配置完成");
  const email = rawEmail.trim().toLowerCase();
  const code = rawCode.trim();
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, "验证码不正确");
  const row = await db.prepare(
    "SELECT id, code_hash, salt, expires_at, attempts, consumed FROM auth_codes WHERE channel = 'email' AND target = ? AND consumed = 0 ORDER BY created_at DESC LIMIT 1",
  ).bind(email).first<CodeRow>();
  if (!row) throw new HttpError(401, "验证码不正确");
  if (row.expires_at <= now) {
    await db.prepare("UPDATE auth_codes SET consumed = 1 WHERE id = ?").bind(row.id).run();
    throw new HttpError(401, "验证码已过期");
  }
  const ok = timingSafeHex(await hashCode(pepper, row.salt, code), row.code_hash);
  if (!ok) {
    const attempts = row.attempts + 1;
    await db.prepare("UPDATE auth_codes SET attempts = ?, consumed = ? WHERE id = ?")
      .bind(attempts, attempts >= MAX_ATTEMPTS ? 1 : 0, row.id)
      .run();
    throw new HttpError(401, attempts >= MAX_ATTEMPTS ? "验证码已作废，请重新获取" : "验证码不正确");
  }
  await db.prepare("UPDATE auth_codes SET consumed = 1 WHERE id = ?").bind(row.id).run();
  const userId = await userForIdentity(db, "email", email, now);
  return bundle(db, userId, await issueFamily(db, userId, now, crypto.randomUUID()), adminEmails);
}

type SessionRow = { user_id: string; expires_at: number; revoked_at: number | null; kind: string | null; family: string | null };

async function sessionByToken(db: D1Database, token: string): Promise<{ hash: string; row: SessionRow | null }> {
  const hash = await sha256Hex(token);
  const row = await db.prepare("SELECT user_id, expires_at, revoked_at, kind, family FROM sessions WHERE token_hash = ?")
    .bind(hash)
    .first<SessionRow>();
  return { hash, row };
}

export async function requireUser(db: D1Database, token: string | null, now: number): Promise<{ userId: string } | null> {
  if (!token) return null;
  const { row } = await sessionByToken(db, token);
  if (!row || row.revoked_at || row.expires_at <= now) return null;
  if (row.kind === "refresh") return null;
  return { userId: row.user_id };
}

/** 用刷新令牌换一对新令牌。旧的刷新令牌立即作废；拿已作废的刷新令牌再来，会把这一家全部登出。 */
export async function refreshSession(db: D1Database, rawRefresh: string, now: number, adminEmails = ""): Promise<IssuedSession> {
  const refresh = rawRefresh.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(refresh)) throw new HttpError(401, "登录已失效，请重新登录");
  const { row } = await sessionByToken(db, refresh);
  if (!row || row.kind !== "refresh" || !row.family) throw new HttpError(401, "登录已失效，请重新登录");
  if (row.revoked_at) {
    await db.prepare("UPDATE sessions SET revoked_at = ? WHERE family = ? AND revoked_at IS NULL").bind(now, row.family).run();
    throw new HttpError(401, "登录已失效，请重新登录");
  }
  if (row.expires_at <= now) throw new HttpError(401, "登录已过期，请重新登录");
  await db.prepare("UPDATE sessions SET revoked_at = ? WHERE family = ? AND revoked_at IS NULL").bind(now, row.family).run();
  return bundle(db, row.user_id, await issueFamily(db, row.user_id, now, row.family), adminEmails);
}

export async function revokeSession(db: D1Database, token: string, now: number): Promise<void> {
  const { hash, row } = await sessionByToken(db, token);
  if (row?.family) {
    await db.prepare("UPDATE sessions SET revoked_at = ? WHERE family = ? AND revoked_at IS NULL").bind(now, row.family).run();
    return;
  }
  await db.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL").bind(now, hash).run();
}

export async function deleteAccount(db: D1Database, userId: string): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM auth_codes WHERE target IN (SELECT value FROM identities WHERE user_id = ?)").bind(userId),
    db.prepare("DELETE FROM qwen_hits WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM qwen_pending WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM qwen_links WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM sync_items WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM identities WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM users WHERE id = ?").bind(userId),
  ]);
}

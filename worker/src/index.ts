import { deleteAccount, emailOf, refreshSession, requireUser, revokeSession, sendEmailCode, verifyEmailCode } from "./auth";
import { emailChannel, resendMailer, type Mailer } from "./channel";
import { allowedOrigin, bearer, clientIp, HttpError, json, log, preflight, readJson } from "./http";
import { getBarcode, putBarcode } from "./barcode";
import { freeChat } from "./ai";
import { accountView, qwenChat, qwenDisconnect, qwenPoll, qwenStart } from "./qwen";
import { getSync, parseSyncItem, putSync } from "./syncapi";

export type HandleDeps = { mailer?: Mailer; now?: () => number; fetch?: typeof fetch };

export async function handle(request: Request, env: Env, deps: HandleDeps = {}): Promise<Response> {
  const originHeader = request.headers.get("origin");
  const origin = allowedOrigin(originHeader);
  if (originHeader && !origin) return json({ error: "来源不被允许" }, 403, null);
  if (request.method === "OPTIONS") return origin ? preflight(origin) : json({ error: "来源不被允许" }, 403, null);
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const now = deps.now ? deps.now() : Date.now();
  try {
    const response = await route(request, env, deps, path, now, origin);
    log("log", { message: "request", method: request.method, path, status: response.status });
    return response;
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const message = error instanceof HttpError ? error.message : "服务器错误";
    if (!(error instanceof HttpError)) log("error", { message: "unhandled", path, error: error instanceof Error ? error.message : String(error) });
    else if (status >= 500) log("error", { message: "request failed", path, status, error: message });
    return json({ error: message }, status, origin);
  }
}

async function route(request: Request, env: Env, deps: HandleDeps, path: string, now: number, origin: string | null): Promise<Response> {
  if (request.method === "POST" && path === "/auth/send") {
    const body = await readJson(request) as { email?: unknown };
    const mailer = deps.mailer ?? resendMailer(env.RESEND_API_KEY, deps.fetch);
    await sendEmailCode(env.DB, emailChannel(mailer), env.AUTH_PEPPER, String(body.email ?? ""), clientIp(request), now);
    return json({ ok: true }, 200, origin);
  }
  if (request.method === "POST" && path === "/auth/verify") {
    const body = await readJson(request) as { email?: unknown; code?: unknown };
    const session = await verifyEmailCode(env.DB, env.AUTH_PEPPER, String(body.email ?? ""), String(body.code ?? ""), now, env.ADMIN_EMAILS || "");
    return json(session, 200, origin);
  }
  if (request.method === "POST" && path === "/auth/refresh") {
    const body = await readJson(request) as { refreshToken?: unknown };
    const session = await refreshSession(env.DB, String(body.refreshToken ?? ""), now, env.ADMIN_EMAILS || "");
    return json(session, 200, origin);
  }
  if (request.method === "GET" && path === "/me") {
    const user = await requireUser(env.DB, bearer(request), now);
    if (!user) throw new HttpError(401, "请先登录");
    return json(await accountView(env.DB, user.userId, env.ADMIN_EMAILS), 200, origin);
  }
  if (request.method === "POST" && path === "/auth/logout") {
    const token = bearer(request);
    const user = await requireUser(env.DB, token, now);
    if (!user || !token) throw new HttpError(401, "请先登录");
    await revokeSession(env.DB, token, now);
    return json({ ok: true }, 200, origin);
  }
  if (request.method === "DELETE" && path === "/account") {
    const user = await requireUser(env.DB, bearer(request), now);
    if (!user) throw new HttpError(401, "请先登录");
    await qwenDisconnect(env, deps.fetch ?? fetch, user.userId);
    await deleteAccount(env.DB, user.userId);
    return json({ ok: true }, 200, origin);
  }
  if (request.method === "POST" && path === "/ai/chat") {
    const user = await requireUser(env.DB, bearer(request), now);
    if (!user) throw new HttpError(401, "请先登录");
    const answered = await freeChat(env, deps.fetch ?? fetch, user.userId, await readJson(request), now);
    return json(answered, 200, origin);
  }
  if (path === "/qwen/start" || path === "/qwen/poll" || path === "/qwen/disconnect" || path === "/qwen/chat") {
    if (request.method !== "POST") throw new HttpError(405, "没有这个接口");
    const user = await requireUser(env.DB, bearer(request), now);
    if (!user) throw new HttpError(401, "请先登录");
    const fetchImpl = deps.fetch ?? fetch;
    if (path === "/qwen/start") return json(await qwenStart(env, fetchImpl, user.userId, now), 200, origin);
    if (path === "/qwen/poll") return json(await qwenPoll(env, fetchImpl, user.userId, now), 200, origin);
    if (path === "/qwen/disconnect") {
      await qwenDisconnect(env, fetchImpl, user.userId);
      return json({ ok: true }, 200, origin);
    }
    const answered = await qwenChat(env, fetchImpl, user.userId, await readJson(request), now);
    return json(answered, 200, origin);
  }
  const barcodePath = /^\/barcode\/(\d{8,14})$/.exec(path);
  if (barcodePath) {
    const code = barcodePath[1];
    if (request.method === "GET") return json(await getBarcode(env.DB, code, clientIp(request), now), 200, origin);
    if (request.method === "POST") {
      const user = await requireUser(env.DB, bearer(request), now);
      if (!user) throw new HttpError(401, "请先登录");
      return json(await putBarcode(env.DB, user.userId, code, await readJson(request), now), 200, origin);
    }
  }
  if (path === "/sync") {
    const user = await requireUser(env.DB, bearer(request), now);
    if (!user) throw new HttpError(401, "请先登录");
    if (request.method === "GET") {
      const items = await getSync(env.DB, user.userId);
      return json({ items, serverTime: now, email: await emailOf(env.DB, user.userId) }, 200, origin);
    }
    if (request.method === "PUT") {
      const body = await readJson(request) as { items?: unknown };
      if (!Array.isArray(body.items)) throw new HttpError(400, "请求格式不对");
      const items = body.items.map((item) => parseSyncItem(item, now));
      const stored = await putSync(env.DB, user.userId, items);
      return json({ ok: true, stored }, 200, origin);
    }
  }
  throw new HttpError(404, "没有这个接口");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handle(request, env);
  },
} satisfies ExportedHandler<Env>;

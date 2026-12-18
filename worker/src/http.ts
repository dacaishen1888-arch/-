export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const PAGE_ORIGINS = new Set(["https://kcal.9527.pro", "https://dacaishen1888-arch.github.io"]);

export function allowedOrigin(origin: string | null): string | null {
  if (!origin) return null;
  if (PAGE_ORIGINS.has(origin)) return origin;
  let url: URL;
  try { url = new URL(origin); } catch { return null; }
  if (url.protocol !== "http:") return null;
  const host = url.hostname;
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") return origin;
  return null;
}

export function json(body: unknown, status: number, origin: string | null, extra?: HeadersInit): Response {
  const headers = new Headers(extra);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  if (origin) {
    headers.set("access-control-allow-origin", origin);
    headers.set("vary", "origin");
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export function preflight(origin: string): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET, PUT, POST, DELETE, OPTIONS",
      "access-control-allow-headers": "Content-Type, Authorization",
      "access-control-max-age": "86400",
      "vary": "origin",
      "cache-control": "no-store",
    },
  });
}

export async function readJson(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") || "0");
  if (declared > 3_000_000) throw new HttpError(413, "请求过大");
  const text = await request.text();
  if (text.length > 3_000_000) throw new HttpError(413, "请求过大");
  if (!text) return {};
  try { return JSON.parse(text) as unknown; } catch { throw new HttpError(400, "请求格式不对"); }
}

export function bearer(request: Request): string | null {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+([0-9a-f]{64})$/i.exec(header);
  return match ? match[1].toLowerCase() : null;
}

export function clientIp(request: Request): string {
  const ip = (request.headers.get("cf-connecting-ip") || "").trim();
  return ip.slice(0, 64) || "unknown";
}

export function log(level: "log" | "error", fields: Record<string, unknown>): void {
  const line = JSON.stringify(fields);
  if (level === "error") console.error(line);
  else console.log(line);
}

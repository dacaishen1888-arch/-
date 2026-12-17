import { env } from "cloudflare:workers";
import sql from "../migrations/0001_init.sql?raw";
import barcodes from "../migrations/0002_barcodes.sql?raw";
import type { Mailer, OutboundMail } from "../src/channel";
import { handle, type HandleDeps } from "../src/index";

export async function resetDb(): Promise<void> {
  const statements = `${sql}\n${barcodes}`
    .replace(/--[^\n]*/g, "")
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  for (const statement of statements) await env.DB.prepare(statement).run();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sync_items"),
    env.DB.prepare("DELETE FROM sessions"),
    env.DB.prepare("DELETE FROM auth_codes"),
    env.DB.prepare("DELETE FROM identities"),
    env.DB.prepare("DELETE FROM users"),
    env.DB.prepare("DELETE FROM barcodes"),
    env.DB.prepare("DELETE FROM barcode_events"),
  ]);
}

export function api(path: string, opts: {
  method?: string;
  body?: unknown;
  token?: string;
  origin?: string;
  ip?: string;
  deps: HandleDeps;
}): Promise<Response> {
  const headers = new Headers();
  if (opts.body !== undefined) headers.set("content-type", "application/json");
  if (opts.token) headers.set("authorization", `Bearer ${opts.token}`);
  headers.set("cf-connecting-ip", opts.ip || "203.0.113.10");
  if (opts.origin) headers.set("origin", opts.origin);
  return handle(new Request(`https://kcal-api.9527.pro${path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  }), env, opts.deps);
}

export function recordingMailer(sent: OutboundMail[]): Mailer {
  return { async send(mail) { sent.push(mail); } };
}

export function codeIn(text: string): string {
  const found = text.match(/\d{6}/);
  if (!found) throw new Error("邮件里没有验证码");
  return found[0];
}

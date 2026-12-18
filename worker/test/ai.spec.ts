import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { api, codeIn, recordingMailer, resetDb } from "./helpers";
import type { OutboundMail } from "../src/channel";

let now = 1_700_000_000_000;
let sent: OutboundMail[] = [];
const SECRET = "zhipu-test-key-not-real";

function mailDeps(fetchImpl?: typeof fetch) {
  return { mailer: recordingMailer(sent), now: () => now, fetch: fetchImpl };
}

async function login(): Promise<string> {
  const sentRes = await api("/auth/send", { method: "POST", body: { email: "a@b.cn" }, deps: mailDeps() });
  expect(sentRes.status).toBe(200);
  const code = codeIn(sent[sent.length - 1].text);
  const verified = await api("/auth/verify", { method: "POST", body: { email: "a@b.cn", code }, deps: mailDeps() });
  expect(verified.status).toBe(200);
  return ((await verified.json()) as { token: string }).token;
}

function zhipuFetch(seen: { model?: string; thinking?: unknown; auth?: string | null }[]) {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.includes("open.bigmodel.cn")) return new Response(`unexpected ${url}`, { status: 500 });
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body));
    seen.push({ model: body.model, thinking: body.thinking, auth: headers.get("authorization") });
    expect(headers.get("authorization")).toBe(`Bearer ${SECRET}`);
    expect(JSON.stringify(body)).not.toContain(SECRET);
    return Response.json({ choices: [{ message: { content: body.model === "glm-4.6v-flash" ? "看到米饭" : "文本回复" } }] });
  };
}

describe("free built-in AI", () => {
  beforeEach(async () => {
    now = 1_700_000_000_000;
    sent = [];
    (env as { ZHIPU_API_KEY?: string; AI?: unknown }).ZHIPU_API_KEY = "";
    (env as { AI?: unknown }).AI = undefined;
    await resetDb();
  });

  it("requires a login", async () => {
    const res = await api("/ai/chat", { method: "POST", body: { messages: [{ role: "user", content: "你好" }] }, deps: mailDeps() });
    expect(res.status).toBe(401);
  });

  it("returns 503 when the server key is missing and does not call upstream", async () => {
    const token = await login();
    let called = false;
    const res = await api("/ai/chat", {
      method: "POST",
      token,
      body: { messages: [{ role: "user", content: "你好" }] },
      deps: mailDeps(async () => { called = true; return new Response("no"); }),
    });
    expect(res.status).toBe(503);
    const body = await res.json() as { error: string };
    expect(body.error).toContain("免费 AI");
    expect(JSON.stringify(body)).not.toContain(SECRET);
    expect(called).toBe(false);
  });

  it("sends text to glm-4.7-flash with thinking disabled and pictures to glm-4.6v-flash", async () => {
    (env as { ZHIPU_API_KEY?: string }).ZHIPU_API_KEY = SECRET;
    const token = await login();
    const seen: { model?: string; thinking?: unknown }[] = [];
    const text = await api("/ai/chat", {
      method: "POST",
      token,
      body: { messages: [{ role: "user", content: "你好" }] },
      deps: mailDeps(zhipuFetch(seen)),
    });
    expect(text.status).toBe(200);
    const textJson = await text.json() as { content: string; model: string };
    expect(textJson).toEqual({ content: "文本回复", model: "glm-4.7-flash" });
    expect(seen[0]).toMatchObject({ model: "glm-4.7-flash", thinking: { type: "disabled" } });
    expect(JSON.stringify(textJson)).not.toContain(SECRET);

    const photo = await api("/ai/chat", {
      method: "POST",
      token,
      body: { messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/jpeg;base64,aaaa" } }, { type: "text", text: "这是什么" }] }] },
      deps: mailDeps(zhipuFetch(seen)),
    });
    expect(photo.status).toBe(200);
    expect(await photo.json()).toEqual({ content: "看到米饭", model: "glm-4.6v-flash" });
    expect(seen[1]?.model).toBe("glm-4.6v-flash");
    expect(seen[1]?.thinking).toBeUndefined();
  });

  it("switches to glm-4-flash-250414 when glm-4.7-flash returns 429 code 1305", async () => {
    (env as { ZHIPU_API_KEY?: string }).ZHIPU_API_KEY = SECRET;
    const token = await login();
    const seen: { model?: string; thinking?: unknown }[] = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      seen.push({ model: body.model, thinking: body.thinking });
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${SECRET}`);
      if (body.model === "glm-4.7-flash") {
        return Response.json({ error: { code: "1305", message: "该模型当前访问量过大" } }, { status: 429 });
      }
      expect(body.model).toBe("glm-4-flash-250414");
      expect(body.thinking).toBeUndefined();
      return Response.json({ choices: [{ message: { content: "兜底回复" } }] });
    };
    const res = await api("/ai/chat", {
      method: "POST",
      token,
      body: { messages: [{ role: "user", content: "你好" }] },
      deps: mailDeps(fetchImpl),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ content: "兜底回复", model: "glm-4-flash-250414" });
    expect(seen.map((item) => item.model)).toEqual(["glm-4.7-flash", "glm-4-flash-250414"]);
    expect(seen[0]?.thinking).toEqual({ type: "disabled" });
  });

  it("switches to the next free vision model after a 429", async () => {
    (env as { ZHIPU_API_KEY?: string }).ZHIPU_API_KEY = SECRET;
    const token = await login();
    const seen: string[] = [];
    const fetchImpl = async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      seen.push(body.model);
      expect(body.thinking).toBeUndefined();
      if (body.model === "glm-4.6v-flash") return Response.json({ error: { code: "1305", message: "该模型当前访问量过大" } }, { status: 429 });
      return Response.json({ choices: [{ message: { content: "看到了" } }] });
    };
    const res = await api("/ai/chat", {
      method: "POST",
      token,
      body: { messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/jpeg;base64,aaaa" } }, { type: "text", text: "这是什么" }] }] },
      deps: mailDeps(fetchImpl),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ content: "看到了", model: "glm-4v-flash" });
    expect(seen).toEqual(["glm-4.6v-flash", "glm-4v-flash"]);
  });

  it("rate limits a user after 20 calls in the same minute", async () => {
    (env as { ZHIPU_API_KEY?: string }).ZHIPU_API_KEY = SECRET;
    const token = await login();
    const fetchImpl = zhipuFetch([]);
    for (let i = 0; i < 20; i++) {
      const res = await api("/ai/chat", { method: "POST", token, body: { messages: [{ role: "user", content: "你好" }] }, deps: mailDeps(fetchImpl) });
      expect(res.status).toBe(200);
    }
    const blocked = await api("/ai/chat", { method: "POST", token, body: { messages: [{ role: "user", content: "你好" }] }, deps: mailDeps(fetchImpl) });
    expect(blocked.status).toBe(429);
    expect(((await blocked.json()) as { error: string }).error).toContain("一分钟");
  });

  it("falls back to Workers AI when every free Zhipu model returns 429", async () => {
    (env as { ZHIPU_API_KEY?: string }).ZHIPU_API_KEY = SECRET;
    const seen: string[] = [];
    const models: string[] = [];
    (env as { AI?: { run: (model: string, input: Record<string, unknown>) => Promise<unknown> } }).AI = {
      async run(model, input) {
        models.push(model);
        const messages = (input.messages as { content?: string }[]) || [];
        expect(messages.some((item) => item.content === "记一下卧推")).toBe(true);
        return { response: "工人回复" };
      },
    };
    const token = await login();
    const res = await api("/ai/chat", {
      method: "POST",
      token,
      body: { messages: [{ role: "user", content: "记一下卧推" }] },
      deps: mailDeps(async (_input, init) => {
        const body = JSON.parse(String(init?.body));
        seen.push(body.model);
        return Response.json({ error: { code: "1305", message: "该模型当前访问量过大" } }, { status: 429 });
      }),
    });
    expect(res.status).toBe(200);
    const json = await res.json() as { content: string; model: string };
    expect(json).toEqual({ content: "工人回复", model: "@cf/qwen/qwen2.5-coder-32b-instruct" });
    expect(seen).toEqual(["glm-4.7-flash", "glm-4-flash-250414", "glm-z1-flash"]);
    expect(models).toEqual(["@cf/qwen/qwen2.5-coder-32b-instruct"]);
    expect(JSON.stringify(json)).not.toContain(SECRET);
  });

  it("uses Workers AI when the Zhipu key is missing and normalizes choices", async () => {
    let called = false;
    (env as { AI?: { run: (model: string, input: Record<string, unknown>) => Promise<unknown> } }).AI = {
      async run() {
        return { choices: [{ message: { content: "选择回复" } }] };
      },
    };
    const token = await login();
    const res = await api("/ai/chat", {
      method: "POST",
      token,
      body: { messages: [{ role: "user", content: "你好" }] },
      deps: mailDeps(async () => { called = true; return new Response("no"); }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ content: "选择回复", model: "@cf/qwen/qwen2.5-coder-32b-instruct" });
    expect(called).toBe(false);
  });

  it("returns 503 when Zhipu is exhausted and Workers AI is missing or fails", async () => {
    (env as { ZHIPU_API_KEY?: string }).ZHIPU_API_KEY = SECRET;
    const token = await login();
    const exhausted = await api("/ai/chat", {
      method: "POST",
      token,
      body: { messages: [{ role: "user", content: "你好" }] },
      deps: mailDeps(async () => Response.json({ error: { message: "busy" } }, { status: 503 })),
    });
    expect(exhausted.status).toBe(503);
    expect(((await exhausted.json()) as { error: string }).error).toContain("免费 AI");

    (env as { AI?: { run: (model: string, input: Record<string, unknown>) => Promise<unknown> } }).AI = {
      async run() { throw new Error("workers down"); },
    };
    const both = await api("/ai/chat", {
      method: "POST",
      token,
      body: { messages: [{ role: "user", content: "你好" }] },
      deps: mailDeps(async () => { throw new Error("network"); }),
    });
    expect(both.status).toBe(503);
  });
});

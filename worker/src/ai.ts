import { HttpError } from "./http";
import { hit, sanitizeMessages } from "./qwen";

const ZHIPU_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions";
/** 只在永久免费模型之间切换，绝不使用付费模型。 */
const TEXT_MODELS = ["glm-4.7-flash", "glm-4-flash-250414", "glm-z1-flash"] as const;
const VISION_MODELS = ["glm-4.6v-flash", "glm-4v-flash"] as const;
const THINKING_OFF = new Set<string>(["glm-4.7-flash", "glm-z1-flash"]);
const PER_MINUTE = 20;
const PER_DAY = 300;

type FetchImpl = typeof fetch;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text?: string }).text || "") : "")).join("");
}

function hideKey(message: string, key: string): string {
  return key ? message.split(key).join("（Key 已隐藏）") : message;
}

function shouldSwitch(status: number): boolean {
  return status === 429 || status >= 500;
}

async function callFreeModel(fetchImpl: FetchImpl, key: string, model: string, messages: unknown[]): Promise<{ ok: true; content: string } | { ok: false; retry: boolean; detail: string }> {
  const payload: Record<string, unknown> = { model, temperature: 0.2, max_tokens: 2048, messages };
  if (THINKING_OFF.has(model)) payload.thinking = { type: "disabled" };
  let res: Response;
  try {
    res = await fetchImpl(ZHIPU_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify(payload),
    });
  } catch {
    return { ok: false, retry: true, detail: "连不上免费 AI，请稍后再试" };
  }
  const text = await res.text();
  let parsed: unknown = {};
  if (text) {
    try { parsed = JSON.parse(text) as unknown; } catch { parsed = { unparsed: true }; }
  }
  if (!res.ok) {
    const err = asRecord(asRecord(parsed).error);
    const detail = hideKey(String(err.message || asRecord(parsed).error || ""), key).slice(0, 180);
    return { ok: false, retry: shouldSwitch(res.status), detail: detail || `HTTP ${res.status}` };
  }
  const choices = asRecord(parsed).choices;
  const choice = Array.isArray(choices) ? asRecord(choices[0]) : {};
  const message = asRecord(choice.message);
  const content = contentText(message.content) || contentText(message.reasoning_content);
  if (!content.trim()) return { ok: false, retry: false, detail: "免费 AI 返回了空内容，请再试一次" };
  return { ok: true, content };
}

/** 智谱文本模型都失败，或没配 Key 时，按这个顺序试 Cloudflare Workers AI。只用于纯文本。 */
const WORKERS_MODELS = ["@cf/qwen/qwen2.5-coder-32b-instruct", "@cf/qwen/qwen1.5-14b-chat-awq", "@cf/meta/llama-3.1-8b-instruct-fast"] as const;
const UNAVAILABLE = "免费 AI 暂时不可用，请稍后再试";

export type WorkersAiBinding = { run: (model: string, input: Record<string, unknown>) => Promise<unknown> };

function workersText(value: unknown): string {
  if (typeof value === "string" && value.trim()) return value.trim();
  const rec = asRecord(value);
  if (typeof rec.response === "string" && rec.response.trim()) return rec.response.trim();
  const nested = asRecord(rec.result);
  if (typeof nested.response === "string" && nested.response.trim()) return nested.response.trim();
  const choices = Array.isArray(rec.choices) ? rec.choices : Array.isArray(nested.choices) ? nested.choices : [];
  const choice = asRecord(choices[0]);
  const message = asRecord(choice.message);
  const content = contentText(message.content) || (typeof choice.text === "string" ? choice.text : "") || (typeof rec.result === "string" ? rec.result : "");
  return content.trim();
}

function workersMessages(messages: unknown[]): { role: string; content: string }[] {
  return messages.map((item) => {
    const rec = asRecord(item);
    const role = rec.role === "system" || rec.role === "assistant" || rec.role === "user" ? rec.role : "";
    const content = contentText(rec.content);
    return { role, content };
  }).filter((item) => item.role && item.content);
}

async function callWorkers(ai: WorkersAiBinding, messages: unknown[]): Promise<{ content: string; model: string } | null> {
  const chat = workersMessages(messages);
  if (!chat.length) return null;
  for (const model of WORKERS_MODELS) {
    try {
      const content = workersText(await ai.run(model, { messages: chat }));
      if (content) return { content, model };
    } catch { /* 换下一个免费 Workers 模型 */ }
  }
  return null;
}

/** 登录用户的免费识别。Key 只存在 Worker Secret，响应里不会带回。智谱失败后可用 Workers AI 兜底纯文本。 */
export async function freeChat(env: { DB: D1Database; ZHIPU_API_KEY?: string; AI?: WorkersAiBinding }, fetchImpl: FetchImpl, userId: string, raw: unknown, now: number): Promise<{ content: string; model: string }> {
  await hit(env.DB, userId, "ai", now, 60_000, PER_MINUTE, "免费识别太频繁，请一分钟后再试");
  await hit(env.DB, userId, "ai-day", now, 24 * 60 * 60_000, PER_DAY, "今天的免费识别次数已用完，请明天再试");
  const key = (env.ZHIPU_API_KEY || "").trim();
  const workers = env.AI;
  if (!key && !workers) throw new HttpError(503, UNAVAILABLE);
  const body = asRecord(raw);
  const { messages, vision } = sanitizeMessages(body.messages);
  if (vision) {
    if (!key) throw new HttpError(503, UNAVAILABLE);
    let last = "免费 AI 没有完成这次识别，请稍后再试";
    for (const model of VISION_MODELS) {
      const result = await callFreeModel(fetchImpl, key, model, messages);
      if (result.ok) return { content: result.content, model };
      last = result.detail;
      if (!result.retry) break;
    }
    throw new HttpError(502, last.startsWith("免费 AI") || last.startsWith("连不上") ? last : `免费 AI 没有完成这次识别：${last}`);
  }
  let retryable = !key;
  let last = UNAVAILABLE;
  if (key) {
    for (const model of TEXT_MODELS) {
      const result = await callFreeModel(fetchImpl, key, model, messages);
      if (result.ok) return { content: result.content, model };
      last = result.detail;
      retryable = result.retry;
      if (!result.retry) break;
    }
  }
  if (retryable && workers) {
    const backed = await callWorkers(workers, messages);
    if (backed) return backed;
    throw new HttpError(503, UNAVAILABLE);
  }
  if (!key || retryable) throw new HttpError(503, UNAVAILABLE);
  throw new HttpError(502, last.startsWith("免费 AI") || last.startsWith("连不上") ? last : `免费 AI 没有完成这次识别：${last}`);
}

import { HttpError } from "./http";
import { hit, sanitizeMessages } from "./qwen";

const ZHIPU_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions";
const TEXT_MODEL = "glm-4.7-flash";
const VISION_MODEL = "glm-4.6v-flash";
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

/** 登录用户的免费识别。Key 只存在 Worker Secret，响应里不会带回。 */
export async function freeChat(env: { DB: D1Database; ZHIPU_API_KEY?: string }, fetchImpl: FetchImpl, userId: string, raw: unknown, now: number): Promise<{ content: string; model: string }> {
  const key = (env.ZHIPU_API_KEY || "").trim();
  if (!key) throw new HttpError(503, "免费 AI 暂时不可用，请稍后再试");
  await hit(env.DB, userId, "ai", now, 60_000, PER_MINUTE, "免费识别太频繁，请一分钟后再试");
  await hit(env.DB, userId, "ai-day", now, 24 * 60 * 60_000, PER_DAY, "今天的免费识别次数已用完，请明天再试");
  const body = asRecord(raw);
  const { messages, vision } = sanitizeMessages(body.messages);
  const model = vision ? VISION_MODEL : TEXT_MODEL;
  const payload: Record<string, unknown> = { model, temperature: 0.2, max_tokens: 2048, messages };
  if (!vision) payload.thinking = { type: "disabled" };
  let res: Response;
  try {
    res = await fetchImpl(ZHIPU_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new HttpError(502, "连不上免费 AI，请稍后再试");
  }
  const text = await res.text();
  let parsed: unknown = {};
  if (text) {
    try { parsed = JSON.parse(text) as unknown; } catch { parsed = { unparsed: true }; }
  }
  if (!res.ok) {
    const err = asRecord(asRecord(parsed).error);
    const detail = hideKey(String(err.message || asRecord(parsed).error || ""), key).slice(0, 180);
    throw new HttpError(502, detail ? `免费 AI 没有完成这次识别：${detail}` : "免费 AI 没有完成这次识别，请稍后再试");
  }
  const choices = asRecord(parsed).choices;
  const choice = Array.isArray(choices) ? asRecord(choices[0]) : {};
  const message = asRecord(choice.message);
  const content = contentText(message.content) || contentText(message.reasoning_content);
  if (!content.trim()) throw new HttpError(502, "免费 AI 返回了空内容，请再试一次");
  return { content, model };
}

import { callAiRaw, loadAi, normalizeAi, type AiCfg } from "./aiChat";
import { dashscopeChat, loadQwenKey } from "./qwenKey";
import { requireLogin } from "./requireLogin";
import { getEngine } from "./sync";

export class AiNeedConnect extends Error {
  constructor() {
    super("连接千问账号后可用");
    this.name = "AiNeedConnect";
  }
}

export type ChatMessage = { role: string; content: unknown };
export type ChatArgs = {
  messages: ChatMessage[];
  images?: string[];
  vision?: boolean;
  timeoutMs?: number;
  /** zhipu 只测智谱本身。auto 按账号选择。 */
  provider?: "auto" | "zhipu";
  cfg?: AiCfg;
};

export type ChatResult = { text: string; provider: "qwen" | "zhipu"; notice?: string };
export type AiRoute = "legacy" | "builtin" | "qwen" | "qwen-key" | "zhipu" | "qwen-zhipu" | "qwen-key-zhipu" | "need-qwen" | "need-zhipu";

function hasZhipuKey(cfg?: AiCfg): boolean {
  return !!(cfg || loadAi()).key.trim();
}

/** 已登录默认走服务端免费模型。本机百炼 Key 或已连接的千问只作为高级覆盖。 */
export function aiRoute(): AiRoute {
  const engine = getEngine();
  const loggedIn = engine.status().loggedIn;
  const ownKey = !!loadQwenKey();
  if (!loggedIn) return ownKey ? "qwen-key" : "legacy";
  const profile = engine.profile();
  if (ownKey && profile.isAdmin) return "qwen-key-zhipu";
  if (ownKey) return "qwen-key";
  if (profile.qwenLinked && profile.isAdmin) return "qwen-zhipu";
  if (profile.qwenLinked) return "qwen";
  return "builtin";
}

export function showZhipuSettings(): boolean {
  const engine = getEngine();
  if (!engine.status().loggedIn) return !requireLogin();
  return engine.profile().isAdmin;
}

export function currentProviderLabel(): string {
  const route = aiRoute();
  if (route === "builtin") return "免费内置";
  if (route === "qwen" || route === "qwen-zhipu" || route === "qwen-key" || route === "qwen-key-zhipu") return "千问";
  if (route === "zhipu" || (route === "legacy" && hasZhipuKey())) return "智谱";
  return "未连接";
}

function attachImages(messages: ChatMessage[], images?: string[]): ChatMessage[] {
  if (!images?.length) return messages;
  const next = messages.map((message) => ({ ...message }));
  let index = -1;
  for (let i = next.length - 1; i >= 0; i--) if (next[i].role === "user") { index = i; break; }
  if (index < 0) next.push({ role: "user", content: "" });
  const at = index < 0 ? next.length - 1 : index;
  const current = next[at].content;
  const parts: unknown[] = [];
  if (typeof current === "string" && current) parts.push({ type: "text", text: current });
  else if (Array.isArray(current)) parts.push(...current);
  for (const url of images) {
    if (parts.some((part) => part && typeof part === "object" && (part as { image_url?: { url?: string } }).image_url?.url === url)) continue;
    parts.push({ type: "image_url", image_url: { url } });
  }
  next[at] = { role: "user", content: parts };
  return next;
}

async function zhipuChat(args: ChatArgs): Promise<string> {
  const cfg = normalizeAi(args.cfg || loadAi());
  const messages = attachImages(args.messages, args.images);
  const vision = !!args.vision || !!args.images?.length;
  return callAiRaw(cfg, messages, vision ? cfg.vm : cfg.tm, { vision, timeoutMs: args.timeoutMs });
}

export async function chat(args: ChatArgs): Promise<ChatResult> {
  const messages = attachImages(args.messages, args.images);
  const vision = !!args.vision || !!args.images?.length;
  const prepared = { ...args, messages, vision };
  if (args.provider === "zhipu") {
    const engine = getEngine();
    if (engine.status().loggedIn && !engine.profile().isAdmin) throw new AiNeedConnect();
    return { text: await zhipuChat(prepared), provider: "zhipu" };
  }
  const route = aiRoute();
  if (route === "legacy" || route === "zhipu") return { text: await zhipuChat(prepared), provider: "zhipu" };
  if (route === "builtin") {
    const json = await getEngine().authed("/ai/chat", { messages });
    const text = typeof json.content === "string" ? json.content : "";
    if (!text.trim()) throw new Error("免费 AI 返回了空内容，请再试一次");
    return { text, provider: "zhipu" };
  }
  if (route === "need-zhipu") throw new Error("还没有可用的模型。请连接千问账号，或在 AI 服务里填写智谱 Key。");
  if (route === "need-qwen") throw new AiNeedConnect();
  const viaKey = route === "qwen-key" || route === "qwen-key-zhipu";
  try {
    if (viaKey) return { text: await dashscopeChat({ key: loadQwenKey(), messages, vision, timeoutMs: args.timeoutMs }), provider: "qwen" };
    const model = "qwen3.8-flash";
    const json = await getEngine().authed("/qwen/chat", { messages, model });
    const text = typeof json.content === "string" ? json.content : "";
    if (!text.trim()) throw new Error("千问返回了空内容，请再试一次");
    return { text, provider: "qwen" };
  } catch (error) {
    if (error instanceof AiNeedConnect) throw error;
    const message = error instanceof Error && error.message ? error.message : "千问调用失败";
    const canFallback = (route === "qwen-zhipu" || route === "qwen-key-zhipu") && hasZhipuKey(args.cfg);
    if (!canFallback) {
      if (route === "qwen-zhipu" || route === "qwen-key-zhipu") throw new Error(`${message}。还没有填写智谱 Key，无法改用智谱。`);
      throw new Error(message);
    }
    try {
      const text = await zhipuChat(prepared);
      return { text, provider: "zhipu", notice: `千问暂时不可用，已改用智谱。${message}` };
    } catch (zhipuError) {
      const zhipuMessage = zhipuError instanceof Error ? zhipuError.message : "智谱调用失败";
      throw new Error(`千问暂时不可用：${message}。智谱也失败了：${zhipuMessage}`);
    }
  }
}

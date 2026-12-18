import { useState, type ChangeEvent } from "react";

/** 阿里云百炼 API Key 只放本机，不进备份、不进云同步。 */
export const QWEN_KEY_STORAGE = "fl_qwen_key";
export const DASHSCOPE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions";
export const QWEN_TEXT_MODEL = "qwen-plus";
export const QWEN_VISION_MODEL = "qwen-vl-plus";

export function loadQwenKey(): string {
  try { return (localStorage.getItem(QWEN_KEY_STORAGE) || "").trim(); }
  catch { return ""; }
}

export function saveQwenKey(key: string): void {
  const value = key.trim();
  try {
    if (value) localStorage.setItem(QWEN_KEY_STORAGE, value);
    else localStorage.removeItem(QWEN_KEY_STORAGE);
  } catch { /* 存不下就只留在这次输入里 */ }
}

export function clearQwenKey(): void {
  try { localStorage.removeItem(QWEN_KEY_STORAGE); } catch { /* ignore */ }
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text?: string }).text || "") : "")).join("");
}

function hideKey(message: string, key: string): string {
  return key ? message.split(key).join("（Key 已隐藏）") : message;
}

/** 浏览器直连百炼兼容接口。预检允许任意 Origin 的 POST，以及 authorization / content-type。 */
export async function dashscopeChat(args: {
  key: string;
  messages: { role: string; content: unknown }[];
  vision?: boolean;
  timeoutMs?: number;
}): Promise<string> {
  const key = args.key.trim();
  if (!key) throw new Error("还没有填写阿里云百炼 API Key");
  const model = args.vision ? QWEN_VISION_MODEL : QWEN_TEXT_MODEL;
  let response: Response;
  try {
    response = await fetch(DASHSCOPE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, temperature: 0.2, max_tokens: 2048, messages: args.messages }),
      signal: AbortSignal.timeout(args.timeoutMs ?? (args.vision ? 45000 : 25000)),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") throw new Error("连接阿里云百炼超时，请检查网络后再试");
    throw new Error("连不上阿里云百炼。请检查网络后再试");
  }
  const raw = typeof response.text === "function" ? await response.text() : "";
  if (!response.ok) {
    let detail = "";
    try {
      const err = JSON.parse(raw)?.error;
      detail = typeof err === "string" ? err : String(err?.message || "");
    } catch { detail = raw.replace(/\s+/g, " ").trim().slice(0, 180); }
    throw new Error(hideKey(`千问返回 HTTP ${response.status}${detail ? `：${detail}` : ""}`, key));
  }
  let json: { choices?: { message?: { content?: unknown } }[] } | null = null;
  try { json = raw ? JSON.parse(raw) as { choices?: { message?: { content?: unknown } }[] } : null; } catch { json = null; }
  const text = contentText(json?.choices?.[0]?.message?.content);
  if (!text.trim()) throw new Error("千问返回了空内容，请再试一次");
  return text;
}

export function QwenKeyBox({ onChange }: { onChange?: () => void }) {
  const [key, setKey] = useState(loadQwenKey);
  const [saved, setSaved] = useState(() => !!loadQwenKey());
  const persist = () => {
    saveQwenKey(key);
    setSaved(!!key.trim());
    onChange?.();
  };
  const clear = () => {
    clearQwenKey();
    setKey("");
    setSaved(false);
    onChange?.();
  };
  return (
    <div data-testid="qwen-key-box" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <strong style={{ color: "#fff" }}>阿里云百炼 / 千问 API Key</strong>
      <p data-testid="qwen-key-hint" style={{ margin: 0, color: "#cbb6c0", fontSize: 13, lineHeight: 1.45 }}>在阿里云百炼控制台创建 Key，仅保存在本机，不会上传服务器。</p>
      <input data-testid="qwen-api-key" type="password" autoComplete="off" value={key} placeholder="粘贴 sk- 开头的 Key" onChange={(e: ChangeEvent<HTMLInputElement>) => setKey(e.target.value.trim())} style={{ minHeight: 44, width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 10, border: "1px solid #5c3c48", background: "#140c10", color: "#fff", fontSize: 16 }} />
      <div style={{ display: "flex", flexWrap: "nowrap", gap: 8 }}>
        <button type="button" data-testid="qwen-api-save" onClick={persist} style={{ flex: "1 1 auto", minHeight: 44, padding: "0 12px", borderRadius: 10, border: "none", background: "#c42a62", color: "#fff", fontSize: 15, fontWeight: 700, whiteSpace: "nowrap" }}>保存 Key</button>
        <button type="button" data-testid="qwen-api-clear" onClick={clear} style={{ flex: "none", minHeight: 44, padding: "0 12px", borderRadius: 10, border: "1px solid #5c3c48", background: "#24161c", color: "#fff", fontSize: 15, whiteSpace: "nowrap" }}>清除 Key</button>
      </div>
      {saved ? <p data-testid="qwen-key-saved" style={{ margin: 0, color: "#f6e7c1", fontSize: 13 }}>已保存在本机，对话会走你自己的千问。</p> : null}
    </div>
  );
}

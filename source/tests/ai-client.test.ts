import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiNeedConnect, chat, currentProviderLabel, showZhipuSettings } from "../src/aiClient";
import { DASHSCOPE_URL, QWEN_KEY_STORAGE, QWEN_TEXT_MODEL, QWEN_VISION_MODEL } from "../src/qwenKey";
import { SYNC_STATE_KEY } from "../src/sync";

function session(extra: Record<string, unknown> = {}) {
  localStorage.setItem(SYNC_STATE_KEY, JSON.stringify({
    token: "a".repeat(64),
    refreshToken: "b".repeat(64),
    accessExpiresAt: Date.now() + 3_600_000,
    email: "a@b.cn",
    isAdmin: false,
    qwenLinked: false,
    qwenMemberType: null,
    qwenPaid: false,
    bootstrapped: true,
    lastSyncAt: null,
    lastError: null,
    soft: false,
    queue: [],
    clocks: {},
    ...extra,
  }));
}

describe("ai client", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("keeps the zhipu key for a logged-out phone", async () => {
    localStorage.setItem("fl_ai", JSON.stringify({ key: "test-key", base: "https://example.test/v4", tm: "glm-4.7-flash", vm: "glm-4.6v-flash" }));
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "连通" } }] }) }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await chat({ messages: [{ role: "user", content: "你好" }] });
    expect(result.provider).toBe("zhipu");
    expect(String(fetchMock.mock.calls[0][0])).toContain("example.test");
    expect(showZhipuSettings()).toBe(true);
    expect(currentProviderLabel()).toBe("智谱");
  });

  it("lets a logged-in user talk with the free built-in model and ignores a saved zhipu key", async () => {
    session();
    localStorage.setItem("fl_ai", JSON.stringify({ key: "secret-key", base: "https://example.test/v4", tm: "glm-4.7-flash", vm: "glm-4.6v-flash" }));
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ content: "免费回复" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await chat({ messages: [{ role: "user", content: "你好" }] });
    expect(result).toEqual({ text: "免费回复", provider: "zhipu" });
    expect(String(fetchMock.mock.calls[0][0])).toContain("/ai/chat");
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("example.test");
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body.messages[0].content).toBe("你好");
    expect(JSON.stringify(body)).not.toContain("secret-key");
    expect(showZhipuSettings()).toBe(false);
    expect(currentProviderLabel()).toBe("免费内置");
  });

  it("sends a connected account to qwen and does not fall back for a normal user", async () => {
    session({ qwenLinked: true, qwenPaid: true, qwenMemberType: "plus" });
    localStorage.setItem("fl_ai", JSON.stringify({ key: "secret-key", base: "https://example.test/v4", tm: "glm-4.7-flash", vm: "glm-4.6v-flash" }));
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/qwen/chat")) return new Response(JSON.stringify({ error: "这个千问账号不是 Plus/Pro 订阅" }), { status: 402 });
      return new Response(JSON.stringify({ choices: [{ message: { content: "不该走到智谱" } }] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(chat({ messages: [{ role: "user", content: "米饭" }], images: ["data:image/jpeg;base64,aaaa"] })).rejects.toThrow(/Plus\/Pro|千问/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/qwen/chat");
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body.model).toBe("qwen3.8-flash");
    expect(JSON.stringify(body.messages)).toContain("data:image/jpeg");
  });

  it("lets an admin fall back from qwen to zhipu", async () => {
    session({ isAdmin: true, qwenLinked: true, qwenPaid: true, qwenMemberType: "plus" });
    localStorage.setItem("fl_ai", JSON.stringify({ key: "test-key", base: "https://example.test/v4", tm: "glm-4.7-flash", vm: "glm-4.6v-flash" }));
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/qwen/chat")) return new Response(JSON.stringify({ error: "这个千问账号不是 Plus/Pro 订阅" }), { status: 402 });
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "智谱回复" } }] }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await chat({ messages: [{ role: "user", content: "米饭" }] });
    expect(result.provider).toBe("zhipu");
    expect(result.text).toContain("智谱回复");
    expect(result.notice).toContain("已改用智谱");
    expect(showZhipuSettings()).toBe(true);
    expect(currentProviderLabel()).toBe("千问");
  });

  it("calls dashscope with the on-device key and does not send the key to our server", async () => {
    session();
    localStorage.setItem(QWEN_KEY_STORAGE, "sk-user-key");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "百炼回复" } }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await chat({ messages: [{ role: "user", content: "米饭200克" }] });
    expect(result.provider).toBe("qwen");
    expect(result.text).toBe("百炼回复");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(DASHSCOPE_URL);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer sk-user-key");
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe(QWEN_TEXT_MODEL);
    expect(JSON.stringify(body)).not.toContain("sk-user-key");
    expect(currentProviderLabel()).toBe("千问");
  });

  it("uses the vision model when the message has a picture", async () => {
    localStorage.setItem(QWEN_KEY_STORAGE, "sk-user-key");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "看到了" } }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await chat({ messages: [{ role: "user", content: "这是什么" }], images: ["data:image/jpeg;base64,aaaa"] });
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body.model).toBe(QWEN_VISION_MODEL);
    expect(JSON.stringify(body.messages)).toContain("data:image/jpeg");
  });

  it("does not fall back to zhipu for a normal user when the key is rejected", async () => {
    session();
    localStorage.setItem(QWEN_KEY_STORAGE, "sk-user-key");
    localStorage.setItem("fl_ai", JSON.stringify({ key: "secret-key", base: "https://example.test/v4", tm: "glm-4.7-flash", vm: "glm-4.6v-flash" }));
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: { message: "Invalid API-key" } }), { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(chat({ messages: [{ role: "user", content: "你好" }] })).rejects.toThrow(/401/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(DASHSCOPE_URL);
  });

  it("lets an admin fall back from a bailian key to zhipu", async () => {
    session({ isAdmin: true });
    localStorage.setItem(QWEN_KEY_STORAGE, "sk-admin-key");
    localStorage.setItem("fl_ai", JSON.stringify({ key: "test-key", base: "https://example.test/v4", tm: "glm-4.7-flash", vm: "glm-4.6v-flash" }));
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url) === DASHSCOPE_URL) return new Response(JSON.stringify({ error: { message: "欠费" } }), { status: 403 });
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "智谱回复" } }] }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await chat({ messages: [{ role: "user", content: "你好" }] });
    expect(result.provider).toBe("zhipu");
    expect(result.notice).toContain("已改用智谱");
    expect(currentProviderLabel()).toBe("千问");
  });
});

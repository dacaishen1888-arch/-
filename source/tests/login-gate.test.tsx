import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiChat } from "../src/AiChat";
import { SYNC_STATE_KEY } from "../src/sync";
import type { Food } from "../src/logic";

vi.mock("../src/requireLogin", () => ({ requireLogin: () => true }));

import App from "../src/App";

const tofu: Food = { n: "北豆腐", k: 98, p: 12.2, c: 1.5, f: 4.8, g: 150, u: "一块" };
const pork: Food = { n: "猪里脊(熟)", k: 155, p: 20, c: 0, f: 7, g: 100, u: "100g" };

describe("required login", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.scrollTo = () => {};
    localStorage.setItem("fl_remind", "0");
    localStorage.setItem("fl_profile_v29", "1");
    localStorage.setItem("fl_profile_v35", "1");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shows the login screen until a session exists", () => {
    const first = render(<App />);
    expect(screen.getByTestId("login-screen")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "我的卡路里" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "发送验证码" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "我的" })).toBeNull();
    first.unmount();
    localStorage.setItem(SYNC_STATE_KEY, JSON.stringify({
      token: "a".repeat(64), refreshToken: "b".repeat(64), accessExpiresAt: Date.now() + 3_600_000,
      email: "a@b.cn", isAdmin: false, qwenLinked: false, bootstrapped: true,
      lastSyncAt: null, lastError: null, soft: false, queue: [], clocks: {},
    }));
    render(<App />);
    expect(screen.queryByTestId("login-screen")).toBeNull();
    expect(screen.getByRole("button", { name: "我的" })).toBeTruthy();
  });

  it("offers a quiet local escape when the login service is down", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network down"); }));
    render(<App />);
    fireEvent.click(await screen.findByTestId("login-skip"));
    expect(screen.getByRole("button", { name: "我的" })).toBeTruthy();
    expect(screen.queryByTestId("login-screen")).toBeNull();
  });

  it("keeps local food parsing and uses the free built-in model for other questions", async () => {
    localStorage.setItem(SYNC_STATE_KEY, JSON.stringify({
      token: "a".repeat(64), refreshToken: "b".repeat(64), accessExpiresAt: Date.now() + 3_600_000,
      email: "a@b.cn", isAdmin: false, qwenLinked: false, bootstrapped: true,
      lastSyncAt: null, lastError: null, soft: false, queue: [], clocks: {},
    }));
    localStorage.setItem("fl_ai", JSON.stringify({ key: "secret-key", base: "https://example.test/v4", tm: "glm-4.7-flash", vm: "glm-4.6v-flash" }));
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/ai/chat")) return new Response(JSON.stringify({ content: "{\"intent\":\"chat\",\"reply\":\"按现在的热量继续就好。\",\"pending\":null}" }), { status: 200 });
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const onNeedQwen = vi.fn();
    render(<AiChat date="2026-12-17" meal="午餐" today="2026-12-17" setDate={() => {}} setMeal={() => {}} flash={() => {}} onCommit={vi.fn()} onRemember={vi.fn()} onNeedQwen={onNeedQwen} foods={[tofu, pork]} />);
    fireEvent.change(screen.getByTestId("ai-txt"), { target: { value: "豆腐30g 瘦肉50g" } });
    fireEvent.click(screen.getByTestId("ai-send"));
    expect((await screen.findByTestId("ai-pending")).textContent).toMatch(/豆腐|里脊/);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("ai-txt"), { target: { value: "请分析一下我的减脂节奏" } });
    fireEvent.click(screen.getByTestId("ai-send"));
    expect((await screen.findByText(/按现在的热量继续就好/)).textContent).toBeTruthy();
    expect(String(fetchMock.mock.calls[0][0])).toContain("/ai/chat");
    expect(onNeedQwen).not.toHaveBeenCalled();
    expect(screen.queryByText("未接入")).toBeNull();
  });
});

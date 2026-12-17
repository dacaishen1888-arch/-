import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";

describe("account settings", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.scrollTo = () => {};
    localStorage.setItem("fl_remind", "0");
    localStorage.setItem("fl_profile_v29", "1");
    localStorage.setItem("fl_profile_v35", "1");
  });

  it("offers optional email login without a status dot", () => {
    render(<App />);
    expect(screen.queryByTestId("sync-dot")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(screen.getByRole("heading", { name: "账号与同步" })).toBeTruthy();
    expect(screen.getByLabelText("邮箱")).toBeTruthy();
    expect(screen.getByLabelText("验证码")).toBeTruthy();
    expect(screen.getByRole("button", { name: "发送验证码" })).toBeTruthy();
    expect(screen.getByText(/不登录也可以记录/)).toBeTruthy();
    expect(screen.getByText(/智谱 Key 只留在本机/)).toBeTruthy();
    expect(screen.getByTestId("qwen-experimental").textContent).toBe("实验");
    expect(screen.getByText(/需要千问 Plus\/Pro 订阅/)).toBeTruthy();
    expect(screen.getByTestId("zhipu-key")).toBeTruthy();
    expect(screen.getByTestId("ai-provider").textContent).toContain("未连接");
  });

  it("hides the zhipu key from a signed-in account that is not an admin", () => {
    localStorage.setItem("ct_sync_v1", JSON.stringify({
      token: "a".repeat(64), refreshToken: "b".repeat(64), accessExpiresAt: Date.now() + 3_600_000,
      email: "a@b.cn", isAdmin: false, qwenLinked: false, bootstrapped: true,
      lastSyncAt: null, lastError: null, soft: false, queue: [], clocks: {},
    }));
    localStorage.setItem("fl_ai", JSON.stringify({ key: "secret-key", base: "https://example.test/v4", tm: "glm-4.7-flash", vm: "glm-4.6v-flash" }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(screen.queryByTestId("zhipu-key")).toBeNull();
    expect(screen.getByTestId("qwen-connect")).toBeTruthy();
    expect(screen.getByText(/智谱 Key 只对管理员显示/)).toBeTruthy();
  });
});

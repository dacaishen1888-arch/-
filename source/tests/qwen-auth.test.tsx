import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SYNC_STATE_KEY } from "../src/sync";
import { qwenAuthorizeUrl } from "../src/aiService";

vi.mock("../src/requireLogin", () => ({ requireLogin: () => true }));

import App from "../src/App";

const AUTH = "https://chat.qwen.ai/authorize?user_code=JLVV-LLNW&client=cli";

function signedIn() {
  localStorage.setItem(SYNC_STATE_KEY, JSON.stringify({
    token: "a".repeat(64), refreshToken: "b".repeat(64), accessExpiresAt: Date.now() + 3_600_000,
    email: "a@b.cn", isAdmin: false, qwenLinked: false, bootstrapped: true,
    lastSyncAt: null, lastError: null, soft: false, queue: [], clocks: {},
  }));
}

function fakePopup() {
  return { closed: false, opener: window, location: { replace: vi.fn() }, close: vi.fn() };
}

function server(opts: { poll?: () => Record<string, unknown>; startFails?: boolean } = {}) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/qwen/start")) {
      if (opts.startFails) return new Response(JSON.stringify({ error: "千问授权服务暂时不可用（HTTP 502），请稍后再试" }), { status: 502 });
      return Response.json({
        userCode: "JLVV-LLNW",
        verificationUri: "https://chat.qwen.ai/device",
        verificationUriComplete: "https://chat.qwen.ai/device?user_code=JLVV-LLNW",
        expiresIn: 600,
        interval: 5,
      });
    }
    if (url.endsWith("/qwen/poll")) return Response.json(opts.poll ? opts.poll() : { status: "pending", interval: 5 });
    if (url.endsWith("/me")) return Response.json({ email: "a@b.cn", isAdmin: false, qwen: { linked: false, memberType: null, paid: false } });
    return new Response("{}", { status: 404 });
  });
}

async function openMine() {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "我的" }));
  return screen.findByTestId("qwen-connect");
}

describe("qwen authorization", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.scrollTo = () => {};
    localStorage.setItem("fl_remind", "0");
    localStorage.setItem("fl_profile_v29", "1");
    localStorage.setItem("fl_profile_v35", "1");
    signedIn();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("rewrites the /device link to /authorize with the code and client", () => {
    expect(qwenAuthorizeUrl("https://chat.qwen.ai/device?user_code=JLVV-LLNW", "JLVV-LLNW")).toBe(AUTH);
    expect(qwenAuthorizeUrl("https://chat.qwen.ai/authorize?user_code=JLVV-LLNW&client=cli", "JLVV-LLNW")).toBe(AUTH);
    expect(qwenAuthorizeUrl(undefined, "JLVV-LLNW")).toBe(AUTH);
    expect(qwenAuthorizeUrl("https://evil.example/x", "JLVV-LLNW")).toBe(AUTH);
  });

  it("opens a blank window during the click and sends it to the authorize page", async () => {
    vi.stubGlobal("fetch", server());
    const popup = fakePopup();
    const open = vi.fn(() => popup);
    vi.stubGlobal("open", open);
    fireEvent.click(await openMine());
    expect(open).toHaveBeenCalledTimes(1);
    await screen.findByTestId("qwen-code");
    expect(popup.location.replace).toHaveBeenCalledWith(AUTH);
    const link = screen.getByTestId("qwen-open") as HTMLAnchorElement;
    expect(link.textContent).toBe("打开千问授权页");
    expect(link.getAttribute("href")).toBe(AUTH);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(screen.getByTestId("qwen-copy").textContent).toBe("复制验证码");
    expect(screen.getByTestId("qwen-steps").textContent).toContain("Sign in");
    expect(screen.getByTestId("qwen-steps").textContent).toContain("切回本页自动生效");
    expect(screen.getByTestId("qwen-countdown").textContent).toMatch(/^(10:00|9:5\d)$/);
    expect(screen.getByTestId("qwen-user-code").textContent).toBe("备用验证码：JLVV-LLNW");
  });

  it("shows the big jump button when the automatic window is blocked", async () => {
    vi.stubGlobal("fetch", server());
    vi.stubGlobal("open", vi.fn(() => null));
    fireEvent.click(await openMine());
    await screen.findByTestId("qwen-code");
    expect(screen.getByText("还差一步：打开千问授权页")).toBeTruthy();
    expect((screen.getByTestId("qwen-open") as HTMLAnchorElement).getAttribute("href")).toBe(AUTH);
  });

  it("closes the blank window and shows the server error when start fails", async () => {
    vi.stubGlobal("fetch", server({ startFails: true }));
    const popup = fakePopup();
    vi.stubGlobal("open", vi.fn(() => popup));
    fireEvent.click(await openMine());
    expect((await screen.findByTestId("ai-service-error")).textContent).toContain("HTTP 502");
    expect(popup.close).toHaveBeenCalled();
    expect(screen.queryByTestId("qwen-code")).toBeNull();
  });

  it("restores the pending authorization after leaving and coming back, and finishes when approved", async () => {
    let approved = false;
    vi.stubGlobal("fetch", server({ poll: () => approved ? { status: "connected", memberType: "plus", paid: true } : { status: "pending", interval: 5 } }));
    vi.stubGlobal("open", vi.fn(() => fakePopup()));
    fireEvent.click(await openMine());
    await screen.findByTestId("qwen-code");
    cleanup();
    await openMine();
    expect((await screen.findByTestId("qwen-open") as HTMLAnchorElement).getAttribute("href")).toBe(AUTH);
    approved = true;
    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(screen.getByTestId("qwen-linked").textContent).toContain("plus"), { timeout: 3000 });
    expect(screen.queryByTestId("qwen-code")).toBeNull();
    expect(localStorage.getItem("ct_qwen_pending")).toBeNull();
  });
});

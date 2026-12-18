import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { QWEN_KEY_STORAGE } from "../src/qwenKey";
import { shanghaiToday } from "../src/logic";
import { SYNC_STATE_KEY } from "../src/sync";

function boot() {
  localStorage.clear();
  sessionStorage.clear();
  window.scrollTo = () => {};
  localStorage.setItem("fl_remind", "0");
  localStorage.setItem("fl_profile_v29", "1");
  localStorage.setItem("fl_profile_v35", "1");
}

function logNames(): string[] {
  const raw = JSON.parse(localStorage.getItem("fl_log") || "{}") as Record<string, { name: string; grams?: number }[]>;
  return Object.values(raw).flat().map((entry) => `${entry.name}:${entry.grams ?? ""}`);
}

describe("undo, search add, and the AI float", () => {
  beforeEach(boot);
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("hides a delete undo toast after about three seconds and still undoes before that", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    window.setTimeout = setTimeout as typeof window.setTimeout;
    window.clearTimeout = clearTimeout as typeof window.clearTimeout;
    const today = shanghaiToday();
    localStorage.setItem("fl_log", JSON.stringify({
      [today]: [{ id: 7, meal: "午餐", name: "米饭(蒸)(均值)", grams: 200, k: 232, p: 5, c: 52, f: 1 }],
    }));
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "删除 米饭(蒸)(均值)" }));
    const toast = screen.getByTestId("undo-toast");
    expect(toast.textContent).toContain("已删除 米饭(蒸)(均值)");
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(screen.queryByTestId("undo-toast")).toBeNull();
    expect(logNames().join(" ")).toContain("米饭");
    fireEvent.click(screen.getByRole("button", { name: "删除 米饭(蒸)(均值)" }));
    expect(screen.getByTestId("undo-toast").textContent).toContain("已删除");
    act(() => { vi.advanceTimersByTime(2999); });
    expect(screen.getByTestId("undo-toast")).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByTestId("undo-toast")).toBeNull();
    expect(logNames().join(" ")).not.toContain("米饭");
  });

  it("lets a new undo toast replace the one that was stuck on screen", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    window.setTimeout = setTimeout as typeof window.setTimeout;
    window.clearTimeout = clearTimeout as typeof window.clearTimeout;
    const today = shanghaiToday();
    localStorage.setItem("fl_log", JSON.stringify({
      [today]: [{ id: 7, meal: "午餐", name: "米饭(蒸)(均值)", grams: 200, k: 232, p: 5, c: 52, f: 1 }],
    }));
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "删除 米饭(蒸)(均值)" }));
    act(() => { vi.advanceTimersByTime(2000); });
    fireEvent.click(screen.getByRole("button", { name: "添加食物" }));
    fireEvent.change(screen.getByPlaceholderText("如：鸡胸、米饭、黄焖鸡"), { target: { value: "鸡胸" } });
    fireEvent.click(document.querySelector(".ct-hit button")!);
    expect(screen.getByTestId("undo-toast").textContent).toContain("已添加");
    expect(screen.getByTestId("undo-toast").textContent).not.toContain("已删除");
    act(() => { vi.advanceTimersByTime(2999); });
    expect(screen.getByTestId("undo-toast")).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByTestId("undo-toast")).toBeNull();
  });

  it("adds a searched food on the first tap while the search field is focused", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "添加食物" }));
    const input = screen.getByPlaceholderText("如：鸡胸、米饭、黄焖鸡");
    fireEvent.change(input, { target: { value: "鸡胸" } });
    input.focus();
    const button = document.querySelector(".ct-hit button") as HTMLButtonElement;
    fireEvent.pointerDown(button);
    fireEvent.click(button);
    expect(logNames().filter((name) => name.includes("鸡胸"))).toHaveLength(1);
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("opens and closes the AI float, and the settings switch hides the button", async () => {
    render(<App />);
    const fab = screen.getByTestId("ai-fab");
    expect(getComputedStyle(fab).whiteSpace).toBe("nowrap");
    fireEvent.click(fab);
    expect(screen.getByTestId("ai-panel").getAttribute("data-open")).toBe("1");
    expect(screen.queryByText("未接入")).toBeNull();
    expect(screen.queryByText("接入千问")).toBeNull();
    expect(screen.queryByText("请先配置")).toBeNull();
    fireEvent.click(screen.getByTestId("ai-advanced"));
    expect(screen.getByTestId("qwen-key-hint").textContent).toContain("仅保存在本机");
    fireEvent.change(screen.getByTestId("qwen-api-key"), { target: { value: "sk-from-float" } });
    fireEvent.click(screen.getByTestId("qwen-api-save"));
    expect(localStorage.getItem(QWEN_KEY_STORAGE)).toBe("sk-from-float");
    expect(screen.queryByText("未接入")).toBeNull();
    fireEvent.click(screen.getByTestId("ai-close"));
    expect(screen.getByTestId("ai-panel").getAttribute("data-open")).toBe("0");
    expect(screen.getByTestId("ai-fab")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "我的" }));
    const toggle = screen.getByRole("checkbox", { name: "AI 浮窗" });
    expect((toggle as HTMLInputElement).checked).toBe(true);
    fireEvent.click(toggle);
    expect(screen.queryByTestId("ai-fab")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByTestId("ai-fab")).toBeTruthy();
    expect(localStorage.getItem("fl_ai_float")).toBe("1");
  });

  it("closes from the mask, Escape, and the same floating button", () => {
    render(<App />);
    const fab = screen.getByTestId("ai-fab");
    expect(fab.querySelector("svg")).toBeTruthy();
    expect(fab.textContent?.trim()).toBe("");
    expect(fab.textContent).not.toMatch(/AI/);
    fireEvent.click(fab);
    const close = screen.getByTestId("ai-close");
    expect(close.querySelector("svg")).toBeTruthy();
    expect(parseFloat(getComputedStyle(close).width)).toBeGreaterThanOrEqual(44);
    expect(parseFloat(getComputedStyle(close).height)).toBeGreaterThanOrEqual(44);
    expect(screen.getByPlaceholderText("说吃了什么或练了什么，自动识别记录")).toBeTruthy();
    fireEvent.click(screen.getByTestId("ai-mask"));
    expect(screen.getByTestId("ai-panel").getAttribute("data-open")).toBe("0");
    fireEvent.click(screen.getByTestId("ai-fab"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("ai-panel").getAttribute("data-open")).toBe("0");
    fireEvent.click(screen.getByTestId("ai-fab"));
    expect(screen.getByTestId("ai-fab").getAttribute("aria-label")).toMatch(/关闭/);
    fireEvent.click(screen.getByTestId("ai-fab"));
    expect(screen.getByTestId("ai-panel").getAttribute("data-open")).toBe("0");
  });

  it("logs a mixed meal and workout, cardio, and ignores a training question", async () => {
    render(<App />);
    fireEvent.click(screen.getByTestId("ai-fab"));
    fireEvent.click(screen.getByRole("button", { name: "鸡胸200g+米饭150g" }));
    expect((await screen.findAllByText(/已记入/)).some((node) => (node.textContent || "").includes("鸡胸"))).toBe(true);
    expect(logNames().join(" ")).toContain("鸡胸");
    expect(logNames().join(" ")).toContain("米饭");
    fireEvent.change(screen.getByTestId("ai-txt"), { target: { value: "午饭吃了鸡胸肉200g米饭150g，下午练推卧推100kg 4组8次" } });
    fireEvent.click(screen.getByTestId("ai-send"));
    expect((await screen.findAllByText(/卧推/)).length).toBeGreaterThan(0);
    const lifts = () => Object.values(JSON.parse(localStorage.getItem("fl_lifts") || "{}") as Record<string, { name: string; kg: number; reps: number; sets: number; part: string }[]>).flat();
    expect(lifts()[0]).toMatchObject({ name: "卧推", kg: 100, reps: 8, sets: 4, part: "push" });
    expect(logNames().filter((name) => name.includes("鸡胸")).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByTestId("ai-txt"), { target: { value: "楼梯机阻力10 50分钟" } });
    fireEvent.click(screen.getByTestId("ai-send"));
    expect((await screen.findAllByText(/楼梯机/)).length).toBeGreaterThan(0);
    expect(lifts().some((row) => row.name === "楼梯机" && row.kg === 10 && row.reps === 50 && row.part === "cardio")).toBe(true);
    fireEvent.change(screen.getByTestId("ai-txt"), { target: { value: "卧推怎么突破" } });
    fireEvent.click(screen.getByTestId("ai-send"));
    expect((await screen.findByText(/没有记入训练记录/)).textContent).toBeTruthy();
    expect(lifts().filter((row) => row.name === "卧推")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("ai-close"));
    fireEvent.click(screen.getByRole("button", { name: "训练" }));
    expect(screen.getByTestId("train-panel").textContent).toContain("卧推");
    expect(screen.getByTestId("train-panel").textContent).toContain("楼梯机");
  });

  it("lets the free model log food and a lift together", async () => {
    localStorage.setItem(SYNC_STATE_KEY, JSON.stringify({
      token: "a".repeat(64), refreshToken: "b".repeat(64), accessExpiresAt: Date.now() + 3_600_000,
      email: "a@b.cn", isAdmin: false, qwenLinked: false, bootstrapped: true,
      lastSyncAt: null, lastError: null, soft: false, queue: [], clocks: {},
    }));
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/ai/chat")) {
        return new Response(JSON.stringify({ content: JSON.stringify({
          intent: "record",
          reply: "记下了",
          pending: [{ name: "鸡胸肉", grams: 200, kcal: 330, protein: 62, carbs: 0, fat: 7, meal: "午餐" }],
          lifts: [{ name: "上斜哑铃卧推", kg: 40, reps: 10, sets: 4, part: "push" }],
        }) }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    }));
    render(<App />);
    fireEvent.click(screen.getByTestId("ai-fab"));
    fireEvent.change(screen.getByTestId("ai-txt"), { target: { value: "上斜哑铃卧推四十公斤十次四组" } });
    fireEvent.click(screen.getByTestId("ai-send"));
    expect((await screen.findByTestId("ai-train-card")).textContent).toContain("40kg");
    const lifts = Object.values(JSON.parse(localStorage.getItem("fl_lifts") || "{}") as Record<string, { name: string; kg: number; sets: number }[]>).flat();
    expect(lifts[0]).toMatchObject({ name: "上斜哑铃卧推", kg: 40, sets: 4 });
    vi.unstubAllGlobals();
  });

  it("lets a logged-in user send from the float without configuring a key", async () => {
    localStorage.setItem(SYNC_STATE_KEY, JSON.stringify({
      token: "a".repeat(64), refreshToken: "b".repeat(64), accessExpiresAt: Date.now() + 3_600_000,
      email: "a@b.cn", isAdmin: false, qwenLinked: false, bootstrapped: true,
      lastSyncAt: null, lastError: null, soft: false, queue: [], clocks: {},
    }));
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/ai/chat")) return new Response(JSON.stringify({ content: "{\"intent\":\"chat\",\"reply\":\"可以，按现在的热量继续。\",\"pending\":null}" }), { status: 200 });
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);
    fireEvent.click(screen.getByTestId("ai-fab"));
    expect(screen.queryByText("未接入")).toBeNull();
    expect(screen.queryByText(/请先配置/)).toBeNull();
    fireEvent.change(screen.getByTestId("ai-txt"), { target: { value: "请分析一下我的减脂节奏" } });
    fireEvent.click(screen.getByTestId("ai-send"));
    expect((await screen.findByText(/按现在的热量继续/)).textContent).toBeTruthy();
    expect(String(fetchMock.mock.calls[0][0])).toContain("/ai/chat");
    expect(logNames()).toHaveLength(0);
    vi.unstubAllGlobals();
  });

  it("records a meal from the float and ignores a nutrition question", async () => {
    render(<App />);
    fireEvent.click(screen.getByTestId("ai-fab"));
    const box = screen.getByTestId("ai-txt");
    fireEvent.change(box, { target: { value: "米饭200克" } });
    fireEvent.click(screen.getByTestId("ai-send"));
    expect((await screen.findAllByText(/已记入/)).some((node) => (node.textContent || "").includes("米饭"))).toBe(true);
    expect(logNames().join(" ")).toContain("米饭");
    const before = logNames().length;
    fireEvent.change(screen.getByTestId("ai-txt"), { target: { value: "鸡胸肉热量高吗" } });
    fireEvent.click(screen.getByTestId("ai-send"));
    expect((await screen.findByText(/没有记成食物|没有写入|营养/)).textContent).toBeTruthy();
    expect(logNames()).toHaveLength(before);
    fireEvent.click(screen.getByTestId("ai-undo-food"));
    expect(logNames().join(" ")).not.toContain("米饭");
  });

  it("records a lift from the float and does not record a training question", async () => {
    render(<App />);
    fireEvent.click(screen.getByTestId("ai-fab"));
    fireEvent.change(screen.getByTestId("ai-txt"), { target: { value: "卧推120kg 4组×4次" } });
    fireEvent.click(screen.getByTestId("ai-send"));
    expect((await screen.findAllByText(/已记入/)).some((node) => (node.textContent || "").includes("卧推"))).toBe(true);
    const lifts = JSON.parse(localStorage.getItem("fl_lifts") || "{}") as Record<string, { name: string; kg: number; reps: number; sets: number; part: string }[]>;
    const row = Object.values(lifts).flat()[0];
    expect(row).toMatchObject({ name: "卧推", kg: 120, reps: 4, sets: 4, part: "push" });
    expect(logNames()).toHaveLength(0);
    fireEvent.change(screen.getByTestId("ai-txt"), { target: { value: "卧推怎么练" } });
    fireEvent.click(screen.getByTestId("ai-send"));
    expect((await screen.findByText(/没有记入训练记录/)).textContent).toBeTruthy();
    expect(Object.values(JSON.parse(localStorage.getItem("fl_lifts") || "{}") as Record<string, unknown[]>).flat()).toHaveLength(1);
  });

  it("keeps photo, album, and scan controls wired from the add page", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "添加食物" }));
    const camera = document.querySelector("[data-testid=photo-camera]") as HTMLInputElement;
    const album = document.querySelector("[data-testid=photo-album]") as HTMLInputElement;
    const scan = document.querySelector("[data-testid=scan-btn]") as HTMLButtonElement;
    const cameraClick = vi.spyOn(camera, "click");
    const albumClick = vi.spyOn(album, "click");
    const scanClick = vi.spyOn(scan, "click");
    fireEvent.click(screen.getByRole("button", { name: "拍照" }));
    fireEvent.click(screen.getByRole("button", { name: "相册" }));
    fireEvent.click(screen.getByRole("button", { name: "扫码" }));
    expect(cameraClick).toHaveBeenCalled();
    expect(albumClick).toHaveBeenCalled();
    expect(screen.getByTestId("ai-panel").getAttribute("data-open")).toBe("1");
    await waitFor(() => expect(scanClick).toHaveBeenCalled());
  });
});

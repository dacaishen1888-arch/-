import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { calcTargets, PROFILE_DEFAULT } from "../src/logic";

describe("today ring and log", () => {
  afterEach(() => cleanup());
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.scrollTo = () => {};
    localStorage.setItem("fl_remind", "0");
    localStorage.setItem("fl_profile_v29", "1");
    localStorage.setItem("fl_profile_v35", "1");
    localStorage.setItem("fl_log", JSON.stringify({
      "2026-12-16": [{ id: 7, meal: "午餐", name: "米饭(蒸)(均值)", grams: 200, k: 232, p: 5, c: 52, f: 1 }],
    }));
  });

  it("draws a large centered ring with a guide line to each side label", () => {
    render(<App />);
    fireEvent.change(screen.getByLabelText("日期"), { target: { value: "2026-12-16" } });
    const ring = screen.getByRole("img", { name: /热量/ });
    expect(Number(ring.getAttribute("data-diameter"))).toBeGreaterThanOrEqual(200);
    expect(ring.querySelectorAll("[data-guide]").length).toBe(4);
    expect(ring.textContent).toContain("卡");
    expect(ring.textContent).toContain("蛋");
    expect(ring.textContent).toContain("碳");
    expect(ring.textContent).toContain("脂");
    expect(ring.textContent).toContain("还可以吃");
    expect(screen.getByTestId("left").textContent).toBe(String(calcTargets(PROFILE_DEFAULT, "train").kcal - 232));
    const meal = document.querySelector("[data-meal='午餐']");
    expect(meal?.textContent).toContain("米饭(蒸)(均值)");
    expect(meal?.textContent).toContain("200g");
    expect(meal?.textContent).toContain("☀️");
    expect(meal?.textContent).toContain("232 kcal");
    expect(meal?.textContent).toContain("碳");
    expect(meal?.textContent).toContain("蛋");
    expect(meal?.textContent).toContain("脂");
    expect(meal?.textContent).toContain("C52 P5 F1");
    expect(screen.getByRole("button", { name: "编辑午餐" })).toBeTruthy();
    const title = meal?.querySelector(".ct-mname") as HTMLElement;
    expect(getComputedStyle(title).whiteSpace).toBe("nowrap");
    const food = meal?.querySelector(".ct-fname") as HTMLElement;
    expect(getComputedStyle(food).whiteSpace).not.toBe("nowrap");
    expect(getComputedStyle(food).textOverflow).not.toBe("ellipsis");
    expect(meal?.querySelector(".ct-swipe.open")).toBeNull();
    expect(meal?.querySelector(".ct-swipe-del")?.textContent).toBe("删除");
  });

  it("adds a searched food in one tap and still edits grams", () => {
    render(<App />);
    fireEvent.change(screen.getByLabelText("日期"), { target: { value: "2026-12-16" } });
    fireEvent.click(screen.getByRole("button", { name: "添加食物" }));
    fireEvent.click(screen.getAllByRole("button", { name: "午餐" })[0]);
    fireEvent.change(screen.getByPlaceholderText("如：鸡胸、米饭、黄焖鸡"), { target: { value: "鸡胸" } });
    const hit = document.querySelector(".ct-hit");
    expect(hit).toBeTruthy();
    fireEvent.change(hit!.querySelector("input")!, { target: { value: "120" } });
    fireEvent.click(hit!.querySelector("button")!);
    expect(screen.getByRole("button", { name: "撤销刚添加的" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "今日" }));
    const meal = document.querySelector("[data-meal='午餐']");
    expect(meal?.textContent).toMatch(/鸡胸/);
    expect(meal?.textContent).toContain("120g");
  });

  it("keeps the seven day rings and drops the weekly average ring", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "数据分析" }));
    const card = screen.getByTestId("week-rings");
    expect(card.querySelector("[data-guide]")).toBeNull();
    expect(card.textContent).not.toContain("还可以吃");
    expect(screen.getByTestId("protein-reach")).toBeTruthy();
    expect(card.querySelectorAll(".ct-miniring-row button").length).toBe(7);
    expect(card.textContent).toContain("232");
    expect(card.textContent).toContain("蛋5");
    expect(card.querySelector("[data-tone=short]")).toBeTruthy();
    const cell = screen.getByTestId("day-2026-12-16");
    expect(cell.textContent).toContain("232");
    expect(cell.textContent).toContain("蛋5");
    expect(cell.getAttribute("data-tone")).toBe("short");
    fireEvent.click(screen.getByRole("button", { name: "月历" }));
    fireEvent.click(screen.getByTestId("day-2026-12-16"));
    expect(screen.getByRole("dialog").textContent).toContain("蛋白");
  });

  it("leaves routine foods out of frequent and recent lists", () => {
    localStorage.setItem("fl_tpl", JSON.stringify({
      每天: [{ id: 1, meal: "加餐", name: "乳清蛋白", grams: 30, k: 120, p: 24, c: 2, f: 1 }],
    }));
    localStorage.setItem("fl_log", JSON.stringify({
      "2026-12-15": [
        { id: 1, meal: "加餐", name: "乳清蛋白", grams: 30, k: 120, p: 24, c: 2, f: 1 },
        { id: 2, meal: "午餐", name: "米饭(熟)", grams: 200, k: 232, p: 5, c: 52, f: 1 },
      ],
      "2026-12-16": [
        { id: 3, meal: "加餐", name: "乳清蛋白 ×2", grams: 60, k: 240, p: 48, c: 4, f: 2, source: "routine" },
        { id: 4, meal: "午餐", name: "米饭(熟)", grams: 180, k: 209, p: 4.5, c: 47, f: 0.5 },
      ],
    }));
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "添加食物" }));
    const frequent = screen.getByTestId("frequent-list");
    expect(frequent.textContent).toContain("米饭");
    expect(frequent.textContent).not.toContain("乳清");
    const recent = screen.getByTestId("recent-list");
    expect(recent.textContent).toContain("米饭");
    expect(recent.textContent).not.toContain("乳清");
    fireEvent.change(screen.getByLabelText("日期"), { target: { value: "2026-12-16" } });
    fireEvent.click(screen.getByRole("button", { name: "今日" }));
    expect(document.body.textContent).toContain("乳清");
  });
});

describe("carb total follows deletions", () => {
  afterEach(() => cleanup());
  it("shows and can delete an entry with a non-standard meal, and carb drops", () => {
    localStorage.clear(); sessionStorage.clear(); window.scrollTo = () => {};
    localStorage.setItem("fl_remind", "0"); localStorage.setItem("fl_profile_v29", "1"); localStorage.setItem("fl_profile_v35", "1");
    localStorage.setItem("fl_body_fix_v73", "1"); localStorage.setItem("fl_goal_hold_v73", "1");
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
    localStorage.setItem("fl_log", JSON.stringify({ [today]: [
      { id: 11, meal: "夜宵", name: "炒面", grams: 200, k: 400, p: 10, c: 80, f: 8 },
      { id: 12, meal: "午餐", name: "鸡胸", grams: 100, k: 116, p: 24, c: 0, f: 2 },
    ] }));
    render(<App />);
    const ring = screen.getByRole("img", { name: /热量/ });
    expect(ring.textContent).toContain("80/");
    const meal = document.querySelector("[data-meal='夜宵']");
    expect(meal?.textContent).toContain("炒面");
    fireEvent.click(meal!.querySelector(".ct-swipe-del")!);
    expect(screen.getByRole("img", { name: /热量/ }).textContent).toContain("0/");
    expect(document.querySelector("[data-meal='夜宵']")).toBeNull();
  });
});

describe("operation log", () => {
  afterEach(() => cleanup());
  it("records a deletion and restores it from the log", () => {
    localStorage.clear(); sessionStorage.clear(); window.scrollTo = () => {};
    localStorage.setItem("fl_remind", "0"); localStorage.setItem("fl_profile_v29", "1"); localStorage.setItem("fl_profile_v35", "1");
    localStorage.setItem("fl_body_fix_v73", "1"); localStorage.setItem("fl_goal_hold_v73", "1");
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
    localStorage.setItem("fl_log", JSON.stringify({ [today]: [
      { id: 21, meal: "午餐", name: "鸭腿饭", grams: 504, k: 716, p: 52, c: 96, f: 17 },
    ] }));
    render(<App />);
    fireEvent.click(document.querySelector(".ct-swipe-del")!);
    expect(document.querySelector("[data-meal='午餐']")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "操作日志" }));
    const panel = screen.getByTestId("oplog");
    expect(panel.textContent).toContain("删除");
    expect(panel.textContent).toContain("鸭腿饭");
    fireEvent.click(screen.getByRole("button", { name: "恢复" }));
    expect(document.querySelector("[data-meal='午餐']")?.textContent).toContain("鸭腿饭");
    const saved = JSON.parse(localStorage.getItem("ct_oplog_v1") || "[]");
    expect(saved.some((r: { type: string }) => r.type === "del")).toBe(true);
  });
});

describe("update prompt", () => {
  afterEach(() => cleanup());
  it("shows a banner and only updates after the user confirms", () => {
    localStorage.clear(); sessionStorage.clear(); window.scrollTo = () => {};
    localStorage.setItem("fl_remind", "0"); localStorage.setItem("fl_profile_v29", "1"); localStorage.setItem("fl_profile_v35", "1");
    localStorage.setItem("fl_body_fix_v73", "1"); localStorage.setItem("fl_goal_hold_v73", "1");
    render(<App />);
    const messages: string[] = [];
    const fakeWorker = { postMessage: (m: string) => messages.push(m) };
    fireEvent(window, new CustomEvent("ct-update-ready", { detail: fakeWorker }));
    expect(screen.getByTestId("update-banner").textContent).toContain("有新版本");
    fireEvent.click(screen.getByRole("button", { name: "稍后" }));
    expect(screen.queryByTestId("update-banner")).toBeNull();
    expect(messages).toEqual([]);
    fireEvent(window, new CustomEvent("ct-update-ready", { detail: fakeWorker }));
    fireEvent.click(screen.getByRole("button", { name: "更新" }));
    expect(messages).toEqual(["SKIP_WAITING"]);
    expect(sessionStorage.getItem("ct_update_confirmed")).toBe("1");
  });
});

describe("draggable AI icon", () => {
  afterEach(() => cleanup());
  it("drag moves the icon without opening chat and remembers position", () => {
    localStorage.clear(); sessionStorage.clear(); window.scrollTo = () => {};
    localStorage.setItem("fl_remind", "0"); localStorage.setItem("fl_profile_v29", "1"); localStorage.setItem("fl_profile_v35", "1");
    localStorage.setItem("fl_body_fix_v73", "1"); localStorage.setItem("fl_goal_hold_v73", "1");
    render(<App />);
    const fab = screen.getByTestId("ai-fab") as HTMLButtonElement;
    fab.setPointerCapture = () => {};
    fab.getBoundingClientRect = () => ({ left: 300, top: 600, right: 354, bottom: 654, width: 54, height: 54, x: 300, y: 600, toJSON: () => ({}) }) as DOMRect;
    fireEvent.pointerDown(fab, { clientX: 327, clientY: 627, pointerId: 1 });
    fireEvent.pointerMove(fab, { clientX: 127, clientY: 427, pointerId: 1 });
    fireEvent.pointerUp(fab, { clientX: 127, clientY: 427, pointerId: 1 });
    fireEvent.click(fab);
    expect(screen.getByTestId("ai-panel").getAttribute("data-open")).toBe("0");
    expect(fab.style.left).toBe("100px");
    expect(fab.style.top).toBe("400px");
    expect(JSON.parse(localStorage.getItem("ct_ai_fab_pos") || "{}")).toEqual({ x: 100, y: 400 });
    fireEvent.click(fab);
    expect(screen.getByTestId("ai-panel").getAttribute("data-open")).toBe("1");
  });
});

describe("operation log multi-select", () => {
  afterEach(() => cleanup());
  it("batch restores selected deletions", () => {
    localStorage.clear(); sessionStorage.clear(); window.scrollTo = () => {};
    localStorage.setItem("fl_remind", "0"); localStorage.setItem("fl_profile_v29", "1"); localStorage.setItem("fl_profile_v35", "1");
    localStorage.setItem("fl_body_fix_v73", "1"); localStorage.setItem("fl_goal_hold_v73", "1");
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
    localStorage.setItem("fl_log", JSON.stringify({ [today]: [
      { id: 31, meal: "午餐", name: "鸭腿饭", grams: 504, k: 716, p: 52, c: 96, f: 17 },
      { id: 32, meal: "加餐", name: "鸡胸肉", grams: 105, k: 173, p: 33, c: 0, f: 4 },
    ] }));
    render(<App />);
    fireEvent.click(document.querySelectorAll(".ct-swipe-del")[0]);
    fireEvent.click(document.querySelectorAll(".ct-swipe-del")[0]);
    expect(document.querySelector("[data-meal='午餐']")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "操作日志" }));
    fireEvent.click(screen.getByRole("button", { name: "全选" }));
    fireEvent.click(screen.getByRole("button", { name: /批量恢复/ }));
    expect(document.querySelector("[data-meal='午餐']")?.textContent).toContain("鸭腿饭");
    expect(document.querySelector("[data-meal='加餐']")?.textContent).toContain("鸡胸肉");
  });
});

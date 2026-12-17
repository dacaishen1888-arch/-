import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";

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
    expect(screen.getByTestId("left").textContent).toBe("1883");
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

  it("shows week average rings with guides and keeps the day sheet", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "数据分析" }));
    const card = screen.getByTestId("week-rings");
    expect(card.querySelectorAll("[data-guide]").length).toBe(4);
    expect(card.querySelector('[aria-label*="近7天每日热量"]')).toBeNull();
    expect(card.querySelectorAll(".ct-miniring-row button").length).toBe(7);
    fireEvent.click(screen.getByRole("button", { name: "月历" }));
    fireEvent.click(screen.getByTestId("day-2026-12-16"));
    expect(screen.getByRole("dialog").textContent).toContain("蛋白");
  });
});

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { parseMealLog } from "../src/parseMeal";
import type { Food } from "../src/logic";

const rice: Food = { n: "米饭(熟)", k: 116, p: 2.6, c: 25.9, f: 0.3, g: 200, u: "一碗" };
const tofu: Food = { n: "北豆腐", k: 98, p: 12.2, c: 1.5, f: 4.8, g: 150, u: "一块" };
const pork: Food = { n: "猪里脊(熟)", k: 155, p: 27, c: 0, f: 5, g: 150, u: "一份" };

describe("fast logging", () => {
  afterEach(() => cleanup());
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.scrollTo = () => {};
    localStorage.setItem("fl_remind", "0");
    localStorage.setItem("fl_profile_v29", "1");
    localStorage.setItem("fl_profile_v35", "1");
  });

  it("splits several foods in the box into one confirm bar", () => {
    const parsed = parseMealLog("豆腐30g 瘦肉50g 米饭150g", [tofu, pork, rice]);
    expect(parsed.foods.length).toBeGreaterThanOrEqual(2);
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "添加食物" }));
    fireEvent.change(screen.getByPlaceholderText("如：鸡胸、米饭、黄焖鸡"), { target: { value: "豆腐30g 瘦肉50g 米饭150g" } });
    const dock = screen.getByTestId("speech-dock");
    expect(dock.textContent).toMatch(/样/);
    fireEvent.click(screen.getByTestId("speech-confirm"));
    fireEvent.click(screen.getByRole("button", { name: "今日" }));
    const meals = document.querySelector("[data-meal]");
    expect(meals?.textContent || document.body.textContent).toMatch(/米饭|豆腐|里脊/);
  });

  it("copies yesterday's same meal in one tap after opening record", () => {
    const today = new Date();
    localStorage.setItem("fl_log", JSON.stringify({
      "2026-12-15": [{ id: 1, meal: "午餐", name: "米饭(熟)", grams: 150, k: 174, p: 4, c: 39, f: 0.4 }],
    }));
    render(<App />);
    fireEvent.change(screen.getByLabelText("日期"), { target: { value: "2026-12-16" } });
    fireEvent.click(screen.getByRole("button", { name: "添加食物" }));
    const lunch = screen.getAllByRole("button", { name: "午餐" })[0];
    fireEvent.click(lunch);
    fireEvent.click(screen.getByRole("button", { name: "复制昨天午餐" }));
    fireEvent.click(screen.getByRole("button", { name: "今日" }));
    expect(document.querySelector('[data-meal="午餐"]')?.textContent).toContain("米饭");
    expect(today).toBeTruthy();
  });
});

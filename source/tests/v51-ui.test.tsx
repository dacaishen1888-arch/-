import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";

describe("v51 surfaces", () => {
  afterEach(() => cleanup());
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.scrollTo = () => {};
    localStorage.setItem("fl_remind", "0");
    localStorage.setItem("fl_profile_v29", "1");
    localStorage.setItem("fl_profile_v35", "1");
  });

  it("shows today's remaining macros and applies a weekday plan edit", () => {
    render(<App />);
    fireEvent.change(screen.getByLabelText("日期"), { target: { value: "2026-12-16" } });
    const summary = screen.getByTestId("today-summary");
    expect(summary.textContent).toContain("还可吃 2115 kcal");
    expect(summary.textContent).toContain("蛋白");
    expect(summary.textContent).toContain("还剩 160g");
    expect(summary.textContent).toContain("还剩 220g");
    expect(within(summary).getByText("还剩 51g")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "📈 数据分析" }));
    fireEvent.click(screen.getByRole("button", { name: "🗓 计划" }));
    const wed = screen.getByTestId("plan-3");
    expect(wed.textContent).toContain("2115 kcal");
    fireEvent.click(within(wed).getByRole("button", { name: "休息" }));
    expect(wed.textContent).toContain("休息日·低碳");
    fireEvent.click(screen.getByRole("button", { name: "🔥 今日" }));
    expect(screen.getByTestId("today-summary").textContent).toContain("还可吃 1725 kcal");
    expect(screen.getByTestId("day-type").getAttribute("data-kind")).toBe("rest");
    expect(screen.getByTestId("day-type").getAttribute("data-manual")).toBe("0");
  });

  it("finds a composition-table food by pinyin and keeps recent foods folded", () => {
    localStorage.setItem("fl_log", JSON.stringify({
      "2026-12-01": [{ id: 1, meal: "午餐", name: "公司食堂套餐", grams: 400, k: 640, p: 32, c: 80, f: 20 }],
      "2026-12-02": [{ id: 2, meal: "午餐", name: "公司食堂套餐", grams: 300, k: 480, p: 24, c: 60, f: 15 }],
    }));
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "添加食物" }));
    expect(screen.getByTestId("cn-source").textContent).toContain("成分表");
    expect(screen.getByTestId("recent-toggle").getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByTestId("frequent-toggle").getAttribute("aria-expanded")).toBe("false");
    const input = screen.getByPlaceholderText("如：鸡胸、米饭、黄焖鸡");
    fireEvent.change(input, { target: { value: "mifan" } });
    expect(screen.getAllByText(/米饭\(蒸\)\(均值\)/).length).toBeGreaterThan(0);
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(screen.getByTestId("frequent-toggle"));
    const row = within(screen.getByTestId("frequent-list")).getByTestId("quick-row");
    const grams = within(row).getByRole("textbox", { name: "公司食堂套餐 克数" });
    fireEvent.change(grams, { target: { value: "200" } });
    fireEvent.click(within(row).getByRole("button"));
    fireEvent.click(screen.getByRole("button", { name: "🔥 今日" }));
    const meals = document.querySelector("[data-meal]");
    expect(meals?.textContent).toContain("公司食堂套餐");
    expect(meals?.textContent).toContain("320");
  });
});

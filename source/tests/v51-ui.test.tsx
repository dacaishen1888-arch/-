import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { calcTargets, PROFILE_DEFAULT } from "../src/logic";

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
    expect(screen.queryByTestId("today-summary")).toBeNull();
    const train = calcTargets(PROFILE_DEFAULT, "train");
    const analysis = screen.getByTestId("today-analysis");
    expect(analysis.textContent).toContain(`还可吃${train.kcal}`);
    expect(analysis.textContent).toContain(`还差${train.pMin}g`);
    expect(analysis.textContent).toContain(`还差${train.cMin}g`);
    expect(analysis.textContent).toContain(`还可吃${train.f}g`);
    expect(within(analysis).getByRole("button", { name: "一周计划" })).toBeTruthy();
    expect(screen.getByTestId("left").textContent).toBe(String(train.kcal));
    expect(screen.getByRole("img", { name: /热量/ }).textContent).toContain("还可以吃");
    expect(screen.getByRole("heading", { name: "今日圆环" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "数据分析" }));
    fireEvent.click(screen.getByRole("button", { name: "🗓 计划" }));
    const wed = screen.getByTestId("plan-3");
    expect(wed.textContent).toContain(String(train.kcal));
    fireEvent.click(wed);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "休息" }));
    expect(screen.getByRole("dialog").textContent).toContain("休息日·低碳");
    fireEvent.click(screen.getByRole("button", { name: "今日" }));
    expect(screen.getByTestId("today-analysis").textContent).toContain(`还可吃${calcTargets(PROFILE_DEFAULT, "rest").kcal}`);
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
    expect(screen.getByTestId("frequent-toggle").getAttribute("aria-expanded")).toBe("true");
    const input = screen.getByPlaceholderText("如：鸡胸、米饭、黄焖鸡");
    fireEvent.change(input, { target: { value: "mifan" } });
    expect(screen.getAllByText(/米饭\(蒸\)\(均值\)/).length).toBeGreaterThan(0);
    fireEvent.change(input, { target: { value: "" } });
    const row = within(screen.getByTestId("frequent-list")).getByTestId("quick-row");
    fireEvent.click(within(row).getByRole("button", { name: "公司食堂套餐 克数" }));
    fireEvent.click(within(row).getByRole("button", { name: "200克" }));
    fireEvent.click(within(row).getByRole("button", { name: "公司食堂套餐" }));
    expect(screen.getByPlaceholderText("如：鸡胸、米饭、黄焖鸡")).toBeTruthy();
    expect(screen.getByRole("button", { name: "撤销刚添加的" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "今日" }));
    const meals = document.querySelector("[data-meal]");
    expect(meals?.textContent).toContain("公司食堂套餐");
    expect(meals?.textContent).toContain("320");
  });
});

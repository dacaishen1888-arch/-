import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import type { Entry } from "../src/logic";

const combo = {
  "午餐套餐": [
    { id: 1, meal: "午餐", name: "米饭(熟)", grams: 200, k: 232, p: 5.2, c: 51.8, f: 0.6 },
    { id: 2, meal: "午餐", name: "水煮鸡胸肉", grams: 150, k: 177, p: 36, c: 0, f: 3 },
  ],
};

describe("opening a combo shows each food", () => {
  afterEach(() => cleanup());
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.scrollTo = () => {};
    localStorage.setItem("fl_remind", "0");
    localStorage.setItem("fl_profile_v29", "1");
    localStorage.setItem("fl_profile_v35", "1");
    localStorage.setItem("fl_tpl", JSON.stringify(combo));
  });

  it("lists every food when the combo is opened, and logs each as its own line", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /补剂·常规/ }));
    expect(screen.queryByTestId("combo-午餐套餐")).toBeNull();
    expect(screen.queryByRole("button", { name: "只加 米饭(熟)" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "点开 午餐套餐" }));
    const panel = screen.getByTestId("combo-午餐套餐");
    const foods = panel.querySelectorAll("[data-food]");
    expect(foods).toHaveLength(2);
    expect(foods[0].textContent).toContain("米饭(熟)");
    expect(foods[0].textContent).toContain("蛋 5.2g");
    expect(foods[0].textContent).toContain("碳 51.8g");
    expect(foods[1].textContent).toContain("水煮鸡胸肉");
    expect(foods[1].textContent).toContain("蛋 36g");

    const grams = within(panel).getByRole("textbox", { name: "米饭(熟) 克数" });
    fireEvent.change(grams, { target: { value: "100" } });
    fireEvent.blur(grams);
    fireEvent.click(within(screen.getByRole("group", { name: "水煮鸡胸肉 的餐次" })).getByRole("button", { name: "晚餐" }));
    const saved = JSON.parse(localStorage.getItem("fl_tpl") || "{}") as Record<string, Entry[]>;
    expect(saved["午餐套餐"][0]).toMatchObject({ name: "米饭(熟)", grams: 100, k: 116, p: 2.6 });
    expect(saved["午餐套餐"][1].meal).toBe("晚餐");

    fireEvent.click(screen.getByRole("button", { name: "只加 米饭(熟)" }));
    const lunch = document.querySelector('[data-meal="午餐"]');
    expect(lunch?.textContent).toContain("米饭(熟)");
    expect(lunch?.textContent).toContain("116");
    expect(lunch?.textContent).not.toContain("水煮鸡胸肉");
    expect(document.querySelector('[data-meal="晚餐"]')).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "只加 水煮鸡胸肉" }));
    const dinner = document.querySelector('[data-meal="晚餐"]');
    expect(dinner?.textContent).toContain("水煮鸡胸肉");
    expect(lunch?.textContent).not.toContain("水煮鸡胸肉");
    fireEvent.click(screen.getByRole("button", { name: "编辑午餐" }));
    fireEvent.click(screen.getByRole("button", { name: "删除 米饭(熟) ×1" }));
    expect(document.querySelector('[data-meal="午餐"]')).toBeNull();
    expect(document.querySelector('[data-meal="晚餐"]')?.textContent).toContain("水煮鸡胸肉");
    fireEvent.click(screen.getByRole("button", { name: "编辑晚餐" }));
    expect(screen.getByRole("button", { name: "删除 水煮鸡胸肉 ×1" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "从套餐移除 水煮鸡胸肉" }));
    const left = JSON.parse(localStorage.getItem("fl_tpl") || "{}") as Record<string, Entry[]>;
    expect(left["午餐套餐"].map((e) => e.name)).toEqual(["米饭(熟)"]);
    expect(screen.queryByRole("button", { name: "只加 水煮鸡胸肉" })).toBeNull();
    expect(document.querySelector('[data-meal="晚餐"]')?.textContent).toContain("水煮鸡胸肉");
  });

  it("still writes every combo food as its own diary line", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /补剂·常规/ }));
    fireEvent.click(screen.getByRole("button", { name: "展开 午餐套餐" }));
    expect(screen.getByTestId("combo-午餐套餐").querySelectorAll("[data-food]")).toHaveLength(2);
    fireEvent.click(within(screen.getByRole("group", { name: "午餐套餐 添加到" })).getByRole("button", { name: "午餐" }));
    fireEvent.click(screen.getByRole("button", { name: "编辑午餐" }));
    expect(screen.getByRole("button", { name: "删除 米饭(熟) ×1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "删除 水煮鸡胸肉 ×1" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "删除 米饭(熟) ×1" }));
    expect(document.querySelector('[data-meal="午餐"]')?.textContent).toContain("水煮鸡胸肉");
    expect(document.querySelector('[data-meal="午餐"]')?.textContent).not.toContain("米饭");
  });
});

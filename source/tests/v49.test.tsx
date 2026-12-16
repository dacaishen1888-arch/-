import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { addSeparateRoutines, myFoodLabel, type Entry, type Food } from "../src/logic";

const ready = () => {
  localStorage.clear();
  sessionStorage.clear();
  window.scrollTo = () => {};
  localStorage.setItem("fl_remind", "0");
  localStorage.setItem("fl_profile_v29", "1");
  localStorage.setItem("fl_profile_v35", "1");
};

describe("v49 separate routines and food protein", () => {
  afterEach(() => cleanup());
  beforeEach(() => ready());

  it("batch-adds several foods as separate routines, not one combined whole", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "编辑补剂和常规" }));
    fireEvent.click(screen.getByRole("button", { name: "+ 常规" }));
    const batch = screen.getByTestId("routine-batch");
    expect(within(batch).getByRole("button", { name: "存成一份套餐" })).toBeTruthy();
    const meals = within(batch).getByRole("group", { name: "批量常规的默认餐次" });
    fireEvent.click(within(meals).getByRole("button", { name: "午餐" }));
    fireEvent.change(within(batch).getByRole("textbox", { name: "搜索常规食物" }), { target: { value: "水煮鸡胸肉" } });
    fireEvent.click(within(batch).getByRole("button", { name: /水煮鸡胸肉/ }));
    fireEvent.click(within(meals).getByRole("button", { name: "早餐" }));
    fireEvent.change(within(batch).getByRole("textbox", { name: "搜索常规食物" }), { target: { value: "鸡蛋(整个)" } });
    fireEvent.click(within(batch).getByRole("button", { name: /鸡蛋\(整个\)/ }));
    const picks = screen.getByTestId("routine-picks");
    expect(picks.textContent).toContain("水煮鸡胸肉");
    expect(picks.textContent).toContain("午餐");
    expect(picks.textContent).toContain("鸡蛋(整个)");
    expect(picks.textContent).toContain("早餐");
    fireEvent.click(screen.getByRole("button", { name: "分开保存 2 条" }));

    const saved = JSON.parse(localStorage.getItem("fl_tpl") || "{}") as Record<string, Entry[]>;
    expect(saved["水煮鸡胸肉"]).toHaveLength(1);
    expect(saved["鸡蛋(整个)"]).toHaveLength(1);
    expect(saved["水煮鸡胸肉"][0]).toMatchObject({ meal: "午餐", grams: 150, name: "水煮鸡胸肉" });
    expect(saved["水煮鸡胸肉"][0].p).toBeCloseTo(36, 5);
    expect(saved["鸡蛋(整个)"][0]).toMatchObject({ meal: "早餐", grams: 50, name: "鸡蛋(整个)" });
    expect(Object.values(saved).some((es) => es.length > 1)).toBe(false);
    expect(document.querySelectorAll("[data-tpl]")).toHaveLength(2);

    window.confirm = () => true;
    fireEvent.click(screen.getByRole("button", { name: "删除 鸡蛋(整个)" }));
    const left = JSON.parse(localStorage.getItem("fl_tpl") || "{}") as Record<string, Entry[]>;
    expect(left["鸡蛋(整个)"]).toBeUndefined();
    expect(left["水煮鸡胸肉"]).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "删除 水煮鸡胸肉" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "完成编辑" }));
    fireEvent.click(screen.getByRole("button", { name: "添加 水煮鸡胸肉" }));
    const lunch = document.querySelector('[data-meal="午餐"]');
    expect(lunch?.textContent).toContain("水煮鸡胸肉");
    expect(document.querySelector('[data-meal="早餐"]')).toBeNull();
    expect(lunch?.textContent).not.toContain("鸡蛋");
    const today = Object.values(JSON.parse(localStorage.getItem("fl_log") || "{}") as Record<string, Entry[]>).flat();
    expect(today).toHaveLength(1);
    expect(today[0].name).toContain("水煮鸡胸肉");
    expect(today[0].meal).toBe("午餐");
  });

  it("keeps a named meal template and logs each food as its own line", () => {
    localStorage.setItem("fl_tpl", JSON.stringify({
      "午餐套餐": [
        { id: 1, meal: "午餐", name: "米饭(熟)", grams: 200, k: 232, p: 5.2, c: 51.8, f: 0.6 },
        { id: 2, meal: "午餐", name: "水煮鸡胸肉", grams: 150, k: 177, p: 36, c: 0, f: 3 },
      ],
    }));
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /补剂·常规/ }));
    expect(screen.getByText(/2样套餐/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "展开 午餐套餐" }));
    fireEvent.click(within(screen.getByRole("group", { name: "午餐套餐 添加到" })).getByRole("button", { name: "午餐" }));
    fireEvent.click(screen.getByRole("button", { name: "编辑午餐" }));
    expect(screen.getByRole("button", { name: "删除 米饭(熟) ×1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "删除 水煮鸡胸肉 ×1" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "删除 米饭(熟) ×1" }));
    expect(document.querySelector('[data-meal="午餐"]')?.textContent).toContain("水煮鸡胸肉");
    expect(document.querySelector('[data-meal="午餐"]')?.textContent).not.toContain("米饭");
  });

  it("shows protein for each saved food in 我的食物", () => {
    const scoop: Food = { n: "我的乳清", k: 118, p: 23.7, c: 1.7, f: 1.7, g: 1, su: "勺", u: "每勺", mine: true };
    const yogurt: Food = { n: "回填酸奶", k: 70, p: 10, c: 4, f: 2, g: 150, u: "100g", mine: true };
    expect(myFoodLabel(scoop)).toBe("我的乳清 · 1勺 · 118 kcal · 碳 1.7g · 蛋 23.7g · 脂 1.7g");
    expect(myFoodLabel(yogurt)).toBe("回填酸奶 · 150g · 105 kcal · 碳 6g · 蛋 15g · 脂 3g");
    localStorage.setItem("fl_myfoods", JSON.stringify([scoop, yogurt]));
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "添加食物" }));
    fireEvent.click(screen.getByTestId("mine-toggle"));
    const list = screen.getByTestId("mine-list");
    expect(list.textContent).toContain("蛋 23.7g");
    expect(list.textContent).toContain("蛋 15g");
    expect(list.querySelector("[data-protein='23.7']")).toBeTruthy();
    expect(list.querySelector("[data-protein='15']")).toBeTruthy();
    expect(screen.getByRole("button", { name: "删除 我的乳清" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "删除 回填酸奶" })).toBeTruthy();
  });

  it("does not overwrite an existing routine when splitting another batch", () => {
    const kept: Entry = { id: 1, meal: "晚餐", name: "水煮鸡胸肉", grams: 100, k: 118, p: 24, c: 0, f: 2 };
    const next = addSeparateRoutines({ "水煮鸡胸肉": [kept] }, [
      { meal: "午餐", name: "水煮鸡胸肉", grams: 150, k: 177, p: 36, c: 0, f: 3 },
      { meal: "早餐", name: "鸡蛋(整个)", grams: 50, k: 72, p: 6.65, c: 0.75, f: 4.4 },
    ]);
    expect(next["水煮鸡胸肉"][0]).toEqual(kept);
    expect(next["水煮鸡胸肉 2"][0].grams).toBe(150);
    expect(next["鸡蛋(整个)"][0].meal).toBe("早餐");
  });
});

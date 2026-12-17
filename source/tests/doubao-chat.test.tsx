import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { AiChat } from "../src/AiChat";
import { TALK_KEY } from "../src/aiChat";

const plate = "30个豆腐 100g糖黄糕 瘦肉50g 土豆粉条烩菜160g 猪肉莲菜饺子30g 猪耳朵50g 猪肝30g 热量：710 kcal 蛋白质：35 g 脂肪：29 g 碳水：75 g";

describe("doubao dialogue on the phone", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.scrollTo = () => {};
    localStorage.setItem("fl_remind", "0");
    localStorage.setItem("fl_profile_v29", "1");
    localStorage.setItem("fl_profile_v35", "1");
  });
  afterEach(() => cleanup());

  it("keeps the stated meal total in the add-page reply and lists each food on 分开计算", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "添加食物" }));
    const box = screen.getByPlaceholderText("如：鸡胸、米饭、黄焖鸡");
    fireEvent.change(box, { target: { value: plate } });
    const dock = screen.getByTestId("speech-dock");
    expect(dock.textContent).toContain("7 样");
    expect(dock.textContent).toContain("710");
    expect(dock.textContent).toContain("北豆腐");
    expect(dock.textContent).toContain("糖黄糕");
    expect(dock.textContent).not.toContain("3000");
    expect(screen.getByTestId("speech-reply").textContent).toContain("热量：710 kcal");
    expect(screen.getByTestId("speech-reply").textContent).toContain("蛋白质：35 g");
    fireEvent.change(box, { target: { value: "分开计算" } });
    const reply = screen.getByTestId("speech-reply").textContent || "";
    expect(reply).toContain("北豆腐 30g：蛋白质 3.7 g");
    expect(reply).toContain("糖黄糕 100g：蛋白质 —");
    expect(reply).toContain("猪肝 30g：蛋白质 5.8 g");
    expect(reply).not.toContain("蛋白质 2.3 g");
    expect(reply).toContain("蛋白质");
    expect(reply).toContain("脂肪");
    expect(reply).toContain("碳水");
    expect(reply).toContain("热量");
    expect(localStorage.getItem("fl_log") || "").not.toContain("北豆腐");
    expect(localStorage.getItem(TALK_KEY) || "").not.toContain("fl_log");
  });

  it("estimates the cold dishes from my foods on the add page", () => {
    localStorage.setItem("fl_myfoods", JSON.stringify([
      { n: "白菜豆干", k: 90, p: 7, c: 6, f: 1, g: 100, u: "100g", mine: true },
      { n: "西兰花紫甘蓝胡萝卜凉菜120g（少油）", k: 63, p: 3.3, c: 5.8, f: 1.7, g: 100, u: "100g", mine: true },
      { n: "东北血肠100g（无肥肉）", k: 90, p: 10, c: 7, f: 5, g: 100, u: "100g", mine: true },
    ]));
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "添加食物" }));
    fireEvent.change(screen.getByPlaceholderText("如：鸡胸、米饭、黄焖鸡"), { target: { value: "白菜豆干 200g 西兰花紫甘蓝胡萝卜凉菜 120g 东北血肠 100g" } });
    const reply = screen.getByTestId("speech-reply").textContent || "";
    expect(reply).toContain("东北血肠100g（无肥肉）");
    expect(reply).toContain("热量：346 kcal");
    expect(reply).toContain("蛋白质：28 g");
    expect(reply).toContain("碳水：26 g");
    expect(reply).toContain("脂肪：9 g");
    expect(reply).not.toContain("没有另做估算");
  });

  it("remembers the chat after leaving the add page and does not write it into the food log", async () => {
    const props = { date: "2026-12-17", meal: "午餐", today: "2026-12-17", setDate: () => {}, setMeal: () => {}, flash: () => {}, onCommit: () => {}, onRemember: () => {} };
    const first = render(<AiChat {...props} />);
    fireEvent.change(screen.getByTestId("ai-txt"), { target: { value: "之后全部按这个来。" } });
    fireEvent.click(screen.getByTestId("ai-send"));
    expect(await screen.findByText(/之后都按这个格式/)).toBeTruthy();
    expect(localStorage.getItem(TALK_KEY)).toContain("之后全部按这个来");
    expect(localStorage.getItem("fl_log")).toBeNull();
    first.unmount();
    render(<AiChat {...props} />);
    expect(screen.getByText(/之后全部按这个来/)).toBeTruthy();
    fireEvent.change(screen.getByTestId("ai-txt"), { target: { value: "白菜豆干 200g 西兰花紫甘蓝胡萝卜凉菜 120g 东北血肠 100g" } });
    fireEvent.click(screen.getByTestId("ai-send"));
    const bubble = await screen.findByText(/总重：420 g/);
    expect(bubble.textContent).toContain("白菜豆干200g");
    expect(bubble.textContent).toContain("没有另做估算");
    expect(localStorage.getItem("fl_log") || "").not.toContain("白菜豆干");
    expect(localStorage.getItem(TALK_KEY)).toContain("总重：420 g");
  });
});

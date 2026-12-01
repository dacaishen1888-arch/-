import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { addDays, mondayOf, shanghaiToday } from "../src/logic";

describe("simple week view", () => {
  afterEach(() => cleanup());
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("fl_remind", "0");
    localStorage.setItem("fl_profile_v29", "1");
    localStorage.setItem("fl_profile_v35", "1");
  });

  it("keeps the week summary out of the daily view", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "📈 数据分析" }));
    expect(screen.getByTestId("day-view")).toBeTruthy();
    expect(screen.queryByTestId("week-panel")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "一周" }));
    expect(screen.queryByTestId("day-view")).toBeNull();
    const panel = screen.getByTestId("week-panel");
    expect(panel.textContent).toContain("未记录");
    expect(panel.querySelector(".ct-mrow")).toBeNull();
    expect(panel.querySelector(".ct-sqs")).toBeNull();
    const ring = screen.getByRole("img", { name: /未记录/ });
    expect(ring.getAttribute("aria-label")).toContain("碳水");
    const days = screen.getAllByRole("button", { name: /查看 / });
    expect(days.map((b) => b.textContent)).toEqual(["周一", "周二", "周三", "周四", "周五", "周六", "周日"]);
    const mon = mondayOf(shanghaiToday());
    expect(days[0].getAttribute("data-date")).toBe(mon);
    expect(days[6].getAttribute("data-date")).toBe(addDays(mon, 6));
    expect((screen.getByRole("button", { name: "下一周" }) as HTMLButtonElement).disabled).toBe(true);
    if (addDays(mon, 6) > shanghaiToday()) expect(panel.textContent).toContain("截至今天");
    fireEvent.click(screen.getByRole("button", { name: "上一周" }));
    expect((screen.getByRole("button", { name: "下一周" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getAllByRole("button", { name: /查看 / })[0].getAttribute("data-date")).toBe(addDays(mon, -7));
    fireEvent.click(screen.getByRole("button", { name: "下一周" }));
    expect((screen.getByRole("button", { name: "下一周" }) as HTMLButtonElement).disabled).toBe(true);
    const back = screen.getAllByRole("button", { name: /查看 / });
    const iso = back[6].getAttribute("data-date");
    fireEvent.click(back[6]);
    expect(screen.getByTestId("day-view")).toBeTruthy();
    expect(screen.queryByTestId("week-panel")).toBeNull();
    expect((screen.getByLabelText("日期") as HTMLInputElement).value).toBe(iso);
  });

  it("maps Saturday to the mid cardio target and still lets that day be overridden", () => {
    render(<App />);
    const date = screen.getByLabelText("日期") as HTMLInputElement;
    fireEvent.change(date, { target: { value: "2026-12-05" } });
    const badge = screen.getByTestId("day-type");
    expect(badge.textContent).toContain("有氧日·中碳");
    expect(badge.getAttribute("data-kind")).toBe("cardio");
    expect(badge.getAttribute("data-manual")).toBe("0");
    expect(screen.getByRole("img", { name: /1880/ }).getAttribute("aria-label")).toMatch(/160.175/);
    expect(screen.getByRole("img", { name: /1880/ }).getAttribute("aria-label")).toMatch(/140.160/);
    fireEvent.click(screen.getByRole("button", { name: "休息日·低碳" }));
    expect(screen.getByTestId("day-type").textContent).toContain("休息日·低碳·手动");
    expect(screen.getByRole("img", { name: /1725/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "休息日·低碳" }));
    expect(screen.getByTestId("day-type").getAttribute("data-manual")).toBe("0");
    expect(screen.getByTestId("day-type").getAttribute("data-kind")).toBe("cardio");
    fireEvent.change(date, { target: { value: "2026-12-04" } });
    expect(screen.getByTestId("day-type").textContent).toContain("训练日·高碳");
    expect(screen.getByRole("img", { name: /2115/ })).toBeTruthy();
    fireEvent.change(date, { target: { value: "2026-12-02" } });
    expect(screen.getByTestId("day-type").getAttribute("data-kind")).toBe("train");
    expect(screen.getByTestId("leg-note").textContent).toContain("240");
    fireEvent.change(date, { target: { value: "2026-12-06" } });
    expect(screen.getByTestId("day-type").getAttribute("data-kind")).toBe("rest");
    expect(screen.queryByTestId("leg-note")).toBeNull();
    expect(screen.getByRole("img", { name: /1725/ }).getAttribute("aria-label")).toMatch(/100.120/);
  });
});

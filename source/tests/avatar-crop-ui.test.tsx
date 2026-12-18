import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { PROFILE_DEFAULT } from "../src/logic";

class FakeImage {
  naturalWidth = 400;
  naturalHeight = 800;
  width = 400;
  height = 800;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private current = "";
  set src(value: string) {
    this.current = value;
    queueMicrotask(() => this.onload?.());
  }
  get src() { return this.current; }
}

const draws: number[][] = [];
let urlCalls = 0;

function boot() {
  localStorage.clear();
  sessionStorage.clear();
  window.scrollTo = () => {};
  localStorage.setItem("fl_remind", "0");
  localStorage.setItem("fl_profile_v29", "1");
  localStorage.setItem("fl_profile_v35", "1");
  draws.length = 0;
  urlCalls = 0;
  vi.stubGlobal("Image", FakeImage);
  URL.createObjectURL = () => "blob:avatar";
  URL.revokeObjectURL = () => {};
}

function installCanvas() {
  HTMLCanvasElement.prototype.getContext = function () {
    return {
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      fillStyle: "",
      fillRect() {},
      drawImage: (...args: number[]) => { draws.push(args); },
    } as unknown as CanvasRenderingContext2D;
  };
  HTMLCanvasElement.prototype.toDataURL = () => {
    urlCalls += 1;
    return "data:image/jpeg;base64,cropped";
  };
}

async function openCrop(name = "tall.jpg") {
  fireEvent.click(screen.getByRole("button", { name: "我的" }));
  const input = screen.getByLabelText("头像") as HTMLInputElement;
  const file = new File(["portrait"], name, { type: "image/jpeg" });
  fireEvent.change(input, { target: { files: [file] } });
  expect(await screen.findByRole("dialog", { name: "裁剪头像" })).toBeTruthy();
  await screen.findByTestId("avatar-crop-photo");
  return input;
}

const origGetContext = HTMLCanvasElement.prototype.getContext;
const origToDataURL = HTMLCanvasElement.prototype.toDataURL;

describe("avatar crop dialog", () => {
  beforeEach(boot);
  afterEach(() => {
    cleanup();
    HTMLCanvasElement.prototype.getContext = origGetContext;
    HTMLCanvasElement.prototype.toDataURL = origToDataURL;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("opens a square cover crop and does not save a stretched avatar yet", async () => {
    render(<App />);
    await openCrop();
    const photo = screen.getByTestId("avatar-crop-photo") as HTMLImageElement;
    const width = parseFloat(photo.style.width);
    const height = parseFloat(photo.style.height);
    expect(height / width).toBeCloseTo(2, 4);
    expect(width).toBeGreaterThanOrEqual(80);
    const stage = screen.getByTestId("avatar-crop-stage");
    expect(Number(stage.getAttribute("data-x"))).toBeCloseTo(0, 3);
    expect(Number(stage.getAttribute("data-y"))).toBeLessThan(0);
    const saved = JSON.parse(localStorage.getItem("fl_profile_v2") || "{}") as { avatar?: string };
    expect(saved.avatar).toBeUndefined();
    const actions = screen.getByTestId("avatar-crop-actions");
    expect(actions.style.flexWrap).toBe("nowrap");
    expect(getComputedStyle(actions).flexWrap).toBe("nowrap");
    for (const label of ["取消", "重选", "使用头像"]) {
      const button = screen.getByRole("button", { name: label });
      expect(button.textContent).toBe(label);
      expect(button.style.whiteSpace).toBe("nowrap");
      expect(button.style.writingMode).toBe("horizontal-tb");
      expect(parseFloat(button.style.minHeight)).toBeGreaterThanOrEqual(44);
    }
    expect(screen.getByRole("dialog", { name: "裁剪头像" }).textContent).toContain("拖动调整位置");
    expect(screen.getByRole("slider", { name: "缩放" })).toBeTruthy();
  });

  it("drags, zooms, and pinches without uncovering the frame", async () => {
    render(<App />);
    await openCrop();
    const stage = screen.getByTestId("avatar-crop-stage");
    const before = Number(stage.getAttribute("data-y"));
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 140, clientY: 200, pointerType: "touch" });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 140, clientY: 140, pointerType: "touch" });
    const dragged = Number(stage.getAttribute("data-y"));
    expect(dragged).toBeLessThan(before);
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 140, clientY: -4000, pointerType: "touch" });
    const photo = screen.getByTestId("avatar-crop-photo") as HTMLImageElement;
    const beforeWidth = parseFloat(photo.style.width);
    const minY = beforeWidth - parseFloat(photo.style.height);
    expect(Number(stage.getAttribute("data-y"))).toBeCloseTo(minY, 2);
    expect(Number(stage.getAttribute("data-x"))).toBeCloseTo(0, 2);
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 140, clientY: 0 });

    fireEvent.change(screen.getByRole("slider", { name: "缩放" }), { target: { value: "2" } });
    expect(Number(stage.getAttribute("data-zoom"))).toBeCloseTo(2, 4);
    const zoomed = screen.getByTestId("avatar-crop-photo") as HTMLImageElement;
    expect(parseFloat(zoomed.style.height) / parseFloat(zoomed.style.width)).toBeCloseTo(2, 4);
    expect(parseFloat(zoomed.style.width)).toBeGreaterThan(beforeWidth);

    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 40, clientY: 140, pointerType: "touch" });
    fireEvent.pointerDown(stage, { pointerId: 2, clientX: 140, clientY: 140, pointerType: "touch" });
    fireEvent.pointerMove(stage, { pointerId: 2, clientX: 340, clientY: 140, pointerType: "touch" });
    expect(Number(stage.getAttribute("data-zoom"))).toBeGreaterThan(2);
    expect(Number(stage.getAttribute("data-zoom"))).toBeLessThanOrEqual(3);
    const pinched = screen.getByTestId("avatar-crop-photo") as HTMLImageElement;
    expect(parseFloat(pinched.style.height) / parseFloat(pinched.style.width)).toBeCloseTo(2, 4);
  });

  it("resets the file input on cancel and reselect so the same photo can be chosen again", async () => {
    render(<App />);
    const input = await openCrop();
    Object.defineProperty(input, "value", { configurable: true, writable: true, value: "C:\\fakepath\\tall.jpg" });
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(input.value).toBe("");
    expect(screen.queryByRole("dialog", { name: "裁剪头像" })).toBeNull();

    fireEvent.change(input, { target: { files: [new File(["portrait"], "tall.jpg", { type: "image/jpeg" })] } });
    expect(await screen.findByRole("dialog", { name: "裁剪头像" })).toBeTruthy();
    Object.defineProperty(input, "value", { configurable: true, writable: true, value: "C:\\fakepath\\tall.jpg" });
    const click = vi.spyOn(input, "click").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "重选" }));
    expect(input.value).toBe("");
    expect(click).toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "裁剪头像" })).toBeTruthy();
  });

  it("saves the cropped square through the existing profile path and covers every avatar image", async () => {
    installCanvas();
    localStorage.setItem("fl_profile_v2", JSON.stringify({ ...PROFILE_DEFAULT, avatar: "data:image/jpeg;base64,old", nick: "测" }));
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "我的" }));
    const header = document.querySelector("img.ct-ava") as HTMLImageElement;
    const large = document.querySelector(".ct-ava-lg img") as HTMLImageElement;
    expect(header.style.objectFit).toBe("cover");
    expect(large.style.objectFit).toBe("cover");
    expect(getComputedStyle(header).objectFit).toBe("cover");
    expect(getComputedStyle(large).objectFit).toBe("cover");

    const input = await openCrop();
    fireEvent.click(screen.getByRole("button", { name: "使用头像" }));
    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem("fl_profile_v2") || "{}") as { avatar?: string };
      expect(saved.avatar).toBe("data:image/jpeg;base64,cropped");
    });
    expect(urlCalls).toBe(1);
    expect(draws[0]).toHaveLength(9);
    const [, sx, sy, sw, sh, dx, dy, dw, dh] = draws[0];
    expect(sx).toBeCloseTo(0, 3);
    expect(sy).toBeCloseTo(200, 3);
    expect(sw).toBeCloseTo(400, 3);
    expect(sh).toBeCloseTo(400, 3);
    expect([dx, dy, dw, dh]).toEqual([0, 0, 320, 320]);
    expect(screen.queryByRole("dialog", { name: "裁剪头像" })).toBeNull();
    expect(input.value).toBe("");
    const shown = document.querySelectorAll("img.ct-ava, .ct-ava-lg img");
    expect(shown.length).toBe(2);
    shown.forEach((node) => {
      const img = node as HTMLImageElement;
      expect(img.getAttribute("src")).toBe("data:image/jpeg;base64,cropped");
      expect(img.style.objectFit).toBe("cover");
    });
  });
});

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("html-to-image", () => ({
  toBlob: vi.fn(async (node: HTMLElement) => {
    expect(node.querySelector("[data-share-hide='1']")).toBeTruthy();
    expect(node.querySelector(".ct-shot-foot")?.textContent).toContain("我的卡路里");
    return new Blob(["png"], { type: "image/png" });
  }),
}));

import App from "../src/App";
import { deliverShot } from "../src/sharePage";

describe("page share", () => {
  afterEach(() => cleanup());
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("fl_remind", "0");
    localStorage.setItem("fl_profile_v29", "1");
    localStorage.setItem("fl_profile_v35", "1");
  });

  it("offers a preview when the device cannot share files", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "分享长图" }));
    expect(await screen.findByRole("dialog", { name: "长图预览" })).toBeTruthy();
    expect(screen.getByText("长按图片可以保存到相册")).toBeTruthy();
    expect(screen.getByRole("link", { name: "下载" })).toBeTruthy();
  });

  it("uses the system share sheet when files can be shared", async () => {
    const share = vi.fn(async () => {});
    const canShare = vi.fn(() => true);
    Object.assign(navigator, { share, canShare });
    const mode = await deliverShot(new Blob(["png"], { type: "image/png" }), "我的卡路里-2026-12-16.png");
    expect(mode).toBe("shared");
    expect(share).toHaveBeenCalled();
    const data = share.mock.calls[0][0] as { files: File[] };
    expect(data.files[0].type).toBe("image/png");
  });
});

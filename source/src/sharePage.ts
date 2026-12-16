import { toBlob } from "html-to-image";

export async function capturePage(root: HTMLElement, caption: string): Promise<Blob> {
  const foot = document.createElement("div");
  foot.className = "ct-shot-foot";
  foot.textContent = caption;
  root.appendChild(foot);
  try {
    const blob = await toBlob(root, {
      pixelRatio: 2,
      backgroundColor: "#10080d",
      cacheBust: true,
      skipFonts: true,
      filter: (node) => !(node instanceof HTMLElement && node.dataset.shareHide === "1"),
    });
    if (!blob) throw new Error("没有生成图片");
    return blob;
  } finally {
    foot.remove();
  }
}

export async function deliverShot(blob: Blob, filename: string): Promise<"shared" | "preview"> {
  const file = new File([blob], filename, { type: "image/png" });
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  try {
    if (typeof nav.canShare === "function" && nav.canShare({ files: [file] }) && typeof nav.share === "function") {
      await nav.share({ files: [file], title: "我的卡路里" });
      return "shared";
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return "shared";
  }
  return "preview";
}

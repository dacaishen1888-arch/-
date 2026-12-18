import { describe, expect, it } from "vitest";
import {
  AVATAR_URL_BUDGET,
  AVATAR_VIEW_FALLBACK,
  SYNC_VALUE_LIMIT,
  avatarExportSteps,
  centeredFrame,
  clampFrame,
  clampOffset,
  clampZoom,
  coverScale,
  displaySize,
  exportAvatarDataUrl,
  frameBox,
  imageSize,
  paintAvatar,
  panBy,
  pickAvatarExport,
  pinchFrame,
  rescaleFrame,
  sourceRect,
  zoomAbout,
  type CropFrame,
  type ImageSize,
  type SourceRect,
} from "../src/avatarCrop";

const portrait: ImageSize = { width: 400, height: 800 };
const landscape: ImageSize = { width: 800, height: 400 };
const square: ImageSize = { width: 500, height: 500 };
const view = 280;

function assertCovers(frame: CropFrame, image: ImageSize, edge: number) {
  const box = frameBox(frame, image, edge);
  expect(box.zoom).toBeGreaterThanOrEqual(1);
  expect(box.zoom).toBeLessThanOrEqual(3);
  expect(box.x).toBeLessThanOrEqual(0.02);
  expect(box.y).toBeLessThanOrEqual(0.02);
  expect(box.x + box.width).toBeGreaterThanOrEqual(edge - 0.02);
  expect(box.y + box.height).toBeGreaterThanOrEqual(edge - 0.02);
  expect(box.width / box.height).toBeCloseTo(image.width / image.height, 5);
}

function assertSquareCrop(rect: SourceRect, image: ImageSize) {
  expect(rect.sw).toBeCloseTo(rect.sh, 4);
  expect(rect.sx).toBeGreaterThanOrEqual(-1e-6);
  expect(rect.sy).toBeGreaterThanOrEqual(-1e-6);
  expect(rect.sx + rect.sw).toBeLessThanOrEqual(image.width + 0.05);
  expect(rect.sy + rect.sh).toBeLessThanOrEqual(image.height + 0.05);
}

describe("avatar crop geometry", () => {
  it("covers the square in proportion and never stretches a tall or wide photo", () => {
    for (const image of [portrait, landscape, square, { width: 3, height: 1000 }, { width: 1000, height: 3 }]) {
      for (const zoom of [1, 1.7, 3]) {
        const box = displaySize(image, view, zoom);
        expect(box.width).toBeGreaterThanOrEqual(view - 1e-6);
        expect(box.height).toBeGreaterThanOrEqual(view - 1e-6);
        expect(box.width / box.height).toBeCloseTo(image.width / image.height, 5);
        expect(coverScale(image, view)).toBeCloseTo(Math.max(view / image.width, view / image.height), 8);
      }
    }
    const tall = displaySize(portrait, view, 1);
    expect(tall.width).toBeCloseTo(view, 5);
    expect(tall.height).toBeCloseTo(view * 2, 5);
    expect(tall).not.toEqual({ width: view, height: view });
  });

  it("starts as a centered cover crop", () => {
    const tall = sourceRect(centeredFrame(portrait, view), portrait, view);
    expect(tall.sx).toBeCloseTo(0, 4);
    expect(tall.sy).toBeCloseTo(200, 4);
    expect(tall.sw).toBeCloseTo(400, 4);
    expect(tall.sh).toBeCloseTo(400, 4);
    const wide = sourceRect(centeredFrame(landscape, view), landscape, view);
    expect(wide.sx).toBeCloseTo(200, 4);
    expect(wide.sy).toBeCloseTo(0, 4);
    expect(wide.sw).toBeCloseTo(400, 4);
    expect(wide.sh).toBeCloseTo(400, 4);
    const even = sourceRect(centeredFrame(square, view), square, view);
    expect(even.sx).toBeCloseTo(0, 4);
    expect(even.sy).toBeCloseTo(0, 4);
    expect(even.sw).toBeCloseTo(500, 4);
  });

  it("keeps the viewport center while zooming and clamps the range", () => {
    expect(clampZoom(0)).toBe(1);
    expect(clampZoom(9)).toBe(3);
    expect(clampZoom(Number.NaN)).toBe(1);
    const start = centeredFrame(portrait, view, 1);
    const zoomed = zoomAbout(start, 2, portrait, view);
    const rect = sourceRect(zoomed, portrait, view);
    expect(zoomed.zoom).toBeCloseTo(2, 5);
    expect(rect.sx + rect.sw / 2).toBeCloseTo(200, 3);
    expect(rect.sy + rect.sh / 2).toBeCloseTo(400, 3);
    expect(rect.sw).toBeCloseTo(200, 3);
    expect(clampFrame({ x: 0, y: 0, zoom: 8 }, portrait, view).zoom).toBe(3);
    assertCovers(zoomAbout(start, 2.4, portrait, view, 0, 0), portrait, view);
  });

  it("clamps a drag so the photo still fills the frame", () => {
    const start = centeredFrame(portrait, view);
    const moved = panBy(start, 500, -500, portrait, view);
    expect(moved.x).toBeCloseTo(0, 4);
    expect(moved.y).toBeCloseTo(view - displaySize(portrait, view, 1).height, 4);
    expect(clampOffset(40, view, view)).toBe(0);
    expect(clampOffset(-999, 560, view)).toBe(view - 560);
    const locked = panBy(centeredFrame(square, view), 40, -30, square, view);
    expect(locked.x).toBeCloseTo(0, 4);
    expect(locked.y).toBeCloseTo(0, 4);
    for (const image of [portrait, landscape, square]) {
      for (const zoom of [1, 2, 3]) {
        const base = centeredFrame(image, view, zoom);
        assertCovers(base, image, view);
        assertCovers(panBy(base, 10_000, -10_000, image, view), image, view);
        assertCovers(panBy(base, -10_000, 10_000, image, view), image, view);
        assertSquareCrop(sourceRect(panBy(base, 80, -40, image, view), image, view), image);
      }
    }
  });

  it("pinches around a point and still covers the frame at the zoom cap", () => {
    const start = centeredFrame(portrait, view, 1);
    const doubled = pinchFrame(start, 100, 200, portrait, view, view / 2, view / 2);
    expect(doubled.zoom).toBeCloseTo(2, 4);
    assertCovers(doubled, portrait, view);
    const capped = pinchFrame(start, 100, 900, portrait, view, 20, 20, 30, -40);
    expect(capped.zoom).toBe(3);
    assertCovers(capped, portrait, view);
    const slid = pinchFrame(start, 100, 100, portrait, view, view / 2, view / 2, 0, -40);
    expect(slid.zoom).toBeCloseTo(1, 5);
    expect(slid.y).toBeCloseTo(start.y - 40, 4);
  });

  it("keeps the same relative crop when the viewport is resized", () => {
    const start = centeredFrame(portrait, view, 1.4);
    const next = rescaleFrame(start, portrait, view, 300);
    const before = sourceRect(start, portrait, view);
    const after = sourceRect(next, portrait, 300);
    expect(after.sx).toBeCloseTo(before.sx, 3);
    expect(after.sy).toBeCloseTo(before.sy, 3);
    expect(after.sw).toBeCloseTo(before.sw, 3);
    expect(next.zoom).toBeCloseTo(start.zoom, 5);
    assertCovers(next, portrait, 300);
  });
});

describe("avatar export", () => {
  it("paints a square crop into a square canvas instead of squashing the whole photo", () => {
    const rect = sourceRect(centeredFrame(portrait, view), portrait, view);
    const draws: number[] = [];
    paintAvatar(portrait, rect, {
      width: 320,
      height: 320,
      getContext: () => ({
        imageSmoothingEnabled: false,
        fillRect: () => {},
        drawImage: (_image, sx, sy, sw, sh, dx, dy, dw, dh) => {
          draws.push(sx, sy, sw, sh, dx, dy, dw, dh);
        },
      }),
    });
    expect(draws).toEqual([0, 200, 400, 400, 0, 0, 320, 320]);
    expect(draws[2] / draws[3]).toBeCloseTo(1, 5);
    expect(draws[6] / draws[2]).toBeCloseTo(draws[7] / draws[3], 5);
    expect(imageSize({ naturalWidth: 12, naturalHeight: 40, width: 1, height: 1 })).toEqual({ width: 12, height: 40 });
  });

  it("prefers 320 and drops quality or size until the data URL fits the sync budget", () => {
    expect(AVATAR_URL_BUDGET).toBeLessThan(SYNC_VALUE_LIMIT);
    expect(AVATAR_VIEW_FALLBACK).toBeGreaterThan(0);
    const steps = avatarExportSteps();
    expect(steps[0]).toEqual({ size: 320, quality: 0.86 });
    expect(steps.some((step) => step.size === 256)).toBe(true);
    expect(pickAvatarExport(() => 1000)).toEqual(steps[0]);
    const tighter = pickAvatarExport((step) => (step.size === 320 && step.quality > 0.7 ? 200_000 : 1000));
    expect(tighter.size).toBe(320);
    expect(tighter.quality).toBeLessThanOrEqual(0.7);
    expect(pickAvatarExport(() => SYNC_VALUE_LIMIT).size).toBe(steps[steps.length - 1].size);

    const seen: { size: number; quality: number }[] = [];
    const origGet = HTMLCanvasElement.prototype.getContext;
    const origUrl = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.getContext = function () {
      return {
        imageSmoothingEnabled: true,
        imageSmoothingQuality: "high",
        fillStyle: "",
        fillRect() {},
        drawImage() {},
      } as unknown as CanvasRenderingContext2D;
    };
    HTMLCanvasElement.prototype.toDataURL = function (_type?: string, quality?: number) {
      const size = this.width;
      seen.push({ size, quality: quality ?? 0 });
      if (size === 320 && (quality ?? 0) > 0.8) return `data:image/jpeg;base64,${"x".repeat(AVATAR_URL_BUDGET)}`;
      return "data:image/jpeg;base64,ok";
    };
    try {
      const image = { width: 400, height: 800, naturalWidth: 400, naturalHeight: 800 } as HTMLImageElement;
      const url = exportAvatarDataUrl(image, centeredFrame(portrait, view), view);
      expect(url).toBe("data:image/jpeg;base64,ok");
      expect(url.length).toBeLessThanOrEqual(AVATAR_URL_BUDGET);
      expect(seen[0].size).toBe(320);
      expect(seen.at(-1)?.size).toBe(320);
      expect(seen.at(-1)?.quality).toBeLessThanOrEqual(0.8);
    } finally {
      HTMLCanvasElement.prototype.getContext = origGet;
      HTMLCanvasElement.prototype.toDataURL = origUrl;
    }
  });
});

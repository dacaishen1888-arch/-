/** Cloud sync rejects one stored value above this many characters (worker MAX_VALUE_BYTES). */
export const SYNC_VALUE_LIMIT = 200_000;
/**
 * Avatar is one field inside fl_profile_v2, so the data URL stays under the sync cap
 * with room for the rest of the profile document.
 */
export const AVATAR_URL_BUDGET = 150_000;
export const AVATAR_MIN_ZOOM = 1;
export const AVATAR_MAX_ZOOM = 3;
export const AVATAR_VIEW_FALLBACK = 280;

export type ImageSize = { width: number; height: number };
export type CropFrame = { x: number; y: number; zoom: number };
export type SourceRect = { sx: number; sy: number; sw: number; sh: number };
export type ExportStep = { size: number; quality: number };

const QUALITIES = [0.86, 0.78, 0.7, 0.62, 0.54, 0.46];

export function avatarExportSteps(): ExportStep[] {
  const steps: ExportStep[] = [];
  for (const size of [320, 256]) {
    for (const quality of QUALITIES) steps.push({ size, quality });
  }
  steps.push({ size: 192, quality: 0.46 }, { size: 128, quality: 0.42 });
  return steps;
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return AVATAR_MIN_ZOOM;
  return Math.min(AVATAR_MAX_ZOOM, Math.max(AVATAR_MIN_ZOOM, zoom));
}

export function coverScale(image: ImageSize, view: number): number {
  const width = Math.max(1, image.width);
  const height = Math.max(1, image.height);
  const edge = Math.max(1, view);
  return Math.max(edge / width, edge / height);
}

export function displaySize(image: ImageSize, view: number, zoom: number): { width: number; height: number } {
  const scale = coverScale(image, view) * clampZoom(zoom);
  return { width: Math.max(1, image.width) * scale, height: Math.max(1, image.height) * scale };
}

/** Keep the scaled bitmap covering the square. Both axes stay <= 0 and reach the far edge. */
export function clampOffset(offset: number, display: number, view: number): number {
  const min = Math.min(0, view - display);
  if (!Number.isFinite(offset)) return min / 2;
  return Math.min(0, Math.max(min, offset));
}

export function clampFrame(frame: CropFrame, image: ImageSize, view: number): CropFrame {
  const zoom = clampZoom(frame.zoom);
  const box = displaySize(image, view, zoom);
  return {
    x: clampOffset(frame.x, box.width, view),
    y: clampOffset(frame.y, box.height, view),
    zoom,
  };
}

export function centeredFrame(image: ImageSize, view: number, zoom = AVATAR_MIN_ZOOM): CropFrame {
  const z = clampZoom(zoom);
  const box = displaySize(image, view, z);
  return clampFrame({ x: (view - box.width) / 2, y: (view - box.height) / 2, zoom: z }, image, view);
}

export function panBy(frame: CropFrame, dx: number, dy: number, image: ImageSize, view: number): CropFrame {
  return clampFrame({ x: frame.x + dx, y: frame.y + dy, zoom: frame.zoom }, image, view);
}

/** Zoom around a point in the crop viewport so that point stays under the fingers or the slider. */
export function zoomAbout(frame: CropFrame, nextZoom: number, image: ImageSize, view: number, originX = view / 2, originY = view / 2): CropFrame {
  const fitted = clampFrame(frame, image, view);
  const z1 = clampZoom(nextZoom);
  const s0 = coverScale(image, view) * fitted.zoom;
  const s1 = coverScale(image, view) * z1;
  if (!(s0 > 0)) return centeredFrame(image, view, z1);
  const ix = (originX - fitted.x) / s0;
  const iy = (originY - fitted.y) / s0;
  return clampFrame({ x: originX - ix * s1, y: originY - iy * s1, zoom: z1 }, image, view);
}

export function pinchFrame(
  start: CropFrame,
  startDist: number,
  nextDist: number,
  image: ImageSize,
  view: number,
  originX: number,
  originY: number,
  panX = 0,
  panY = 0,
): CropFrame {
  const ratio = startDist > 0 && Number.isFinite(nextDist) ? nextDist / startDist : 1;
  const zoomed = zoomAbout(start, start.zoom * ratio, image, view, originX, originY);
  return panBy(zoomed, panX, panY, image, view);
}

export function rescaleFrame(frame: CropFrame, image: ImageSize, fromView: number, toView: number): CropFrame {
  if (!(fromView > 0) || !(toView > 0) || fromView === toView) return clampFrame(frame, image, toView || fromView || AVATAR_VIEW_FALLBACK);
  const k = toView / fromView;
  return clampFrame({ x: frame.x * k, y: frame.y * k, zoom: frame.zoom }, image, toView);
}

export function sourceRect(frame: CropFrame, image: ImageSize, view: number): SourceRect {
  const fitted = clampFrame(frame, image, view);
  const scale = coverScale(image, view) * fitted.zoom;
  const safe = scale > 0 ? scale : 1;
  const width = Math.max(1, image.width);
  const height = Math.max(1, image.height);
  let sw = view / safe;
  let sh = view / safe;
  let sx = Math.max(0, -fitted.x / safe);
  let sy = Math.max(0, -fitted.y / safe);
  if (sx + sw > width) sx = Math.max(0, width - sw);
  if (sy + sh > height) sy = Math.max(0, height - sh);
  sw = Math.min(sw, width - sx);
  sh = Math.min(sh, height - sy);
  return { sx, sy, sw: Math.max(1, sw), sh: Math.max(1, sh) };
}

export function imageSize(image: { naturalWidth?: number; naturalHeight?: number; width: number; height: number }): ImageSize {
  return {
    width: image.naturalWidth || image.width || 1,
    height: image.naturalHeight || image.height || 1,
  };
}

export function frameBox(frame: CropFrame, image: ImageSize, view: number): { x: number; y: number; width: number; height: number; zoom: number } {
  const fitted = clampFrame(frame, image, view);
  const box = displaySize(image, view, fitted.zoom);
  return { x: fitted.x, y: fitted.y, width: box.width, height: box.height, zoom: fitted.zoom };
}

export function px(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return `${rounded}px`;
}

type DrawCtx = {
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality?: string;
  fillStyle?: string;
  fillRect?: (x: number, y: number, w: number, h: number) => void;
  drawImage: (image: unknown, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number) => void;
};

export type AvatarPlane = {
  width: number;
  height: number;
  getContext(type: "2d"): DrawCtx | null;
};

/** Draw the crop 1:1 into a square. Destination matches the source aspect, so nothing is stretched. */
export function paintAvatar(image: unknown, rect: SourceRect, plane: AvatarPlane): void {
  const ctx = plane.getContext("2d");
  if (!ctx) return;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  if (ctx.fillRect) {
    ctx.fillStyle = "#140c10";
    ctx.fillRect(0, 0, plane.width, plane.height);
  }
  ctx.drawImage(image, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, plane.width, plane.height);
}

export function pickAvatarExport(lengthAt: (step: ExportStep) => number, budget = AVATAR_URL_BUDGET): ExportStep {
  const steps = avatarExportSteps();
  let last = steps[steps.length - 1];
  for (const step of steps) {
    last = step;
    if (lengthAt(step) <= budget) return step;
  }
  return last;
}

type RasterSource = CanvasImageSource & { naturalWidth?: number; naturalHeight?: number; width: number; height: number };

export function exportAvatarDataUrl(image: RasterSource, frame: CropFrame, view: number, budget = AVATAR_URL_BUDGET): string {
  const rect = sourceRect(frame, imageSize(image), view);
  let url = "";
  pickAvatarExport((step) => {
    const canvas = document.createElement("canvas");
    canvas.width = step.size;
    canvas.height = step.size;
    paintAvatar(image, rect, canvas);
    url = canvas.toDataURL("image/jpeg", step.quality);
    return url.length;
  }, budget);
  return url;
}

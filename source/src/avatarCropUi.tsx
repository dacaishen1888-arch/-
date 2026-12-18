import { createPortal } from "react-dom";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  AVATAR_MAX_ZOOM,
  AVATAR_MIN_ZOOM,
  AVATAR_VIEW_FALLBACK,
  centeredFrame,
  exportAvatarDataUrl,
  frameBox,
  imageSize,
  panBy,
  pinchFrame,
  px,
  rescaleFrame,
  zoomAbout,
  type CropFrame,
  type ImageSize,
} from "./avatarCrop";

type Props = {
  file: File;
  onCancel: () => void;
  onReselect: () => void;
  onUse: (dataUrl: string) => void;
};

type Point = { x: number; y: number };
type Drag = { id: number; x: number; y: number; frame: CropFrame };
type Pinch = { dist: number; frame: CropFrame; ox: number; oy: number };

function measure(node: HTMLElement | null): number {
  const width = node?.clientWidth ?? 0;
  return width >= 80 ? Math.round(width) : AVATAR_VIEW_FALLBACK;
}

export function AvatarCropDialog({ file, onCancel, onReselect, onUse }: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<CropFrame>({ x: 0, y: 0, zoom: 1 });
  const viewRef = useRef(AVATAR_VIEW_FALLBACK);
  const sizeRef = useRef<ImageSize>({ width: 1, height: 1 });
  const points = useRef(new Map<number, Point>());
  const dragRef = useRef<Drag | null>(null);
  const pinchRef = useRef<Pinch | null>(null);
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const [natural, setNatural] = useState<ImageSize | null>(null);
  const [loaded, setLoaded] = useState<HTMLImageElement | null>(null);
  const [view, setView] = useState(AVATAR_VIEW_FALLBACK);
  const [frame, setFrame] = useState<CropFrame>({ x: 0, y: 0, zoom: 1 });

  frameRef.current = frame;
  viewRef.current = view;
  if (natural) sizeRef.current = natural;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    setFailed(false);
    setNatural(null);
    setLoaded(null);
    const image = new Image();
    let alive = true;
    image.onload = () => {
      if (!alive) return;
      const size = imageSize(image);
      if (size.width < 1 || size.height < 1) { setFailed(true); return; }
      const nextView = measure(stageRef.current);
      sizeRef.current = size;
      viewRef.current = nextView;
      setNatural(size);
      setLoaded(image);
      setView(nextView);
      setFrame(centeredFrame(size, nextView));
    };
    image.onerror = () => { if (alive) setFailed(true); };
    image.src = url;
    return () => { alive = false; URL.revokeObjectURL(url); };
  }, [file]);

  useEffect(() => {
    const node = stageRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const next = measure(node);
      const prev = viewRef.current;
      if (next === prev) return;
      viewRef.current = next;
      setView(next);
      if (natural) setFrame((current) => rescaleFrame(current, sizeRef.current, prev, next));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [natural]);

  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const block = (event: TouchEvent) => { if (event.cancelable) event.preventDefault(); };
    node.addEventListener("touchmove", block, { passive: false });
    return () => node.removeEventListener("touchmove", block);
  }, []);

  const box = natural ? frameBox(frame, natural, view) : null;

  const localPoint = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!natural) return;
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* pointer capture is optional */ }
    points.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (points.current.size >= 2) {
      const pts = [...points.current.values()];
      const origin = localPoint((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2);
      pinchRef.current = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
        frame: frameRef.current,
        ox: origin.x,
        oy: origin.y,
      };
      dragRef.current = null;
      return;
    }
    dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, frame: frameRef.current };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!natural || !points.current.has(event.pointerId)) return;
    points.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const size = sizeRef.current;
    const viewNow = viewRef.current;
    if (points.current.size >= 2 && pinchRef.current) {
      event.preventDefault();
      const pts = [...points.current.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      const mid = localPoint((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2);
      const pinch = pinchRef.current;
      setFrame(pinchFrame(pinch.frame, pinch.dist, dist, size, viewNow, pinch.ox, pinch.oy, mid.x - pinch.ox, mid.y - pinch.oy));
      return;
    }
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    event.preventDefault();
    setFrame(panBy(drag.frame, event.clientX - drag.x, event.clientY - drag.y, size, viewNow));
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    points.current.delete(event.pointerId);
    if (points.current.size < 2) pinchRef.current = null;
    if (points.current.size === 1) {
      const [id, pt] = [...points.current.entries()][0];
      dragRef.current = { id, x: pt.x, y: pt.y, frame: frameRef.current };
      return;
    }
    dragRef.current = null;
  };

  const apply = () => {
    if (!loaded || !natural) return;
    onUse(exportAvatarDataUrl(loaded, frameRef.current, viewRef.current));
  };

  const dialog = (
    <div className="ct-crop" role="dialog" aria-modal="true" aria-label="裁剪头像" data-testid="avatar-crop">
      <style>{CROP_CSS}</style>
      <div className="ct-crop-sheet" style={{ width: "min(343px, 100%)", maxHeight: "100%", display: "flex", flexDirection: "column", gap: 14, writingMode: "horizontal-tb" }}>
        <h2 style={{ margin: 0, fontSize: 20, lineHeight: 1.3, whiteSpace: "nowrap", writingMode: "horizontal-tb" }}>裁剪头像</h2>
        <p className="ct-crop-hint" style={{ margin: 0, fontSize: 14, lineHeight: 1.4, whiteSpace: "normal", writingMode: "horizontal-tb" }}>{failed ? "这张图片无法打开，请换一张" : `拖动调整位置，滑块缩放 · 当前 ${(box?.zoom ?? 1).toFixed(1)}×`}</p>
        <div
          ref={stageRef}
          className="ct-crop-stage"
          style={{ touchAction: "none" }}
          data-testid="avatar-crop-stage"
          data-zoom={box?.zoom ?? 1}
          data-x={box?.x ?? 0}
          data-y={box?.y ?? 0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {src && natural && box && (
            <img
              data-testid="avatar-crop-photo"
              alt=""
              draggable={false}
              src={src}
              style={{ width: px(box.width), height: px(box.height), transform: `translate(${px(box.x)}, ${px(box.y)})` }}
            />
          )}
          <div className="ct-crop-shade" />
          <div className="ct-crop-ring" />
        </div>
        <label className="ct-crop-zoom" style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44, width: "100%", writingMode: "horizontal-tb" }}>
          <span aria-hidden="true" style={{ flex: "none", whiteSpace: "nowrap", writingMode: "horizontal-tb" }}>1×</span>
          <input
            type="range"
            min={AVATAR_MIN_ZOOM}
            max={AVATAR_MAX_ZOOM}
            step={0.01}
            value={box?.zoom ?? 1}
            aria-label="缩放"
            aria-valuetext={`${(box?.zoom ?? 1).toFixed(1)}×`}
            disabled={!natural}
            onChange={(event) => {
              if (!natural) return;
              const next = Number(event.target.value);
              setFrame((current) => zoomAbout(current, next, sizeRef.current, viewRef.current));
            }}
          />
          <span aria-hidden="true" style={{ flex: "none", whiteSpace: "nowrap", writingMode: "horizontal-tb" }}>3×</span>
        </label>
        <div className="ct-crop-actions" data-testid="avatar-crop-actions" style={{ display: "flex", flexWrap: "nowrap", gap: 8, width: "100%" }}>
          <button type="button" className="ghost" style={actionStyle} onClick={onCancel}>取消</button>
          <button type="button" className="ghost" style={actionStyle} onClick={onReselect}>重选</button>
          <button type="button" className="go" style={actionStyle} disabled={!loaded || failed} onClick={apply}>使用头像</button>
        </div>
      </div>
    </div>
  );
  return createPortal(dialog, document.body);
}

const actionStyle = {
  flex: "1 1 0",
  minWidth: 0,
  minHeight: 48,
  padding: "0 6px",
  whiteSpace: "nowrap",
  writingMode: "horizontal-tb",
  fontSize: 16,
  lineHeight: 1,
} as const;

const CROP_CSS = `
.ct-crop{position:fixed;inset:0;z-index:90;background:#10080d;display:flex;align-items:center;justify-content:center;padding:calc(12px + env(safe-area-inset-top)) 16px calc(12px + env(safe-area-inset-bottom));box-sizing:border-box}
.ct-crop-sheet{width:min(343px,100%);max-height:100%;display:flex;flex-direction:column;align-items:stretch;gap:14px;color:#f6e7c1;writing-mode:horizontal-tb;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",sans-serif}
.ct-crop-sheet h2{margin:0;font-size:20px;line-height:1.3;font-weight:750;color:#fff;white-space:nowrap;writing-mode:horizontal-tb}
.ct-crop-hint{margin:0;font-size:14px;line-height:1.4;color:#cbb6c0;white-space:normal;writing-mode:horizontal-tb}
.ct-crop-stage{position:relative;width:min(280px,100%);aspect-ratio:1;margin:0 auto;overflow:hidden;border-radius:18px;background:#000;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none}
.ct-crop-stage img{position:absolute;left:0;top:0;max-width:none;user-select:none;-webkit-user-drag:none;pointer-events:none}
.ct-crop-shade{position:absolute;inset:0;pointer-events:none;background:radial-gradient(circle closest-side, transparent 98.5%, rgba(8,4,6,.72) 100%)}
.ct-crop-ring{position:absolute;inset:0;border-radius:50%;pointer-events:none;box-shadow:inset 0 0 0 2px rgba(227,179,76,.95)}
.ct-crop-zoom{display:flex;align-items:center;gap:8px;min-height:44px;width:100%}
.ct-crop-zoom span{flex:none;width:32px;text-align:center;font-size:14px;line-height:1;white-space:nowrap;writing-mode:horizontal-tb;color:#f6e7c1;font-variant-numeric:tabular-nums}
.ct-crop-zoom input[type=range]{flex:1 1 auto;min-width:0;height:44px;margin:0;accent-color:#e3b34c;touch-action:manipulation}
.ct-crop-actions{display:flex;flex-wrap:nowrap;gap:8px;width:100%}
.ct-crop-actions button{flex:1 1 0;min-width:0;min-height:48px;padding:0 6px;border-radius:14px;font-size:16px;font-weight:700;line-height:1;white-space:nowrap;writing-mode:horizontal-tb;cursor:pointer;touch-action:manipulation}
.ct-crop-actions .ghost{border:1px solid rgba(227,179,76,.35);background:#24161c;color:#f6e7c1}
.ct-crop-actions .go{border:none;background:linear-gradient(100deg,#ff6b93,#d4376c);color:#fff}
.ct-crop-actions button:disabled{opacity:.45}
`;

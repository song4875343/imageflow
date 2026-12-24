// @ts-check

/**
 * Interactive tool overlay state rendered on top of the canvas (marquee box, lasso path,
 * brush cursor ring, select-brush tint, transform handles).
 */

/** @type {{x: number, y: number, w: number, h: number}|null} */
let marqueeRect = null;

/** @type {{points: Array<{x: number, y: number}>, cursor: {x: number, y: number}|null, closed: boolean}|null} */
let lassoPath = null;

/** @type {{x: number, y: number, radius: number, color?: string}|null} */
let brushCircle = null;

/** @type {{canvas: HTMLCanvasElement, color: string}|null} */
let strokeTintOverlay = null;

/** @type {((ctx: CanvasRenderingContext2D, zoom: number) => void)|null} */
let previewOverlayDrawer = null;

/** @type {((ctx: CanvasRenderingContext2D, zoom: number) => void)|null} */
let customOverlayDrawer = null;

/** @type {(() => void)|null} */
let onChangeRender = null;

/** @param {() => void} requestRender */
export function initToolOverlay(requestRender) {
  onChangeRender = requestRender;
}

/** @param {{x: number, y: number, w: number, h: number}|null} rect */
export function setMarqueePreview(rect) {
  marqueeRect = rect;
  onChangeRender?.();
}

/** @param {{points: Array<{x: number, y: number}>, cursor: {x: number, y: number}|null, closed: boolean}|null} path */
export function setLassoPreview(path) {
  lassoPath = path;
  onChangeRender?.();
}

/** @param {{x: number, y: number, radius: number, color?: string}|null} circle */
export function setBrushCursor(circle) {
  brushCircle = circle;
  onChangeRender?.();
}

/** @param {{canvas: HTMLCanvasElement, color: string}|null} tint */
export function setStrokeTintOverlay(tint) {
  strokeTintOverlay = tint;
  onChangeRender?.();
}

/** @param {((ctx: CanvasRenderingContext2D, zoom: number) => void)|null} drawer */
export function setPreviewOverlayDrawer(drawer) {
  previewOverlayDrawer = drawer;
  onChangeRender?.();
}

/** @param {((ctx: CanvasRenderingContext2D, zoom: number) => void)|null} drawer */
export function setCustomOverlayDrawer(drawer) {
  customOverlayDrawer = drawer;
  onChangeRender?.();
}

export function clearToolOverlays() {
  marqueeRect = null;
  lassoPath = null;
  brushCircle = null;
  strokeTintOverlay = null;
  previewOverlayDrawer = null;
  customOverlayDrawer = null;
  onChangeRender?.();
}

/**
 * Draw active interactive tool overlays in document space.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} zoom
 */
export function drawToolOverlays(ctx, zoom) {
  const invZoom = 1 / Math.max(0.05, zoom);

  if (strokeTintOverlay) {
    ctx.save();
    ctx.globalAlpha = 0.38;
    ctx.drawImage(strokeTintOverlay.canvas, 0, 0);
    ctx.restore();
  }

  if (marqueeRect) {
    ctx.save();
    ctx.fillStyle = 'rgba(59, 130, 246, 0.12)';
    ctx.fillRect(marqueeRect.x, marqueeRect.y, marqueeRect.w, marqueeRect.h);
    ctx.lineWidth = 1.25 * invZoom;
    ctx.strokeStyle = '#ffffff';
    ctx.strokeRect(marqueeRect.x, marqueeRect.y, marqueeRect.w, marqueeRect.h);
    ctx.strokeStyle = '#2563eb';
    ctx.setLineDash([5 * invZoom, 4 * invZoom]);
    ctx.strokeRect(marqueeRect.x, marqueeRect.y, marqueeRect.w, marqueeRect.h);
    ctx.restore();
  }

  if (lassoPath && lassoPath.points.length > 0) {
    ctx.save();
    ctx.lineWidth = 1.5 * invZoom;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lassoPath.points[0].x, lassoPath.points[0].y);
    for (let i = 1; i < lassoPath.points.length; i++) {
      ctx.lineTo(lassoPath.points[i].x, lassoPath.points[i].y);
    }
    if (lassoPath.cursor) {
      ctx.lineTo(lassoPath.cursor.x, lassoPath.cursor.y);
    }
    if (lassoPath.closed) {
      ctx.closePath();
    }
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.strokeStyle = '#2563eb';
    ctx.setLineDash([5 * invZoom, 4 * invZoom]);
    ctx.stroke();

    // Start anchor indicator for polygon lasso
    if (!lassoPath.closed && lassoPath.points.length >= 2) {
      const p0 = lassoPath.points[0];
      ctx.setLineDash([]);
      ctx.fillStyle = '#3b82f6';
      ctx.strokeStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(p0.x, p0.y, 4.5 * invZoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  if (previewOverlayDrawer) {
    previewOverlayDrawer(ctx, zoom);
  }

  if (customOverlayDrawer) {
    customOverlayDrawer(ctx, zoom);
  }

  if (brushCircle && brushCircle.radius > 0) {
    ctx.save();
    ctx.lineWidth = 1.25 * invZoom;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
    ctx.beginPath();
    ctx.arc(brushCircle.x, brushCircle.y, brushCircle.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = brushCircle.color || '#ffffff';
    ctx.setLineDash([3 * invZoom, 3 * invZoom]);
    ctx.beginPath();
    ctx.arc(brushCircle.x, brushCircle.y, brushCircle.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

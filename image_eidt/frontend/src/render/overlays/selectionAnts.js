// @ts-check

import { traceAlphaContours } from '../../core/raster.js';
import { selection, selectionStore } from '../../core/selection.js';

/** @type {Array<Array<[number, number]>>} */
let cachedContours = [];
let cachedRevision = -1;
let dashOffset = 0;
let rafId = 0;
/** @type {(() => void)|null} */
let onTickRender = null;

function rebuildContours() {
  const state = selectionStore.getState();
  cachedRevision = state.revision;
  const maskCanvas = selection.getMaskCanvas();
  if (!state.hasSelection || !maskCanvas) {
    cachedContours = [];
    stopAnimation();
    return;
  }

  const w = maskCanvas.width;
  const h = maskCanvas.height;
  const scale = Math.min(1, 1024 / Math.max(w, h));
  const sw = Math.max(2, Math.round(w * scale));
  const sh = Math.max(2, Math.round(h * scale));

  // Pad 1px transparent border so selections touching canvas edges form closed marching ants!
  const pad = document.createElement('canvas');
  pad.width = sw + 2;
  pad.height = sh + 2;
  const ctx = pad.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    cachedContours = [];
    return;
  }
  ctx.clearRect(0, 0, pad.width, pad.height);
  ctx.drawImage(maskCanvas, 1, 1, sw, sh);
  const imgData = ctx.getImageData(0, 0, pad.width, pad.height);
  const rawContours = traceAlphaContours(imgData.data, pad.width, pad.height, 0.5);
  const inv = 1 / scale;
  cachedContours = rawContours.map((line) =>
    line.map(([x, y]) => [(x - 1) * inv, (y - 1) * inv])
  );
  startAnimation();
}

function stopAnimation() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

function startAnimation() {
  if (rafId || !onTickRender) return;
  let lastTime = performance.now();
  const loop = (/** @type {number} */ now) => {
    if (!selection.hasSelection()) {
      rafId = 0;
      return;
    }
    if (now - lastTime >= 80) {
      lastTime = now;
      dashOffset = (dashOffset + 1) % 12;
      onTickRender?.();
    }
    rafId = requestAnimationFrame(loop);
  };
  rafId = requestAnimationFrame(loop);
}

/**
 * Initialize marching-ants overlay ticker.
 * @param {() => void} requestRender
 */
export function initSelectionAnts(requestRender) {
  onTickRender = requestRender;
  selectionStore.subscribe(
    (s) => s.revision,
    () => {
      rebuildContours();
      requestRender();
    }
  );
}

/**
 * Draw marching-ants contours in document space (caller already applied viewport transform).
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} zoom
 */
export function drawSelectionAnts(ctx, zoom) {
  const state = selectionStore.getState();
  if (state.revision !== cachedRevision) {
    rebuildContours();
  }
  if (!cachedContours.length) return;

  const invZoom = 1 / Math.max(0.05, zoom);
  const dash = 5 * invZoom;

  ctx.save();
  ctx.lineWidth = 1.2 * invZoom;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'butt';

  const tracePath = () => {
    ctx.beginPath();
    for (const line of cachedContours) {
      if (line.length < 2) continue;
      ctx.moveTo(line[0][0], line[0][1]);
      for (let i = 1; i < line.length; i++) {
        ctx.lineTo(line[i][0], line[i][1]);
      }
    }
  };

  // White under-stroke
  ctx.strokeStyle = '#ffffff';
  ctx.setLineDash([]);
  tracePath();
  ctx.stroke();

  // Animated black marching dashes
  ctx.strokeStyle = '#111111';
  ctx.setLineDash([dash, dash]);
  ctx.lineDashOffset = -dashOffset * invZoom;
  tracePath();
  ctx.stroke();

  ctx.restore();
}

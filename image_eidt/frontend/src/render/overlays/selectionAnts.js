// @ts-check

import { jobStore } from '../../ai/jobService.js';
import { traceAlphaContours } from '../../core/raster.js';
import { selection, selectionStore } from '../../core/selection.js';

/** @type {Array<Array<[number, number]>>} */
let cachedContours = [];
/** @type {HTMLCanvasElement|null} */
let cachedGlowCanvas = null;
let cachedGlowDocW = 0;
let cachedGlowDocH = 0;
let cachedRevision = -1;
let dashOffset = 0;
let breathStartMs = 0;
let rafId = 0;
/** @type {(() => void)|null} */
let onTickRender = null;

function isLocalAiGenerating() {
  const j = jobStore.getState();
  return Boolean(j.running && j.mode === 'local');
}

function rebuildContours() {
  const state = selectionStore.getState();
  cachedRevision = state.revision;
  const maskCanvas = selection.getMaskCanvas();
  if (!state.hasSelection || !maskCanvas) {
    cachedContours = [];
    cachedGlowCanvas = null;
    stopAnimation();
    return;
  }

  const w = maskCanvas.width;
  const h = maskCanvas.height;
  cachedGlowDocW = w;
  cachedGlowDocH = h;
  const scale = Math.min(1, 1024 / Math.max(w, h));
  const sw = Math.max(2, Math.round(w * scale));
  const sh = Math.max(2, Math.round(h * scale));

  // Lightweight cached accent-tinted selection canvas for smooth in-place AI breathing glow
  const glow = document.createElement('canvas');
  glow.width = sw;
  glow.height = sh;
  const gctx = glow.getContext('2d');
  if (gctx) {
    gctx.drawImage(maskCanvas, 0, 0, sw, sh);
    gctx.globalCompositeOperation = 'source-in';
    gctx.fillStyle = '#3b82f6';
    gctx.fillRect(0, 0, sw, sh);
    gctx.globalCompositeOperation = 'source-over';
    cachedGlowCanvas = glow;
  } else {
    cachedGlowCanvas = null;
  }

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
    const breathing = isLocalAiGenerating();
    const interval = breathing ? 33 : 80;
    if (now - lastTime >= interval) {
      lastTime = now;
      dashOffset = (dashOffset + (breathing ? 0.65 : 1)) % 12;
      onTickRender?.();
    }
    rafId = requestAnimationFrame(loop);
  };
  rafId = requestAnimationFrame(loop);
}

/**
 * Initialize marching-ants overlay ticker (and in-place soft breathing glow during local AI generation).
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
  jobStore.subscribe(
    (s) => `${s.running}:${s.mode}`,
    () => {
      if (isLocalAiGenerating()) {
        breathStartMs = performance.now();
        if (selection.hasSelection()) startAnimation();
      }
      requestRender();
    }
  );
}

/**
 * Draw marching-ants contours (or soft in-place breathing glow during local AI generation)
 * in document space (caller already applied viewport transform).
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

  if (isLocalAiGenerating()) {
    const elapsed = (performance.now() - breathStartMs) % 1800;
    const wave = 0.5 - 0.5 * Math.cos((elapsed / 1800) * Math.PI * 2);

    // 1. Subtle soft translucent accent breathing fill inside the selection
    if (cachedGlowCanvas && cachedGlowDocW > 0 && cachedGlowDocH > 0) {
      ctx.save();
      ctx.globalAlpha = 0.06 + 0.11 * wave;
      ctx.drawImage(cachedGlowCanvas, 0, 0, cachedGlowDocW, cachedGlowDocH);
      ctx.restore();
    }

    // 2. Soft outer accent halo
    ctx.strokeStyle = `rgba(59, 130, 246, ${(0.22 + 0.24 * wave).toFixed(3)})`;
    ctx.lineWidth = 4.2 * invZoom;
    ctx.setLineDash([]);
    tracePath();
    ctx.stroke();

    // 3. Crisp accent edge + subtle flowing highlight dashes
    ctx.strokeStyle = `rgba(96, 165, 250, ${(0.72 + 0.24 * wave).toFixed(3)})`;
    ctx.lineWidth = 1.5 * invZoom;
    tracePath();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.2 * invZoom;
    ctx.setLineDash([dash * 1.1, dash * 1.4]);
    ctx.lineDashOffset = -dashOffset * invZoom;
    tracePath();
    ctx.stroke();

    ctx.restore();
    return;
  }

  // Standard Photoshop-style marching ants
  ctx.lineWidth = 1.2 * invZoom;
  ctx.strokeStyle = '#ffffff';
  ctx.setLineDash([]);
  tracePath();
  ctx.stroke();

  ctx.strokeStyle = '#111111';
  ctx.setLineDash([dash, dash]);
  ctx.lineDashOffset = -dashOffset * invZoom;
  tracePath();
  ctx.stroke();

  ctx.restore();
}

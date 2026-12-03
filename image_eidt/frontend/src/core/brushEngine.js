// @ts-check

import { selection } from './selection.js';

/**
 * Stamp a single soft/hard circular brush dab onto a 2D context.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} radius
 * @param {number} flow 0..1
 * @param {number} hardness 0..1
 */
export function stampSoftDab(ctx, x, y, radius, flow, hardness) {
  const r = Math.max(0.5, radius);
  const f = Math.max(0.01, Math.min(1, flow));
  const h = Math.max(0, Math.min(0.99, hardness));

  if (h >= 0.98) {
    ctx.fillStyle = `rgba(255, 255, 255, ${f})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  const grad = ctx.createRadialGradient(x, y, r * h, x, y, r);
  grad.addColorStop(0, `rgba(255, 255, 255, ${f})`);
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Interpolate soft brush dabs smoothly along a segment from (x0, y0) to (x1, y1).
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x0
 * @param {number} y0
 * @param {number} x1
 * @param {number} y1
 * @param {{size: number, flow: number, hardness: number}} opts
 */
export function stampBrushLine(ctx, x0, y0, x1, y1, opts) {
  const radius = Math.max(0.5, opts.size / 2);
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const spacing = Math.max(1, radius * 0.22);
  const steps = Math.max(1, Math.ceil(dist / spacing));
  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 1 : i / steps;
    const px = x0 + (x1 - x0) * t;
    const py = y0 + (y1 - y0) * t;
    stampSoftDab(ctx, px, py, radius, opts.flow, opts.hardness);
  }
}

/**
 * Project the global document selection mask into a layer's local pixel space.
 * Returns null if no selection is active.
 * @param {import('../types.js').Layer} layer
 * @param {number} assetW
 * @param {number} assetH
 * @returns {HTMLCanvasElement|null}
 */
export function buildLayerLocalSelectionMask(layer, assetW, assetH) {
  if (!selection.hasSelection()) return null;
  const maskCanvas = selection.getMaskCanvas();
  if (!maskCanvas) return null;

  const out = document.createElement('canvas');
  out.width = assetW;
  out.height = assetH;
  const ctx = out.getContext('2d');
  if (!ctx) return null;

  const t = layer.transform;
  ctx.save();
  if (t.flipX || t.flipY) {
    ctx.translate(t.flipX ? assetW : 0, t.flipY ? assetH : 0);
    ctx.scale(t.flipX ? -1 : 1, t.flipY ? -1 : 1);
  }
  ctx.scale(1 / (t.scaleX || 1), 1 / (t.scaleY || 1));
  if (t.angle) ctx.rotate((-t.angle * Math.PI) / 180);
  ctx.translate(-t.x, -t.y);
  ctx.drawImage(maskCanvas, 0, 0);
  ctx.restore();
  return out;
}

// @ts-check

import { mapHomographyPoint, squareToQuadMatrix } from '../../core/homography.js';

/**
 * Draw perspective crop quadrilateral, perspective-converging grid (1..12 divisions),
 * and 4 draggable corner handles in document space.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} zoom
 * @param {Array<{x: number, y: number}>} points
 * @param {number} divisions
 * @param {number} activeDragIndex
 */
export function drawPerspectiveGuide(ctx, zoom, points, divisions, activeDragIndex) {
  if (!points || points.length !== 4) return;
  const invZoom = 1 / Math.max(0.05, zoom);

  ctx.save();
  // Translucent fill & dashed perimeter
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < 4; i += 1) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
  ctx.fillStyle = 'rgba(59, 130, 246, 0.14)';
  ctx.fill();
  ctx.setLineDash([8 * invZoom, 5 * invZoom]);
  ctx.lineWidth = 1.8 * invZoom;
  ctx.strokeStyle = '#38bdf8';
  ctx.stroke();
  ctx.setLineDash([]);

  // Converging projective grid
  const h = squareToQuadMatrix(points);
  const divs = Math.max(1, Math.min(12, Math.round(divisions || 1)));
  if (h && divs > 1) {
    /** @type {Array<[{x: number, y: number}, {x: number, y: number}]>} */
    const segments = [];
    for (let i = 1; i < divs; i += 1) {
      const t = i / divs;
      const vt = mapHomographyPoint(h, t, 0);
      const vb = mapHomographyPoint(h, t, 1);
      if (vt && vb) segments.push([vt, vb]);
      const hl = mapHomographyPoint(h, 0, t);
      const hr = mapHomographyPoint(h, 1, t);
      if (hl && hr) segments.push([hl, hr]);
    }
    const drawLines = (/** @type {string} */ color, /** @type {number} */ width) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (const [a, b] of segments) {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
    };
    drawLines('rgba(0, 0, 0, 0.4)', 2.2 * invZoom);
    drawLines('rgba(255, 255, 255, 0.85)', 1.0 * invZoom);
  }

  // 4 corner handles
  const hs = 6 * invZoom;
  points.forEach((p, idx) => {
    ctx.fillStyle = idx === activeDragIndex ? '#f59e0b' : '#ffffff';
    ctx.strokeStyle = '#1d4ed8';
    ctx.lineWidth = 1.6 * invZoom;
    ctx.fillRect(p.x - hs, p.y - hs, hs * 2, hs * 2);
    ctx.strokeRect(p.x - hs, p.y - hs, hs * 2, hs * 2);
  });

  ctx.restore();
}

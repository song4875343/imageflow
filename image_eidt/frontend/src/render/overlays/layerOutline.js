// @ts-check

import { assets } from '../../core/assets.js';
import { documentStore } from '../../core/document.js';
import {
  composeImageWithMask,
  dilateMaskCanvas,
  traceAlphaContours,
} from '../../core/raster.js';
import { appStore } from '../../state/store.js';

/**
 * Tools during which the blue non-transparent layer contour should be suppressed (§8).
 */
const SUPPRESS_OUTLINE_TOOLS = new Set([
  'marquee',
  'lasso',
  'selectBrush',
  'colorSelect',
  'eraser',
  'layerMaskBrush',
  'transform',
  'perspectiveCrop',
  'annotateBrush',
]);

/**
 * Cache dilated contours per (layerId + assetId + maskAssetId).
 * @type {Map<string, {key: string, polylines: Array<Array<[number, number]>>}>}
 */
const contourCache = new Map();

/**
 * Compute 20px-offset Marching Squares contours in layer local pixel space.
 * @param {import('../../types.js').Layer} layer
 * @returns {Array<Array<[number, number]>>}
 */
function getLayerLocalContours(layer) {
  if (!layer.assetId) return [];
  const asset = assets.get(layer.assetId);
  if (!asset) return [];
  const cacheKey = `${layer.assetId}:${layer.maskAssetId || ''}`;
  const cached = contourCache.get(layer.id);
  if (cached && cached.key === cacheKey) {
    return cached.polylines;
  }

  const maskAsset = layer.maskAssetId ? assets.get(layer.maskAssetId) : null;
  const source = maskAsset
    ? composeImageWithMask(asset.image, maskAsset.image)
    : asset.image;

  const offset = 20;
  const w = asset.width;
  const h = asset.height;
  const padW = w + offset * 2;
  const padH = h + offset * 2;
  const scale = Math.min(1, 900 / Math.max(padW, padH));
  const sw = Math.max(4, Math.round(padW * scale));
  const sh = Math.max(4, Math.round(padH * scale));
  const scaledOffset = Math.max(1, offset * scale);

  const base = document.createElement('canvas');
  base.width = sw;
  base.height = sh;
  const ctx = base.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.clearRect(0, 0, sw, sh);
  ctx.drawImage(source, scaledOffset, scaledOffset, w * scale, h * scale);

  const dilated = dilateMaskCanvas(base, sw, sh, scaledOffset);
  if (!dilated) return [];
  const dctx = dilated.getContext('2d', { willReadFrequently: true });
  if (!dctx) return [];
  const imgData = dctx.getImageData(0, 0, sw, sh);
  const raw = traceAlphaContours(imgData.data, sw, sh, 0.5);
  const inv = 1 / scale;
  /** @type {Array<Array<[number, number]>>} */
  const polylines = raw.map((line) =>
    line.map(([x, y]) => [x * inv - offset, y * inv - offset])
  );

  contourCache.set(layer.id, { key: cacheKey, polylines });
  return polylines;
}

/**
 * Draw bright blue 1px dashed 20px-expanded contours for selected non-main image layers.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} zoom
 */
export function drawLayerOutlines(ctx, zoom) {
  const app = appStore.getState();
  if (!app.showLayerOutline) return;
  if (SUPPRESS_OUTLINE_TOOLS.has(app.activeToolId)) return;

  const state = documentStore.getState();
  if (!state.selectedLayerIds.length) return;

  const invZoom = 1 / Math.max(0.05, zoom);

  for (const id of state.selectedLayerIds) {
    if (id === state.mainLayerId) continue;
    const layer = state.layers.find((l) => l.id === id);
    if (!layer || !layer.visible || !layer.assetId) continue;
    const asset = assets.get(layer.assetId);
    if (!asset) continue;

    const polylines = getLayerLocalContours(layer);
    if (!polylines.length) continue;

    const t = layer.transform;
    ctx.save();
    ctx.translate(t.x, t.y);
    if (t.angle) ctx.rotate((t.angle * Math.PI) / 180);
    const sx = t.scaleX * (t.flipX ? -1 : 1);
    const sy = t.scaleY * (t.flipY ? -1 : 1);
    ctx.scale(sx, sy);
    if (t.flipX || t.flipY) {
      ctx.translate(t.flipX ? -asset.width : 0, t.flipY ? -asset.height : 0);
    }

    const avgScale = Math.max(0.05, (Math.abs(t.scaleX) + Math.abs(t.scaleY)) / 2);
    const unit = invZoom / avgScale;
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.2 * unit;
    ctx.setLineDash([6 * unit, 4 * unit]);
    ctx.lineJoin = 'round';

    ctx.beginPath();
    for (const line of polylines) {
      if (line.length < 2) continue;
      ctx.moveTo(line[0][0], line[0][1]);
      for (let i = 1; i < line.length; i++) {
        ctx.lineTo(line[i][0], line[i][1]);
      }
    }
    ctx.stroke();
    ctx.restore();
  }
}

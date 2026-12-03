// @ts-check

import { assets } from './assets.js';
import { doc } from './document.js';

/**
 * Draw a single layer onto a 2D context in document coordinates.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../types.js').Layer} layer
 */
function drawLayerOnContext(ctx, layer) {
  if (!layer.assetId) return;
  const asset = assets.get(layer.assetId);
  if (!asset) return;

  const t = layer.transform;
  ctx.save();
  ctx.globalAlpha = layer.opacity;
  ctx.translate(t.x, t.y);
  if (t.angle) {
    ctx.rotate((t.angle * Math.PI) / 180);
  }
  const sx = t.scaleX * (t.flipX ? -1 : 1);
  const sy = t.scaleY * (t.flipY ? -1 : 1);
  const offsetX = t.flipX ? -asset.width : 0;
  const offsetY = t.flipY ? -asset.height : 0;
  ctx.scale(sx, sy);
  ctx.drawImage(asset.image, offsetX, offsetY);
  ctx.restore();
}

/**
 * Export all visible layers composited onto the document canvas size (preserving RGBA).
 * @returns {string|null}
 */
export function exportVisibleCompositeDataUrl() {
  const state = doc.getState();
  if (state.width <= 0 || state.height <= 0 || state.layers.length === 0) {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = state.width;
  canvas.height = state.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  for (const layer of state.layers) {
    if (!layer.visible) continue;
    drawLayerOnContext(ctx, layer);
  }
  return canvas.toDataURL('image/png');
}

/**
 * Export a single layer at its own current transform / pixel dimensions (preserving RGBA).
 * If the layer is the main layer, exports at document canvas bounds; otherwise renders its transformed pixels.
 * @param {string|null} [layerId]
 * @returns {string|null}
 */
export function exportLayerDataUrl(layerId) {
  const layer = layerId ? doc.getLayer(layerId) : doc.getActiveLayer();
  if (!layer || !layer.assetId) return null;
  const asset = assets.get(layer.assetId);
  if (!asset) return null;

  const t = layer.transform;
  const isIdentity =
    t.scaleX === 1 &&
    t.scaleY === 1 &&
    t.angle === 0 &&
    !t.flipX &&
    !t.flipY &&
    layer.opacity === 1;
  if (isIdentity && asset.dataUrl) {
    return asset.dataUrl;
  }

  const outW = Math.max(1, Math.round(asset.width * Math.abs(t.scaleX)));
  const outH = Math.max(1, Math.round(asset.height * Math.abs(t.scaleY)));
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.save();
  ctx.globalAlpha = layer.opacity;
  ctx.translate(outW / 2, outH / 2);
  if (t.angle) ctx.rotate((t.angle * Math.PI) / 180);
  ctx.scale(t.flipX ? -1 : 1, t.flipY ? -1 : 1);
  ctx.drawImage(asset.image, -outW / 2, -outH / 2, outW, outH);
  ctx.restore();
  return canvas.toDataURL('image/png');
}

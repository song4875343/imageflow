// @ts-check

import { assets } from './assets.js';
import { doc } from './document.js';
import { composeImageWithMask } from './raster.js';

/**
 * Draw a single layer (including any layer mask) onto a 2D context in document coordinates.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('../types.js').Layer} layer
 */
export function drawLayerOnContext(ctx, layer) {
  if (!layer.assetId) return;
  const asset = assets.get(layer.assetId);
  if (!asset) return;

  const maskAsset = layer.maskAssetId ? assets.get(layer.maskAssetId) : null;
  const drawable = maskAsset
    ? composeImageWithMask(asset.image, maskAsset.image)
    : asset.image;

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
  ctx.drawImage(drawable, offsetX, offsetY);
  ctx.restore();
}

/**
 * Render a layer into a document-sized RGBA canvas (respecting its transform, opacity, and mask).
 * @param {import('../types.js').Layer} layer
 * @returns {HTMLCanvasElement|null}
 */
export function renderLayerToDocCanvas(layer) {
  const state = doc.getState();
  if (state.width <= 0 || state.height <= 0) return null;
  const canvas = document.createElement('canvas');
  canvas.width = state.width;
  canvas.height = state.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  drawLayerOnContext(ctx, layer);
  return canvas;
}

/**
 * Render all visible layers composited onto a document-sized RGBA canvas.
 * @returns {HTMLCanvasElement|null}
 */
export function renderVisibleCompositeCanvas() {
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
  return canvas;
}

/**
 * Export all visible layers composited onto the document canvas size (preserving RGBA).
 * @returns {string|null}
 */
export function exportVisibleCompositeDataUrl() {
  const canvas = renderVisibleCompositeCanvas();
  return canvas ? canvas.toDataURL('image/png') : null;
}

/**
 * Export a single layer at its own current transform / pixel dimensions (preserving RGBA).
 * @param {string|null} [layerId]
 * @returns {string|null}
 */
export function exportLayerDataUrl(layerId) {
  const layer = layerId ? doc.getLayer(layerId) : doc.getActiveLayer();
  if (!layer || !layer.assetId) return null;
  const asset = assets.get(layer.assetId);
  if (!asset) return null;

  const maskAsset = layer.maskAssetId ? assets.get(layer.maskAssetId) : null;
  const t = layer.transform;
  const isIdentity =
    !maskAsset &&
    t.scaleX === 1 &&
    t.scaleY === 1 &&
    t.angle === 0 &&
    !t.flipX &&
    !t.flipY &&
    layer.opacity === 1;
  if (isIdentity && asset.dataUrl) {
    return asset.dataUrl;
  }

  const drawable = maskAsset
    ? composeImageWithMask(asset.image, maskAsset.image)
    : asset.image;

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
  ctx.drawImage(drawable, -outW / 2, -outH / 2, outW, outH);
  ctx.restore();
  return canvas.toDataURL('image/png');
}

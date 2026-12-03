// @ts-check

import { assets } from '../core/assets.js';
import { buildLayerLocalSelectionMask } from '../core/brushEngine.js';
import { composeImageWithMask } from '../core/raster.js';

/**
 * @typedef ColorBalanceValues
 * @property {number} cr Cyan (-100) to Red (+100)
 * @property {number} mg Magenta (-100) to Green (+100)
 * @property {number} yb Yellow (-100) to Blue (+100)
 */

/**
 * Apply RGB channel offsets to ImageData (optionally restricted to selection mask alpha).
 * @param {ImageData} baseImageData
 * @param {Uint8ClampedArray} outData
 * @param {ColorBalanceValues} values
 * @param {Uint8ClampedArray|null} selectionData
 */
export function computeColorBalancePixels(baseImageData, outData, values, selectionData) {
  const src = baseImageData.data;
  outData.set(src);
  const { cr, mg, yb } = values;
  if (!cr && !mg && !yb) return;

  const total = baseImageData.width * baseImageData.height;
  for (let i = 0, off = 0; i < total; i += 1, off += 4) {
    if (outData[off + 3] === 0) continue;
    if (selectionData && selectionData[off + 3] === 0) continue;
    const r = outData[off] + cr;
    const g = outData[off + 1] + mg;
    const b = outData[off + 2] + yb;
    outData[off] = r < 0 ? 0 : r > 255 ? 255 : r;
    outData[off + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    outData[off + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
}

/**
 * Create a live Color Balance session bound to a specific layer (with optional global selection clip).
 * @param {import('../types.js').Layer} layer
 */
export function createColorBalanceSession(layer) {
  if (!layer.assetId) return null;
  const asset = assets.get(layer.assetId);
  if (!asset) return null;

  const w = asset.width;
  const h = asset.height;
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = w;
  srcCanvas.height = h;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) return null;
  srcCtx.drawImage(asset.image, 0, 0, w, h);
  const baseImageData = srcCtx.getImageData(0, 0, w, h);

  /** @type {Uint8ClampedArray|null} */
  let selectionData = null;
  const selMaskCanvas = buildLayerLocalSelectionMask(layer, w, h);
  if (selMaskCanvas) {
    const sctx = selMaskCanvas.getContext('2d', { willReadFrequently: true });
    if (sctx) selectionData = sctx.getImageData(0, 0, w, h).data;
  }

  const workCanvas = document.createElement('canvas');
  workCanvas.width = w;
  workCanvas.height = h;
  const workCtx = workCanvas.getContext('2d');
  if (!workCtx) return null;
  const workImageData = workCtx.createImageData(w, h);

  const previewCanvas = document.createElement('canvas');
  previewCanvas.width = w;
  previewCanvas.height = h;
  const previewCtx = previewCanvas.getContext('2d');
  const maskImage = layer.maskAssetId ? assets.get(layer.maskAssetId)?.image ?? null : null;

  return {
    layerId: layer.id,
    beforeAssetId: layer.assetId,
    hasSelection: Boolean(selectionData),
    previewCanvas,

    /** @param {ColorBalanceValues} values */
    render(values) {
      computeColorBalancePixels(baseImageData, workImageData.data, values, selectionData);
      workCtx.putImageData(workImageData, 0, 0);
      if (previewCtx) {
        previewCtx.clearRect(0, 0, w, h);
        const composed = maskImage
          ? composeImageWithMask(workCanvas, maskImage)
          : workCanvas;
        previewCtx.drawImage(composed, 0, 0);
      }
    },

    /** @returns {string} */
    exportResultDataUrl() {
      return workCanvas.toDataURL('image/png');
    },
  };
}

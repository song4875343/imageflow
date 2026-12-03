// @ts-check

import { assets } from '../core/assets.js';
import { buildLayerLocalSelectionMask } from '../core/brushEngine.js';
import { doc } from '../core/document.js';
import { composeImageWithMask } from '../core/raster.js';
import { buildLabCache, computeStats, matchInto } from '../lib/colorMatch.js';

/**
 * Read a layer's ImageData for reference statistics.
 * @param {string} layerId
 * @returns {import('../lib/colorMatch.js').LabStats|null}
 */
function computeLayerRefStats(layerId) {
  const layer = doc.getLayer(layerId);
  if (!layer || !layer.assetId) return null;
  const asset = assets.get(layer.assetId);
  if (!asset) return null;

  const maskImage = layer.maskAssetId ? assets.get(layer.maskAssetId)?.image ?? null : null;
  const src = maskImage ? composeImageWithMask(asset.image, maskImage) : asset.image;

  const canvas = document.createElement('canvas');
  canvas.width = asset.width;
  canvas.height = asset.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(src, 0, 0, asset.width, asset.height);
  return computeStats(ctx.getImageData(0, 0, asset.width, asset.height));
}

/**
 * Create a live Color Match session on the active layer.
 * @param {import('../types.js').Layer} layer
 */
export function createColorMatchSession(layer) {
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

  const srcStats = computeStats(baseImageData, { selectionData });
  const srcLab = buildLabCache(baseImageData);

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

  /** @type {Map<string, import('../lib/colorMatch.js').LabStats|null>} */
  const refStatsCache = new Map();

  return {
    layerId: layer.id,
    beforeAssetId: layer.assetId,
    hasSelection: Boolean(selectionData),
    previewCanvas,

    /**
     * @param {string|null} refLayerId
     * @param {{luminance: number, colorIntensity: number, fade: number, neutralize: boolean}} opts
     */
    render(refLayerId, opts) {
      let refStats = null;
      if (refLayerId) {
        if (!refStatsCache.has(refLayerId)) {
          refStatsCache.set(refLayerId, computeLayerRefStats(refLayerId));
        }
        refStats = refStatsCache.get(refLayerId) || null;
      }
      matchInto(
        baseImageData,
        srcStats,
        refStats,
        {
          luminance: opts.luminance,
          colorIntensity: opts.colorIntensity,
          fade: opts.fade,
          neutralize: opts.neutralize,
          selectionData,
        },
        workImageData.data,
        srcLab
      );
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

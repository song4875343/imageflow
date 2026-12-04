// @ts-check

import { buildCroppedThumbnail } from './raster.js';

let assetSeq = 1;

/** @type {Map<string, import('../types.js').AssetRecord>} */
const assetMap = new Map();

/**
 * @returns {string}
 */
function nextAssetId() {
  return `asset-${Date.now().toString(36)}-${assetSeq++}`;
}

/**
 * Decode a data URL into an HTMLImageElement.
 * @param {string} dataUrl
 * @returns {Promise<HTMLImageElement>}
 */
function decodeImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法解码图片数据'));
    img.src = dataUrl;
  });
}

/**
 * @param {string} id
 * @param {HTMLImageElement|HTMLCanvasElement} image
 * @param {string|null} dataUrl
 * @param {string|null} backendAssetId
 * @returns {import('../types.js').AssetRecord}
 */
function makeRecord(id, image, dataUrl, backendAssetId) {
  /** @type {string|null} */
  let cachedDataUrl = dataUrl;
  return {
    id,
    width: image instanceof HTMLImageElement ? image.naturalWidth || image.width : image.width,
    height: image instanceof HTMLImageElement ? image.naturalHeight || image.height : image.height,
    image,
    get dataUrl() {
      if (cachedDataUrl === null) {
        cachedDataUrl = image instanceof HTMLCanvasElement ? image.toDataURL('image/png') : image.src;
      }
      return cachedDataUrl;
    },
    thumbUrl: null,
    backendAssetId,
  };
}

export const assets = {
  /**
   * Load an image from a data URL and register it in the frontend asset cache.
   * @param {string} dataUrl
   * @param {{id?: string, backendAssetId?: string|null}} [opts]
   * @returns {Promise<import('../types.js').AssetRecord>}
   */
  async loadFromDataUrl(dataUrl, opts = {}) {
    const image = await decodeImage(dataUrl);
    const record = makeRecord(opts.id || nextAssetId(), image, dataUrl, opts.backendAssetId ?? null);
    assetMap.set(record.id, record);
    return record;
  },

  /**
   * Register a rendered canvas directly as an asset (no synchronous PNG encode / decode).
   * The canvas must not be mutated afterwards; its data URL is encoded lazily on first use.
   * @param {HTMLCanvasElement} canvas
   * @param {{id?: string, backendAssetId?: string|null}} [opts]
   * @returns {import('../types.js').AssetRecord}
   */
  fromCanvas(canvas, opts = {}) {
    const record = makeRecord(opts.id || nextAssetId(), canvas, null, opts.backendAssetId ?? null);
    assetMap.set(record.id, record);
    return record;
  },

  /**
   * @param {string|null} id
   * @returns {import('../types.js').AssetRecord|undefined}
   */
  get(id) {
    if (!id) return undefined;
    return assetMap.get(id);
  },

  /**
   * @param {string} id
   * @returns {boolean}
   */
  has(id) {
    return assetMap.has(id);
  },

  /**
   * Get or lazily generate an opaque-cropped thumbnail data URL for the asset.
   * @param {string|null} id
   * @param {number} [maxDim]
   * @returns {string}
   */
  getThumbnail(id, maxDim = 96) {
    const record = this.get(id);
    if (!record) return '';
    if (!record.thumbUrl) {
      record.thumbUrl = buildCroppedThumbnail(record.image, maxDim);
    }
    return record.thumbUrl;
  },

  /**
   * @param {string} id
   * @param {string|null} backendAssetId
   */
  setBackendAssetId(id, backendAssetId) {
    const record = assetMap.get(id);
    if (record) {
      record.backendAssetId = backendAssetId;
    }
  },

  /**
   * @param {string} id
   */
  remove(id) {
    assetMap.delete(id);
  },

  /**
   * LRU prune unreferenced frontend assets when cache exceeds maxItems (M5.3).
   * @param {Set<string>} keepIds
   * @param {number} [maxItems]
   */
  pruneUnused(keepIds, maxItems = 96) {
    if (assetMap.size <= maxItems) return;
    for (const key of assetMap.keys()) {
      if (assetMap.size <= maxItems) break;
      if (!keepIds.has(key)) {
        assetMap.delete(key);
      }
    }
  },

  clear() {
    assetMap.clear();
  },
};

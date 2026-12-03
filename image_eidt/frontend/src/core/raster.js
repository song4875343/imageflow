// @ts-check

/**
 * Compute non-transparent bounding box of an image or canvas (downsampled if very large).
 * @param {HTMLImageElement|HTMLCanvasElement} source
 * @param {number} [alphaThreshold]
 * @returns {{x: number, y: number, w: number, h: number}}
 */
export function computeOpaqueBounds(source, alphaThreshold = 8) {
  const sw = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const sh = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
  if (sw <= 0 || sh <= 0) return { x: 0, y: 0, w: 0, h: 0 };

  const maxScan = 512;
  const scale = Math.min(1, maxScan / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { x: 0, y: 0, w: sw, h: sh };
  ctx.drawImage(source, 0, 0, w, h);

  const data = ctx.getImageData(0, 0, w, h).data;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[rowOffset + x * 4 + 3] >= alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { x: 0, y: 0, w: sw, h: sh };
  }

  const inv = 1 / scale;
  const x = Math.max(0, Math.floor(minX * inv));
  const y = Math.max(0, Math.floor(minY * inv));
  const right = Math.min(sw, Math.ceil((maxX + 1) * inv));
  const bottom = Math.min(sh, Math.ceil((maxY + 1) * inv));
  return { x, y, w: Math.max(1, right - x), h: Math.max(1, bottom - y) };
}

/**
 * Render a cropped thumbnail data URL trimmed to opaque bounds.
 * @param {HTMLImageElement|HTMLCanvasElement} source
 * @param {number} [maxDim]
 * @returns {string}
 */
export function buildCroppedThumbnail(source, maxDim = 96) {
  const bounds = computeOpaqueBounds(source);
  if (bounds.w <= 0 || bounds.h <= 0) return '';

  const ratio = Math.min(1, maxDim / Math.max(bounds.w, bounds.h));
  const tw = Math.max(1, Math.round(bounds.w * ratio));
  const th = Math.max(1, Math.round(bounds.h * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, bounds.x, bounds.y, bounds.w, bounds.h, 0, 0, tw, th);
  return canvas.toDataURL('image/png');
}

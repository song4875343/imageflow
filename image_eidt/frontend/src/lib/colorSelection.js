// @ts-check

/*
 * 颜色选区算法（由旧 image_eidt/color_selection.js 迁移为 ES 模块，算法保持一致）
 */

export const DEFAULT_TOLERANCE = 32;
export const DEFAULT_EXPAND = 1;
const FOREGROUND_THRESHOLD = 48;
const ALPHA_MIN = 16;

const BINS_PER_CHANNEL = 32;
const BIN_COUNT = BINS_PER_CHANNEL * BINS_PER_CHANNEL * BINS_PER_CHANNEL;
const SHIFT = 3;

/** @typedef {{r: number, g: number, b: number}} RgbColor */

/**
 * @param {number} value
 * @returns {number}
 */
function clampByte(value) {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

/**
 * Max per-channel delta (matches Photoshop Magic Wand tolerance 0..255).
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @param {RgbColor} color
 * @returns {number}
 */
export function colorDistance(r, g, b, color) {
  let dr = r - color.r;
  let dg = g - color.g;
  let db = b - color.b;
  if (dr < 0) dr = -dr;
  if (dg < 0) dg = -dg;
  if (db < 0) db = -db;
  return dr > dg ? (dr > db ? dr : db) : dg > db ? dg : db;
}

/**
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @returns {number}
 */
function quantize(r, g, b) {
  return ((r >> SHIFT) * BINS_PER_CHANNEL + (g >> SHIFT)) * BINS_PER_CHANNEL + (b >> SHIFT);
}

function createHistogram() {
  return {
    count: new Uint32Array(BIN_COUNT),
    sumR: new Float64Array(BIN_COUNT),
    sumG: new Float64Array(BIN_COUNT),
    sumB: new Float64Array(BIN_COUNT),
  };
}

/**
 * @param {{count: Uint32Array, sumR: Float64Array, sumG: Float64Array, sumB: Float64Array}} hist
 * @returns {number}
 */
function histogramPeak(hist) {
  let bin = -1;
  let best = -1;
  for (let i = 0; i < BIN_COUNT; i += 1) {
    if (hist.count[i] > best) {
      best = hist.count[i];
      bin = i;
    }
  }
  return bin;
}

/**
 * @param {{count: Uint32Array, sumR: Float64Array, sumG: Float64Array, sumB: Float64Array}} hist
 * @param {number} bin
 * @returns {RgbColor}
 */
function histogramColor(hist, bin) {
  const count = hist.count[bin] || 1;
  return {
    r: hist.sumR[bin] / count,
    g: hist.sumG[bin] / count,
    b: hist.sumB[bin] / count,
  };
}

/**
 * Estimate dominant text/foreground color contrasting with background.
 * @param {ImageData} imageData
 * @param {{foregroundThreshold?: number}} [options]
 * @returns {RgbColor|null}
 */
export function detectTextColor(imageData, options = {}) {
  if (!imageData || !imageData.data) return null;
  const data = imageData.data;
  const total = imageData.width * imageData.height;
  if (!total) return null;
  const step = Math.max(1, Math.floor(total / 262144));
  const threshold = options.foregroundThreshold || FOREGROUND_THRESHOLD;

  const bgHist = createHistogram();
  let sampled = 0;
  for (let i = 0; i < total; i += step) {
    const p = i * 4;
    if (data[p + 3] < ALPHA_MIN) continue;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const bin = quantize(r, g, b);
    bgHist.count[bin] += 1;
    bgHist.sumR[bin] += r;
    bgHist.sumG[bin] += g;
    bgHist.sumB[bin] += b;
    sampled += 1;
  }
  if (!sampled) return null;

  const bgBin = histogramPeak(bgHist);
  if (bgBin < 0) return null;
  const bg = histogramColor(bgHist, bgBin);

  const fgHist = createHistogram();
  let fgSampled = 0;
  for (let i = 0; i < total; i += step) {
    const p = i * 4;
    if (data[p + 3] < ALPHA_MIN) continue;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    if (colorDistance(r, g, b, bg) < threshold) continue;
    const bin = quantize(r, g, b);
    fgHist.count[bin] += 1;
    fgHist.sumR[bin] += r;
    fgHist.sumG[bin] += g;
    fgHist.sumB[bin] += b;
    fgSampled += 1;
  }
  if (!fgSampled) {
    return {
      r: clampByte(Math.round(bg.r)),
      g: clampByte(Math.round(bg.g)),
      b: clampByte(Math.round(bg.b)),
    };
  }

  const fgBin = histogramPeak(fgHist);
  if (fgBin < 0) return null;
  const fg = histogramColor(fgHist, fgBin);
  return {
    r: clampByte(Math.round(fg.r)),
    g: clampByte(Math.round(fg.g)),
    b: clampByte(Math.round(fg.b)),
  };
}

/**
 * Build color mask (255 = selected, 0 = unselected).
 * @param {ImageData} imageData
 * @param {RgbColor} target
 * @param {number} [tolerance]
 * @returns {Uint8ClampedArray|null}
 */
export function buildColorMask(imageData, target, tolerance = DEFAULT_TOLERANCE) {
  if (!imageData || !imageData.data || !target) return null;
  const limit = Math.max(0, Math.min(255, Math.round(tolerance)));
  const data = imageData.data;
  const total = imageData.width * imageData.height;
  const mask = new Uint8ClampedArray(total);
  for (let i = 0; i < total; i += 1) {
    const p = i * 4;
    if (data[p + 3] < ALPHA_MIN) continue;
    if (colorDistance(data[p], data[p + 1], data[p + 2], target) <= limit) {
      mask[i] = 255;
    }
  }
  return mask;
}

/**
 * Morphological dilation (radius 0..8) to cover anti-aliased text fringes.
 * @param {Uint8ClampedArray} mask
 * @param {number} width
 * @param {number} height
 * @param {number} radius
 * @returns {Uint8ClampedArray}
 */
export function dilateMask(mask, width, height, radius) {
  const r = Math.max(0, Math.min(8, Math.round(radius || 0)));
  if (!mask || !r || !width || !height) return mask;
  const out = new Uint8ClampedArray(mask.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      if (mask[idx]) {
        out[idx] = 255;
        continue;
      }
      let found = false;
      for (let dy = -r; dy <= r && !found; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        const rowBase = ny * width;
        for (let dx = -r; dx <= r; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          if (mask[rowBase + nx]) {
            found = true;
            break;
          }
        }
      }
      if (found) out[idx] = 255;
    }
  }
  return out;
}

/**
 * @param {Uint8ClampedArray|null} mask
 * @returns {number}
 */
export function countSelected(mask) {
  if (!mask) return 0;
  let n = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i]) n += 1;
  }
  return n;
}

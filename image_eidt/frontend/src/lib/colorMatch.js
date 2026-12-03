// @ts-check

/*
 * 颜色匹配算法（由旧 image_eidt/color_match.js 迁移为 ES 模块，算法保持一致）
 * 复刻 Photoshop「图像 > 调整 > 匹配颜色（Match Color）」的 Reinhard CIE L*a*b* 统计迁移。
 */

export const ALPHA_MIN = 16;
const EPS = 1e-4;
const MAX_SAMPLES = 262144;

/**
 * @typedef LabStats
 * @property {{l: number, a: number, b: number}} mean
 * @property {{l: number, a: number, b: number}} std
 * @property {number} count
 */

/**
 * @typedef ColorMatchOptions
 * @property {number} [luminance]
 * @property {number} [colorIntensity]
 * @property {number} [fade]
 * @property {boolean} [neutralize]
 * @property {Uint8ClampedArray|null} [selectionData]
 * @property {number} [maxSamples]
 */

/** @param {number} c */
function srgbToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** @param {number} c */
function linearToSrgb(c) {
  let v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  v *= 255;
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @returns {[number, number, number]}
 */
function linearRgbToLab(r, g, b) {
  let x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  let y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b;
  let z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883;
  x = x > 0.008856 ? Math.cbrt(x) : 7.787 * x + 16 / 116;
  y = y > 0.008856 ? Math.cbrt(y) : 7.787 * y + 16 / 116;
  z = z > 0.008856 ? Math.cbrt(z) : 7.787 * z + 16 / 116;
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/**
 * @param {number} L
 * @param {number} a
 * @param {number} b
 * @returns {[number, number, number]}
 */
function labToSrgb(L, a, b) {
  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const x3 = fx * fx * fx;
  const y3 = fy * fy * fy;
  const z3 = fz * fz * fz;
  const xr = x3 > 0.008856 ? x3 : (fx - 16 / 116) / 7.787;
  const yr = y3 > 0.008856 ? y3 : (fy - 16 / 116) / 7.787;
  const zr = z3 > 0.008856 ? z3 : (fz - 16 / 116) / 7.787;
  const x = xr * 0.95047;
  const y = yr;
  const z = zr * 1.08883;
  const r = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const g = -0.9692660 * x + 1.8760108 * y + 0.0415560 * z;
  const bl = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  return [linearToSrgb(r), linearToSrgb(g), linearToSrgb(bl)];
}

/**
 * @param {number} r
 * @param {number} g
 * @param {number} b
 */
export function rgbToLab(r, g, b) {
  return linearRgbToLab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));
}

/**
 * @param {number} L
 * @param {number} a
 * @param {number} b
 */
export function labToRgb(L, a, b) {
  const out = labToSrgb(L, a, b);
  return { r: Math.round(out[0]), g: Math.round(out[1]), b: Math.round(out[2]) };
}

/**
 * Precompute per-pixel Lab cache for fast interactive slider previews.
 * @param {ImageData} imageData
 * @returns {Float32Array|null}
 */
export function buildLabCache(imageData) {
  if (!imageData || !imageData.data) return null;
  const data = imageData.data;
  const total = imageData.width * imageData.height;
  const cache = new Float32Array(total * 3);
  for (let i = 0, p = 0; i < total; i += 1, p += 4) {
    if (data[p + 3] < ALPHA_MIN) continue;
    const lab = linearRgbToLab(
      srgbToLinear(data[p]),
      srgbToLinear(data[p + 1]),
      srgbToLinear(data[p + 2])
    );
    cache[i * 3] = lab[0];
    cache[i * 3 + 1] = lab[1];
    cache[i * 3 + 2] = lab[2];
  }
  return cache;
}

/**
 * Compute mean and std in CIE L*a*b* space.
 * @param {ImageData} imageData
 * @param {ColorMatchOptions} [options]
 * @returns {LabStats|null}
 */
export function computeStats(imageData, options = {}) {
  if (!imageData || !imageData.data) return null;
  const data = imageData.data;
  const total = imageData.width * imageData.height;
  if (!total) return null;
  const selection = options.selectionData || null;
  const maxSamples = options.maxSamples || MAX_SAMPLES;
  const step = Math.max(1, Math.floor(total / maxSamples));

  let n = 0;
  let sl = 0;
  let sa = 0;
  let sb = 0;
  let sl2 = 0;
  let sa2 = 0;
  let sb2 = 0;
  for (let i = 0; i < total; i += step) {
    const p = i * 4;
    if (data[p + 3] < ALPHA_MIN) continue;
    if (selection && selection[p + 3] < ALPHA_MIN) continue;
    const lab = linearRgbToLab(
      srgbToLinear(data[p]),
      srgbToLinear(data[p + 1]),
      srgbToLinear(data[p + 2])
    );
    sl += lab[0];
    sa += lab[1];
    sb += lab[2];
    sl2 += lab[0] * lab[0];
    sa2 += lab[1] * lab[1];
    sb2 += lab[2] * lab[2];
    n += 1;
  }
  if (!n) return null;
  const ml = sl / n;
  const ma = sa / n;
  const mb = sb / n;
  return {
    mean: { l: ml, a: ma, b: mb },
    std: {
      l: Math.sqrt(Math.max(0, sl2 / n - ml * ml)),
      a: Math.sqrt(Math.max(0, sa2 / n - ma * ma)),
      b: Math.sqrt(Math.max(0, sb2 / n - mb * mb)),
    },
    count: n,
  };
}

/**
 * Match baseImageData to refStats, writing into outData.
 * @param {ImageData} baseImageData
 * @param {LabStats|null} srcStats
 * @param {LabStats|null} refStats
 * @param {ColorMatchOptions} [options]
 * @param {Uint8ClampedArray|null} [outData]
 * @param {Float32Array|null} [srcLab]
 * @returns {Uint8ClampedArray|null}
 */
export function matchInto(
  baseImageData,
  srcStats,
  refStats,
  options = {},
  outData = null,
  srcLab = null
) {
  if (!baseImageData || !baseImageData.data) return null;
  const data = baseImageData.data;
  const total = baseImageData.width * baseImageData.height;
  const out =
    outData && outData.length === data.length
      ? outData
      : new Uint8ClampedArray(data.length);
  if (!srcStats || !refStats) {
    out.set(data);
    return out;
  }

  const luminance = options.luminance == null ? 1 : options.luminance;
  const colorIntensity = options.colorIntensity == null ? 1 : options.colorIntensity;
  let fade = options.fade == null ? 0 : options.fade;
  if (fade < 0) fade = 0;
  else if (fade > 1) fade = 1;
  const selection = options.selectionData || null;
  const labCache = srcLab && srcLab.length === total * 3 ? srcLab : null;

  const sL = srcStats.std.l > EPS ? refStats.std.l / srcStats.std.l : 1;
  const sA = srcStats.std.a > EPS ? refStats.std.a / srcStats.std.a : 1;
  const sB = srcStats.std.b > EPS ? refStats.std.b / srcStats.std.b : 1;
  const refMA = options.neutralize ? 0 : refStats.mean.a;
  const refMB = options.neutralize ? 0 : refStats.mean.b;

  const cL = 1 + (sL - 1) * luminance;
  const dL = (refStats.mean.l - srcStats.mean.l * sL) * luminance;
  const cA = 1 + (sA - 1) * colorIntensity;
  const dA = (refMA - srcStats.mean.a * sA) * colorIntensity;
  const cB = 1 + (sB - 1) * colorIntensity;
  const dB = (refMB - srcStats.mean.b * sB) * colorIntensity;

  for (let i = 0, p = 0; i < total; i += 1, p += 4) {
    const alpha = data[p + 3];
    if (alpha < ALPHA_MIN || (selection && selection[p + 3] < ALPHA_MIN)) {
      out[p] = data[p];
      out[p + 1] = data[p + 1];
      out[p + 2] = data[p + 2];
      out[p + 3] = alpha;
      continue;
    }
    let L;
    let A;
    let B;
    if (labCache) {
      L = labCache[i * 3];
      A = labCache[i * 3 + 1];
      B = labCache[i * 3 + 2];
    } else {
      const lab = linearRgbToLab(
        srgbToLinear(data[p]),
        srgbToLinear(data[p + 1]),
        srgbToLinear(data[p + 2])
      );
      L = lab[0];
      A = lab[1];
      B = lab[2];
    }
    const fy = (cL * L + dL + 16) / 116;
    const fx = fy + (cA * A + dA) / 500;
    const fz = fy - (cB * B + dB) / 200;
    const x3 = fx * fx * fx;
    const y3 = fy * fy * fy;
    const z3 = fz * fz * fz;
    const xr = x3 > 0.008856 ? x3 : (fx - 16 / 116) / 7.787;
    const yr = y3 > 0.008856 ? y3 : (fy - 16 / 116) / 7.787;
    const zr = z3 > 0.008856 ? z3 : (fz - 16 / 116) / 7.787;
    const X = xr * 0.95047;
    const Y = yr;
    const Z = zr * 1.08883;
    const lr = 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
    const lg = -0.9692660 * X + 1.8760108 * Y + 0.0415560 * Z;
    const lb = 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;
    const sr = lr <= 0.0031308 ? 12.92 * lr : 1.055 * Math.pow(lr, 1 / 2.4) - 0.055;
    const sg = lg <= 0.0031308 ? 12.92 * lg : 1.055 * Math.pow(lg, 1 / 2.4) - 0.055;
    const sb = lb <= 0.0031308 ? 12.92 * lb : 1.055 * Math.pow(lb, 1 / 2.4) - 0.055;
    let r255 = sr * 255;
    let g255 = sg * 255;
    let b255 = sb * 255;
    if (r255 < 0) r255 = 0;
    else if (r255 > 255) r255 = 255;
    if (g255 < 0) g255 = 0;
    else if (g255 > 255) g255 = 255;
    if (b255 < 0) b255 = 0;
    else if (b255 > 255) b255 = 255;
    if (fade > 0) {
      const inv = 1 - fade;
      out[p] = r255 * inv + data[p] * fade;
      out[p + 1] = g255 * inv + data[p + 1] * fade;
      out[p + 2] = b255 * inv + data[p + 2] * fade;
    } else {
      out[p] = r255;
      out[p + 1] = g255;
      out[p + 2] = b255;
    }
    out[p + 3] = alpha;
  }
  return out;
}

/**
 * Convenience helper matching baseImageData to referenceImageData.
 * @param {ImageData} baseImageData
 * @param {ImageData} referenceImageData
 * @param {ColorMatchOptions} [options]
 * @returns {ImageData|null}
 */
export function match(baseImageData, referenceImageData, options = {}) {
  const srcStats = computeStats(baseImageData, options);
  const refStats = computeStats(referenceImageData, options);
  if (!srcStats || !refStats) return null;
  const out = new Uint8ClampedArray(baseImageData.data.length);
  matchInto(baseImageData, srcStats, refStats, options, out, null);
  const result = new ImageData(baseImageData.width, baseImageData.height);
  result.data.set(out);
  return result;
}

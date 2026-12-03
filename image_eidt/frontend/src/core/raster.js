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

/**
 * Dilate a mask canvas outward by radius pixels using angular stamping.
 * @param {HTMLCanvasElement} mask
 * @param {number} width
 * @param {number} height
 * @param {number} radius
 * @returns {HTMLCanvasElement|null}
 */
export function dilateMaskCanvas(mask, width, height, radius) {
  const dilated = document.createElement('canvas');
  dilated.width = width;
  dilated.height = height;
  const ctx = dilated.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(mask, 0, 0);
  const steps = Math.max(16, Math.min(64, Math.ceil(radius * 4)));
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    ctx.drawImage(mask, Math.cos(angle) * radius, Math.sin(angle) * radius);
  }
  return dilated;
}

/**
 * Marching-squares contour extraction on an RGBA buffer's alpha channel.
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {number} [threshold]
 * @returns {Array<Array<[number, number]>>}
 */
export function traceAlphaContours(data, width, height, threshold = 0.5) {
  /** @type {Array<Array<[number, number]>>} */
  const CASES = [
    [],
    [[3, 0]],
    [[0, 1]],
    [[3, 1]],
    [[1, 2]],
    [[3, 2], [0, 1]],
    [[0, 2]],
    [[2, 3]],
    [[2, 3]],
    [[0, 2]],
    [[0, 1], [2, 3]],
    [[1, 2]],
    [[1, 3]],
    [[0, 1]],
    [[3, 0]],
    [],
  ];

  /**
   * @param {number} x
   * @param {number} y
   */
  const alphaAt = (x, y) => data[(y * width + x) * 4 + 3] / 255;

  /**
   * @param {number} a
   * @param {number} b
   */
  const cross = (a, b) => {
    const delta = b - a;
    return Math.abs(delta) < 1e-6 ? 0.5 : (threshold - a) / delta;
  };

  /** @type {Array<[[number, number], [number, number]]>} */
  const segments = [];
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const tl = alphaAt(x, y);
      const tr = alphaAt(x + 1, y);
      const br = alphaAt(x + 1, y + 1);
      const bl = alphaAt(x, y + 1);
      const code =
        (tl > threshold ? 1 : 0) |
        (tr > threshold ? 2 : 0) |
        (br > threshold ? 4 : 0) |
        (bl > threshold ? 8 : 0);
      const modes = CASES[code];
      if (!modes.length) continue;
      /** @type {Array<[number, number]>} */
      const points = [
        [x + cross(tl, tr), y],
        [x + 1, y + cross(tr, br)],
        [x + cross(bl, br), y + 1],
        [x, y + cross(tl, bl)],
      ];
      for (const pair of modes) {
        segments.push([points[pair[0]], points[pair[1]]]);
      }
    }
  }
  if (!segments.length) return [];

  /** @param {[number, number]} pt */
  const keyOf = (pt) => `${pt[0].toFixed(3)},${pt[1].toFixed(3)}`;
  /** @type {Map<string, number[]>} */
  const lookup = new Map();
  segments.forEach((seg, idx) => {
    for (const pt of seg) {
      const k = keyOf(pt);
      let arr = lookup.get(k);
      if (!arr) {
        arr = [];
        lookup.set(k, arr);
      }
      arr.push(idx);
    }
  });

  const used = new Uint8Array(segments.length);
  /** @type {Array<Array<[number, number]>>} */
  const polylines = [];
  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    /** @type {Array<[number, number]>} */
    const line = [segments[i][0], segments[i][1]];
    for (const forward of [true, false]) {
      let endKey = keyOf(forward ? line[line.length - 1] : line[0]);
      let guard = 0;
      while (guard++ < segments.length) {
        const candidates = lookup.get(endKey);
        if (!candidates) break;
        const nextIdx = candidates.find((idx) => !used[idx]);
        if (nextIdx === undefined) break;
        used[nextIdx] = 1;
        const seg = segments[nextIdx];
        const nextPt = keyOf(seg[0]) === endKey ? seg[1] : seg[0];
        if (forward) line.push(nextPt);
        else line.unshift(nextPt);
        endKey = keyOf(nextPt);
      }
    }
    if (line.length > 2) polylines.push(line);
  }
  return polylines;
}

/**
 * Render an image with an optional grayscale/alpha layer mask applied into a canvas.
 * @param {HTMLImageElement|HTMLCanvasElement} image
 * @param {HTMLImageElement|HTMLCanvasElement|null} maskImage
 * @returns {HTMLCanvasElement}
 */
export function composeImageWithMask(image, maskImage) {
  const w = image instanceof HTMLImageElement ? image.naturalWidth || image.width : image.width;
  const h = image instanceof HTMLImageElement ? image.naturalHeight || image.height : image.height;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, w);
  canvas.height = Math.max(1, h);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  if (maskImage) {
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(maskImage, 0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'source-over';
  }
  return canvas;
}

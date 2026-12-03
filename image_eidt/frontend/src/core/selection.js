// @ts-check

import { createStore } from '../state/store.js';
import { assets } from './assets.js';
import { doc, documentStore } from './document.js';

/** @typedef {'replace'|'add'|'subtract'} SelectionOp */

/**
 * @typedef SelectionSnapshot
 * @property {number} width
 * @property {number} height
 * @property {HTMLCanvasElement|null} maskCanvas
 * @property {number} feather
 */

/**
 * @typedef SelectionState
 * @property {boolean} hasSelection
 * @property {import('../types.js').Box|null} bounds
 * @property {number} feather
 * @property {number} revision
 */

/** @type {SelectionState} */
const initialSelectionState = {
  hasSelection: false,
  bounds: null,
  feather: 0,
  revision: 0,
};

export const selectionStore = createStore(initialSelectionState);

/** @type {HTMLCanvasElement|null} */
let maskCanvas = null;

/**
 * Create a blank canvas of (w, h).
 * @param {number} w
 * @param {number} h
 * @returns {HTMLCanvasElement}
 */
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/**
 * Clone a canvas.
 * @param {HTMLCanvasElement|null} src
 * @returns {HTMLCanvasElement|null}
 */
function cloneCanvas(src) {
  if (!src) return null;
  const out = makeCanvas(src.width, src.height);
  const ctx = out.getContext('2d');
  if (ctx) ctx.drawImage(src, 0, 0);
  return out;
}

/**
 * Scan maskCanvas alpha to compute selection bounds & whether any pixel is selected.
 * @param {HTMLCanvasElement|null} canvas
 * @returns {import('../types.js').Box|null}
 */
function computeSelectionBounds(canvas) {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return null;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[row + x * 4 + 3] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/**
 * Apply blur feathering to a canvas in place.
 * @param {HTMLCanvasElement} canvas
 * @param {number} radius
 */
function blurCanvasInPlace(canvas, radius) {
  const r = Math.max(0, Math.min(64, radius));
  if (r <= 0) return;
  const copy = cloneCanvas(canvas);
  if (!copy) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.filter = `blur(${r}px)`;
  ctx.drawImage(copy, 0, 0);
  ctx.restore();
}

function ensureMaskSize() {
  const state = doc.getState();
  if (state.width <= 0 || state.height <= 0) return null;
  if (!maskCanvas || maskCanvas.width !== state.width || maskCanvas.height !== state.height) {
    maskCanvas = makeCanvas(state.width, state.height);
  }
  return maskCanvas;
}

/**
 * Commit updated maskCanvas into selectionStore.
 * @param {number} [feather]
 */
function commitMask(feather) {
  const bounds = computeSelectionBounds(maskCanvas);
  if (!bounds) {
    maskCanvas = null;
  }
  selectionStore.setState((prev) => ({
    hasSelection: Boolean(bounds),
    bounds,
    feather: feather !== undefined ? feather : prev.feather,
    revision: prev.revision + 1,
  }));
}

/**
 * Merge a shape mask canvas into the global maskCanvas using replace/add/subtract.
 * @param {HTMLCanvasElement} shapeCanvas
 * @param {SelectionOp} op
 * @param {number} [feather]
 */
function mergeShapeMask(shapeCanvas, op, feather = 0) {
  if (feather > 0) {
    blurCanvasInPlace(shapeCanvas, feather);
  }
  const target = ensureMaskSize();
  if (!target) return;
  const ctx = target.getContext('2d');
  if (!ctx) return;

  if (op === 'replace') {
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(shapeCanvas, 0, 0);
  } else if (op === 'add') {
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(shapeCanvas, 0, 0);
  } else if (op === 'subtract') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.drawImage(shapeCanvas, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }
  commitMask(feather);
}

// Automatically clear selection when document dimensions reset to a new image
let lastDocDims = '0x0';
documentStore.subscribe(
  (s) => `${s.width}x${s.height}`,
  (dims) => {
    if (dims !== lastDocDims) {
      lastDocDims = dims;
      if (maskCanvas) {
        maskCanvas = null;
        selectionStore.setState((prev) => ({
          hasSelection: false,
          bounds: null,
          feather: 0,
          revision: prev.revision + 1,
        }));
      }
    }
  }
);

export const selection = {
  /** @returns {SelectionState} */
  getState() {
    return selectionStore.getState();
  },

  /** @returns {boolean} */
  hasSelection() {
    return selectionStore.getState().hasSelection && Boolean(maskCanvas);
  },

  /** @returns {HTMLCanvasElement|null} */
  getMaskCanvas() {
    return maskCanvas;
  },

  /** @returns {import('../types.js').Box|null} */
  getBounds() {
    return selectionStore.getState().bounds;
  },

  /**
   * Capture a restorable snapshot of the current selection (for undo/redo).
   * @returns {SelectionSnapshot}
   */
  snapshot() {
    const state = doc.getState();
    return {
      width: state.width,
      height: state.height,
      maskCanvas: cloneCanvas(maskCanvas),
      feather: selectionStore.getState().feather,
    };
  },

  /**
   * Restore a previously captured snapshot.
   * @param {SelectionSnapshot} snap
   */
  restore(snap) {
    maskCanvas = cloneCanvas(snap.maskCanvas);
    commitMask(snap.feather);
  },

  /**
   * Apply a rectangular selection in document coordinates.
   * @param {import('../types.js').Box} rect
   * @param {SelectionOp} [op]
   * @param {number} [feather]
   */
  applyRect(rect, op = 'replace', feather = 0) {
    const state = doc.getState();
    if (state.width <= 0 || state.height <= 0) return;
    const shape = makeCanvas(state.width, state.height);
    const ctx = shape.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(
      Math.round(rect.x),
      Math.round(rect.y),
      Math.round(rect.w),
      Math.round(rect.h)
    );
    mergeShapeMask(shape, op, feather);
  },

  /**
   * Apply a polygon/freehand lasso selection in document coordinates.
   * @param {Array<{x: number, y: number}>} points
   * @param {SelectionOp} [op]
   * @param {number} [feather]
   */
  applyPolygon(points, op = 'replace', feather = 0) {
    const state = doc.getState();
    if (state.width <= 0 || state.height <= 0 || points.length < 3) return;
    const shape = makeCanvas(state.width, state.height);
    const ctx = shape.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i].x, points[i].y);
    }
    ctx.closePath();
    ctx.fill();
    mergeShapeMask(shape, op, feather);
  },

  /**
   * Merge an existing doc-sized mask canvas into the global selection.
   * @param {HTMLCanvasElement} shapeCanvas
   * @param {SelectionOp} [op]
   * @param {number} [feather]
   */
  applyMaskCanvas(shapeCanvas, op = 'replace', feather = 0) {
    mergeShapeMask(cloneCanvas(shapeCanvas) || shapeCanvas, op, feather);
  },

  /**
   * Apply a single-channel Uint8ClampedArray mask (0..255) positioned at (offsetX, offsetY).
   * @param {Uint8ClampedArray} maskData
   * @param {number} mw
   * @param {number} mh
   * @param {SelectionOp} [op]
   * @param {number} [feather]
   * @param {number} [offsetX]
   * @param {number} [offsetY]
   */
  applyUint8Mask(maskData, mw, mh, op = 'replace', feather = 0, offsetX = 0, offsetY = 0) {
    const state = doc.getState();
    if (state.width <= 0 || state.height <= 0) return;
    const src = makeCanvas(mw, mh);
    const sctx = src.getContext('2d');
    if (!sctx) return;
    const imgData = sctx.createImageData(mw, mh);
    const out = imgData.data;
    for (let i = 0; i < mw * mh; i++) {
      const a = maskData[i];
      if (a > 0) {
        const p = i * 4;
        out[p] = 255;
        out[p + 1] = 255;
        out[p + 2] = 255;
        out[p + 3] = a;
      }
    }
    sctx.putImageData(imgData, 0, 0);

    const shape = makeCanvas(state.width, state.height);
    const ctx = shape.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(src, Math.round(offsetX), Math.round(offsetY));
    mergeShapeMask(shape, op, feather);
  },

  /** Select the entire document canvas. */
  selectAll() {
    const state = doc.getState();
    if (state.width <= 0 || state.height <= 0) return;
    this.applyRect({ x: 0, y: 0, w: state.width, h: state.height }, 'replace', 0);
  },

  /** Clear the global selection. */
  clear() {
    if (!maskCanvas && !selectionStore.getState().hasSelection) return;
    maskCanvas = null;
    commitMask(0);
  },

  /** Invert the current selection within the document canvas. */
  invert() {
    const state = doc.getState();
    if (state.width <= 0 || state.height <= 0) return;
    if (!maskCanvas) {
      this.selectAll();
      return;
    }
    const ctx = maskCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const imgData = ctx.getImageData(0, 0, maskCanvas.width, maskCanvas.height);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const nextA = 255 - d[i + 3];
      d[i] = 255;
      d[i + 1] = 255;
      d[i + 2] = 255;
      d[i + 3] = nextA;
    }
    ctx.putImageData(imgData, 0, 0);
    commitMask();
  },

  /**
   * Feather the current selection by radius pixels.
   * @param {number} radius
   */
  feather(radius) {
    if (!maskCanvas || radius <= 0) return;
    blurCanvasInPlace(maskCanvas, radius);
    commitMask(radius);
  },

  /**
   * Expand (delta > 0) or contract (delta < 0) the current selection by |delta| pixels.
   * @param {number} deltaPx
   */
  expandContract(deltaPx) {
    if (!maskCanvas || !deltaPx) return;
    const r = Math.min(32, Math.abs(Math.round(deltaPx)));
    if (r <= 0) return;
    const w = maskCanvas.width;
    const h = maskCanvas.height;
    const ctx = maskCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const src = ctx.getImageData(0, 0, w, h);
    const s = src.data;
    const out = ctx.createImageData(w, h);
    const d = out.data;
    const expand = deltaPx > 0;

    // Separable horizontal then vertical max/min filter for O(w*h*r) speed
    const tmp = new Uint8ClampedArray(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let best = expand ? 0 : 255;
        const x0 = Math.max(0, x - r);
        const x1 = Math.min(w - 1, x + r);
        for (let nx = x0; nx <= x1; nx++) {
          const a = s[(row + nx) * 4 + 3];
          if (expand ? a > best : a < best) best = a;
        }
        tmp[row + x] = best;
      }
    }
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(h - 1, y + r);
      for (let x = 0; x < w; x++) {
        let best = expand ? 0 : 255;
        for (let ny = y0; ny <= y1; ny++) {
          const a = tmp[ny * w + x];
          if (expand ? a > best : a < best) best = a;
        }
        const p = (y * w + x) * 4;
        d[p] = 255;
        d[p + 1] = 255;
        d[p + 2] = 255;
        d[p + 3] = best;
      }
    }
    ctx.putImageData(out, 0, 0);
    commitMask();
  },

  /**
   * Build selection from a layer's opaque alpha channel in document space.
   * @param {import('../types.js').Layer} layer
   */
  fromLayerAlpha(layer) {
    const state = doc.getState();
    if (state.width <= 0 || state.height <= 0 || !layer.assetId) return;
    const asset = assets.get(layer.assetId);
    if (!asset) return;
    const shape = makeCanvas(state.width, state.height);
    const ctx = shape.getContext('2d');
    if (!ctx) return;

    const t = layer.transform;
    ctx.save();
    ctx.translate(t.x, t.y);
    if (t.angle) ctx.rotate((t.angle * Math.PI) / 180);
    const sx = t.scaleX * (t.flipX ? -1 : 1);
    const sy = t.scaleY * (t.flipY ? -1 : 1);
    ctx.scale(sx, sy);
    ctx.drawImage(asset.image, t.flipX ? -asset.width : 0, t.flipY ? -asset.height : 0);
    ctx.restore();

    // Normalize RGB to white while keeping alpha
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, state.width, state.height);
    ctx.globalCompositeOperation = 'source-over';
    mergeShapeMask(shape, 'replace', 0);
  },

  /**
   * Export selection mask as a black/white PNG data URL for backend AI calls.
   * @returns {string|null}
   */
  exportMaskDataUrl() {
    if (!maskCanvas) return null;
    const out = makeCanvas(maskCanvas.width, maskCanvas.height);
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(maskCanvas, 0, 0);
    return out.toDataURL('image/png');
  },

  /**
   * @template S
   * @param {(s: SelectionState) => S} selector
   * @param {(v: S, prev: S) => void} cb
   */
  subscribe(selector, cb) {
    return selectionStore.subscribe(selector, cb);
  },
};

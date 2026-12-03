// @ts-check

import { assets } from '../core/assets.js';
import { buildLayerLocalSelectionMask, stampBrushLine } from '../core/brushEngine.js';
import { doc } from '../core/document.js';
import { docToLayerLocal } from '../core/layer.js';
import { setBrushCursor } from '../render/overlays/brushCursor.js';
import { renderer } from '../render/renderer.js';
import { showToast } from '../ui/toast.js';
import { BaseTool } from './Tool.js';

/** @typedef {{x: number, y: number, w: number, h: number}} Rect */
/** @typedef {{size: number, opacity: number, flow: number, hardness: number}} BrushSettings */

/**
 * @param {number} w
 * @param {number} h
 * @returns {HTMLCanvasElement}
 */
export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  return c;
}

/**
 * @param {HTMLCanvasElement} c
 * @returns {CanvasRenderingContext2D}
 */
export function ctx2d(c) {
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('无法创建画布上下文');
  return ctx;
}

/**
 * Copy a rect from src into dst at the same position with a composite op.
 * @param {CanvasRenderingContext2D} dst
 * @param {CanvasImageSource} src
 * @param {Rect} r
 * @param {GlobalCompositeOperation} [op]
 * @param {number} [alpha]
 */
export function blitRect(dst, src, r, op = 'source-over', alpha = 1) {
  dst.globalCompositeOperation = op;
  dst.globalAlpha = alpha;
  dst.drawImage(src, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
  dst.globalCompositeOperation = 'source-over';
  dst.globalAlpha = 1;
}

/**
 * Rasterize a layer mask asset to a canvas matching the layer asset size.
 * @param {string|null} maskAssetId
 * @param {number} w
 * @param {number} h
 * @returns {HTMLCanvasElement|null}
 */
export function rasterizeMask(maskAssetId, w, h) {
  const mask = maskAssetId ? assets.get(maskAssetId) : null;
  if (!mask) return null;
  const c = makeCanvas(w, h);
  ctx2d(c).drawImage(mask.image, 0, 0, w, h);
  return c;
}

/**
 * Shared painting pipeline for pixel brushes (eraser / layer mask).
 * Dabs are stamped immediately into a stroke canvas; the expensive composite runs
 * at most once per animation frame and only over the dirty rectangle.
 */
export class RasterBrushTool extends BaseTool {
  /** @param {ConstructorParameters<typeof BaseTool>[0]} config */
  constructor(config) {
    super(config);
    this._painting = false;
    /** @type {string|null} */
    this._layerId = null;
    this._w = 0;
    this._h = 0;
    this._lastX = 0;
    this._lastY = 0;
    this._avgScale = 1;
    /** @type {HTMLCanvasElement|null} */
    this._stroke = null;
    /** @type {HTMLCanvasElement|null} */
    this._effective = null;
    /** @type {HTMLCanvasElement|null} */
    this._preview = null;
    /** @type {HTMLCanvasElement|null} */
    this._selectionClip = null;
    /** @type {Rect|null} */
    this._dirty = null;
    this._raf = 0;
  }

  /** @returns {BrushSettings} */
  brushSettings() {
    throw new Error('not implemented');
  }

  /** @returns {string} */
  cursorColor() {
    return '#ffffff';
  }

  /** @returns {string} */
  lockedMessage() {
    return '当前图层已锁定，请解锁 🔒 后再绘制';
  }

  /**
   * Allocate subclass buffers for the given layer. Return false to abort.
   * @param {import('../types.js').Layer} _layer
   * @param {import('../types.js').AssetRecord} _asset
   * @returns {boolean}
   */
  beginSession(_layer, _asset) {
    return true;
  }

  /**
   * Recompose subclass buffers and the preview canvas inside rect r.
   * `this._effective` already holds the clipped, opacity-scaled stroke alpha.
   * @param {Rect} _r
   */
  compositeRect(_r) {}

  /**
   * Commit the finished stroke as an undoable command.
   * @param {string} _layerId
   * @returns {Promise<void>}
   */
  async commitStroke(_layerId) {}

  endSession() {}

  isBusy() {
    return this._painting;
  }

  deactivate() {
    this.cancel();
    setBrushCursor(null);
  }

  /**
   * @param {number} x0
   * @param {number} y0
   * @param {number} x1
   * @param {number} y1
   * @param {number} radius
   */
  _markDirty(x0, y0, x1, y1, radius) {
    const pad = Math.ceil(radius) + 2;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1) - pad));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1) - pad));
    const maxX = Math.min(this._w, Math.ceil(Math.max(x0, x1) + pad));
    const maxY = Math.min(this._h, Math.ceil(Math.max(y0, y1) + pad));
    if (maxX <= minX || maxY <= minY) return;
    const d = this._dirty;
    if (!d) {
      this._dirty = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    } else {
      const nx = Math.min(d.x, minX);
      const ny = Math.min(d.y, minY);
      d.w = Math.max(d.x + d.w, maxX) - nx;
      d.h = Math.max(d.y + d.h, maxY) - ny;
      d.x = nx;
      d.y = ny;
    }
    if (!this._raf) {
      this._raf = requestAnimationFrame(() => {
        this._raf = 0;
        this._flush();
      });
    }
  }

  _flush() {
    const r = this._dirty;
    this._dirty = null;
    if (!r || !this._stroke || !this._effective) return;
    const ectx = ctx2d(this._effective);
    ectx.clearRect(r.x, r.y, r.w, r.h);
    blitRect(ectx, this._stroke, r, 'source-over', this.brushSettings().opacity);
    if (this._selectionClip) blitRect(ectx, this._selectionClip, r, 'destination-in');
    this.compositeRect(r);
    renderer.requestRender();
  }

  /**
   * @param {number} x0
   * @param {number} y0
   * @param {number} x1
   * @param {number} y1
   */
  _stamp(x0, y0, x1, y1) {
    if (!this._stroke) return;
    const brush = this.brushSettings();
    const size = brush.size / this._avgScale;
    stampBrushLine(ctx2d(this._stroke), x0, y0, x1, y1, {
      size,
      flow: brush.flow,
      hardness: brush.hardness,
    });
    this._markDirty(x0, y0, x1, y1, size / 2);
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerDown(e) {
    if (e.button !== 0 || !doc.hasDocument()) return;
    const layer = doc.getActiveLayer();
    if (!layer || !layer.assetId) {
      showToast('请先选中一个图片图层', 'info');
      return;
    }
    if (layer.locked) {
      showToast(this.lockedMessage(), 'info');
      return;
    }
    const asset = assets.get(layer.assetId);
    if (!asset) return;

    this._w = asset.width;
    this._h = asset.height;
    this._layerId = layer.id;
    this._avgScale = Math.max(
      0.05,
      (Math.abs(layer.transform.scaleX) + Math.abs(layer.transform.scaleY)) / 2
    );
    this._stroke = makeCanvas(this._w, this._h);
    this._effective = makeCanvas(this._w, this._h);
    this._preview = makeCanvas(this._w, this._h);
    this._selectionClip = buildLayerLocalSelectionMask(layer, this._w, this._h);
    if (!this.beginSession(layer, asset)) {
      this._release();
      return;
    }
    this.compositeRect({ x: 0, y: 0, w: this._w, h: this._h });
    this._painting = true;
    renderer.setLayerPreviewCanvas(layer.id, this._preview);

    const local = docToLayerLocal(layer, e.x, e.y, this._w, this._h);
    this._lastX = local.x;
    this._lastY = local.y;
    this._stamp(local.x, local.y, local.x, local.y);
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerMove(e) {
    setBrushCursor({
      x: e.x,
      y: e.y,
      radius: this.brushSettings().size / 2,
      color: this.cursorColor(),
    });
    if (!this._painting || !this._layerId) return;
    const layer = doc.getLayer(this._layerId);
    if (!layer) return;
    const local = docToLayerLocal(layer, e.x, e.y, this._w, this._h);
    this._stamp(this._lastX, this._lastY, local.x, local.y);
    this._lastX = local.x;
    this._lastY = local.y;
  }

  async pointerUp() {
    if (!this._painting || !this._layerId) return;
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = 0;
    }
    this._flush();
    const layerId = this._layerId;
    try {
      await this.commitStroke(layerId);
    } finally {
      this._painting = false;
      this._release();
      renderer.setLayerPreviewCanvas(layerId, null);
      this.afterStroke();
    }
  }

  afterStroke() {}

  cancel() {
    const layerId = this._layerId;
    if (!layerId) return;
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = 0;
    }
    this._painting = false;
    this._release();
    renderer.setLayerPreviewCanvas(layerId, null);
  }

  _release() {
    this._layerId = null;
    this._stroke = null;
    this._effective = null;
    this._preview = null;
    this._selectionClip = null;
    this._dirty = null;
    this.endSession();
  }
}

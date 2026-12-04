// @ts-check

import { addLayerCommand } from '../commands/layerCommands.js';
import { assets } from '../core/assets.js';
import { doc } from '../core/document.js';
import { history } from '../core/history.js';
import { createLayer } from '../core/layer.js';
import { setCustomOverlayDrawer } from '../render/overlays/brushCursor.js';
import { renderer } from '../render/renderer.js';
import { viewport } from '../render/viewport.js';
import { appStore } from '../state/store.js';
import { showToast } from '../ui/toast.js';
import { BaseTool } from './Tool.js';

export const ANNOTATION_COLORS = [
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#3b82f6',
  '#ffffff',
  '#111111',
];

/**
 * @typedef AnnotationItem
 * @property {string} id
 * @property {'freehand'|'polyline'|'rect'|'arrow'|'text'|'marker'} type
 * @property {string} color
 * @property {number} lineWidth
 * @property {Array<{x: number, y: number}>} [points]
 * @property {boolean} [closed]
 * @property {number} [x]
 * @property {number} [y]
 * @property {number} [w]
 * @property {number} [h]
 * @property {string} [text]
 * @property {number} [fontSize]
 * @property {number} [number]
 */

/**
 * Choose high-contrast text color for marker badges.
 * @param {string} hex
 * @returns {string}
 */
function contrastTextColor(hex) {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#ffffff';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return lum > 175 ? '#111111' : '#ffffff';
}

/**
 * Draw a single AnnotationItem onto a 2D context in document coordinates.
 * @param {CanvasRenderingContext2D} ctx
 * @param {AnnotationItem} item
 */
export function drawAnnotationItem(ctx, item) {
  ctx.save();
  ctx.strokeStyle = item.color;
  ctx.fillStyle = item.color;
  ctx.lineWidth = Math.max(1, item.lineWidth || 3);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (item.type === 'freehand' || item.type === 'polyline') {
    const pts = item.points || [];
    if (pts.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i += 1) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      if (item.closed) ctx.closePath();
      ctx.stroke();
    }
  } else if (item.type === 'rect') {
    ctx.strokeRect(item.x || 0, item.y || 0, item.w || 0, item.h || 0);
  } else if (item.type === 'arrow') {
    const pts = item.points || [];
    if (pts.length >= 2) {
      const a = pts[0];
      const b = pts[1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.5) {
        const lw = Math.max(2, item.lineWidth || 3);
        const headLen = Math.max(12, lw * 4.5);
        const angle = Math.atan2(dy, dx);
        const headDepth = headLen * Math.cos(Math.PI / 6);
        const shaftPullback = headDepth * 0.88;

        // Stop shaft inside the arrowhead base so the round lineCap never pokes past the sharp tip
        if (dist > shaftPullback) {
          const sx = b.x - Math.cos(angle) * shaftPullback;
          const sy = b.y - Math.sin(angle) * shaftPullback;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(sx, sy);
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(
          b.x - headLen * Math.cos(angle - Math.PI / 6),
          b.y - headLen * Math.sin(angle - Math.PI / 6)
        );
        ctx.lineTo(
          b.x - headLen * Math.cos(angle + Math.PI / 6),
          b.y - headLen * Math.sin(angle + Math.PI / 6)
        );
        ctx.closePath();
        ctx.fill();
      }
    }
  } else if (item.type === 'text') {
    const fontSize = Math.max(12, item.fontSize || 28);
    ctx.font = `600 ${fontSize}px "Segoe UI", "Microsoft YaHei UI", sans-serif`;
    ctx.textBaseline = 'top';
    const lines = String(item.text || '').split('\n');
    const lh = fontSize * 1.25;
    lines.forEach((line, idx) => {
      ctx.fillText(line, item.x || 0, (item.y || 0) + idx * lh);
    });
  } else if (item.type === 'marker') {
    const x = item.x || 0;
    const y = item.y || 0;
    const radius = Math.max(12, (item.fontSize || 20) * 0.72);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = Math.max(2, radius * 0.14);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.stroke();

    ctx.fillStyle = contrastTextColor(item.color);
    ctx.font = `700 ${Math.round(radius * 1.1)}px "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(item.number ?? 1), x, y + 0.5);
  }
  ctx.restore();
}

/**
 * Render an array of AnnotationItems into a doc-sized PNG AssetRecord.
 * @param {AnnotationItem[]} items
 * @returns {Promise<import('../types.js').AssetRecord|null>}
 */
async function rasterizeAnnotationItems(items) {
  const state = doc.getState();
  if (state.width <= 0 || state.height <= 0) return null;
  const canvas = document.createElement('canvas');
  canvas.width = state.width;
  canvas.height = state.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  for (const item of items) {
    drawAnnotationItem(ctx, item);
  }
  return assets.fromCanvas(canvas);
}

/**
 * Find the active annotation layer (or topmost existing unlocked annotation layer).
 * @returns {import('../types.js').Layer|null}
 */
export function findTargetAnnotationLayer() {
  const active = doc.getActiveLayer();
  if (active && active.kind === 'annotation' && !active.locked) return active;
  const layers = doc.getState().layers;
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    if (layers[i].kind === 'annotation' && !layers[i].locked) return layers[i];
  }
  return null;
}

/**
 * Append one AnnotationItem to the target annotation layer (creating one if needed) via undoable command.
 * @param {AnnotationItem} item
 * @param {string} [label]
 */
export async function appendAnnotationItem(item, label = '添加标注') {
  if (!doc.hasDocument()) return;
  const target = findTargetAnnotationLayer();

  if (!target) {
    const items = [item];
    const asset = await rasterizeAnnotationItems(items);
    if (!asset) return;
    const layer = createLayer({
      kind: 'annotation',
      name: '标注层',
      assetId: asset.id,
      locked: false,
      vector: { items },
    });
    await history.execute(addLayerCommand(layer));
    return;
  }

  const prevItems = Array.isArray(/** @type {any} */ (target.vector)?.items)
    ? /** @type {AnnotationItem[]} */ (/** @type {any} */ (target.vector).items).slice()
    : [];
  const nextItems = [...prevItems, item];
  const beforeAssetId = target.assetId;
  const nextAsset = await rasterizeAnnotationItems(nextItems);
  if (!nextAsset) return;
  const layerId = target.id;

  await history.execute({
    label,
    do() {
      doc.updateLayer(layerId, {
        assetId: nextAsset.id,
        vector: { items: nextItems },
      });
    },
    undo() {
      doc.updateLayer(layerId, {
        assetId: beforeAssetId,
        vector: { items: prevItems },
      });
    },
  });
}

/**
 * Update an existing text annotation item in-place (for double-click editing).
 * @param {string} layerId
 * @param {string} itemId
 * @param {string} nextText
 */
export async function updateAnnotationTextItem(layerId, itemId, nextText) {
  const layer = doc.getLayer(layerId);
  if (!layer || layer.kind !== 'annotation') return;
  const prevItems = Array.isArray(/** @type {any} */ (layer.vector)?.items)
    ? /** @type {AnnotationItem[]} */ (/** @type {any} */ (layer.vector).items).slice()
    : [];
  const nextItems = prevItems.map((it) =>
    it.id === itemId ? { ...it, text: nextText } : it
  );
  const beforeAssetId = layer.assetId;
  const nextAsset = await rasterizeAnnotationItems(nextItems);
  if (!nextAsset) return;

  await history.execute({
    label: '编辑标注文字',
    do() {
      doc.updateLayer(layerId, {
        assetId: nextAsset.id,
        vector: { items: nextItems },
      });
    },
    undo() {
      doc.updateLayer(layerId, {
        assetId: beforeAssetId,
        vector: { items: prevItems },
      });
    },
  });
}

/**
 * Export the current annotation layer as a standalone flattened raster layer (§8 "标注层可导出为图层预览").
 */
export async function exportAnnotationLayerAsRaster() {
  const layer = findTargetAnnotationLayer();
  if (!layer || !layer.assetId) {
    showToast('当前没有可导出的标注层', 'info');
    return;
  }
  const srcAsset = assets.get(layer.assetId);
  if (!srcAsset) return;

  const newAsset = await assets.loadFromDataUrl(srcAsset.dataUrl);
  const rasterLayer = createLayer({
    kind: 'raster',
    name: `${layer.name} 导出`,
    assetId: newAsset.id,
    transform: { ...layer.transform },
    locked: false,
  });
  await history.execute(addLayerCommand(rasterLayer));
  showToast(`已导出标注为独立图层「${rasterLayer.name}」`, 'success');
}

export class AnnotateBrushTool extends BaseTool {
  constructor() {
    super({
      id: 'annotateBrush',
      cursor: 'crosshair',
      hintText: '',
    });
    this._active = false;
    /** @type {'freehand'|'polyline'|'rect'|'arrow'} */
    this._strokeMode = 'freehand';
    /** @type {Array<{x: number, y: number}>} */
    this._points = [];
    /** @type {{x: number, y: number}|null} */
    this._cursor = null;
  }

  hint() {
    const m = appStore.getState().annotateMode;
    if (m === 'polyline') {
      return '标注折线：左击加点 · Ctrl+左击闭合 · 右击或 Enter 结束 · Backspace 退一点';
    }
    if (m === 'rect') return '标注矩形：按住拖动绘制矩形框';
    if (m === 'arrow') return '标注箭头：点击起点再点击终点（或按住拖动）绘制箭头';
    return '标注涂鸦：按住自由绘制';
  }

  isBusy() {
    return this._active;
  }

  deactivate() {
    this.cancel();
  }

  _syncOverlay() {
    if (!this._active || !this._points.length) {
      setCustomOverlayDrawer(null);
      return;
    }
    const mode = this._strokeMode;
    const pts = this._points.slice();
    const cur = this._cursor;
    const color = appStore.getState().annotateColor;
    const lineWidth = appStore.getState().annotateLineWidth;

    setCustomOverlayDrawer((ctx) => {
      if (mode === 'freehand' || mode === 'polyline') {
        const all = cur ? [...pts, cur] : pts;
        drawAnnotationItem(ctx, {
          id: 'preview',
          type: mode,
          color,
          lineWidth,
          points: all,
          closed: false,
        });
      } else if (mode === 'rect' && cur) {
        drawAnnotationItem(ctx, {
          id: 'preview',
          type: 'rect',
          color,
          lineWidth,
          x: Math.min(pts[0].x, cur.x),
          y: Math.min(pts[0].y, cur.y),
          w: Math.abs(cur.x - pts[0].x),
          h: Math.abs(cur.y - pts[0].y),
        });
      } else if (mode === 'arrow' && cur) {
        drawAnnotationItem(ctx, {
          id: 'preview',
          type: 'arrow',
          color,
          lineWidth,
          points: [pts[0], cur],
        });
      }
    });
  }

  /** @param {boolean} closed */
  _commitPolyline(closed) {
    const pts = this._points.slice();
    const color = appStore.getState().annotateColor;
    const lineWidth = appStore.getState().annotateLineWidth;
    this.cancel();
    if (pts.length < 2) return;
    void appendAnnotationItem(
      {
        id: `ann-${Date.now()}`,
        type: 'polyline',
        color,
        lineWidth,
        points: pts,
        closed,
      },
      closed ? '标注闭合折线' : '标注折线'
    );
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerDown(e) {
    if (!doc.hasDocument()) return;
    const mode = appStore.getState().annotateMode;

    if (mode === 'polyline') {
      if (e.button === 2) {
        if (this._active && this._points.length >= 2) this._commitPolyline(false);
        else this.cancel();
        return;
      }
      if (e.button !== 0) return;

      if (!this._active) {
        this._active = true;
        this._strokeMode = 'polyline';
        this._points = [{ x: e.x, y: e.y }];
        this._cursor = { x: e.x, y: e.y };
        this._syncOverlay();
        return;
      }

      const p0 = this._points[0];
      const distScreen = Math.hypot(e.x - p0.x, e.y - p0.y) * viewport.getState().zoom;
      if ((e.ctrlKey || distScreen <= 10) && this._points.length >= 3) {
        this._commitPolyline(true);
        return;
      }
      this._points.push({ x: e.x, y: e.y });
      this._cursor = { x: e.x, y: e.y };
      this._syncOverlay();
      return;
    }

    if (mode === 'arrow') {
      if (e.button !== 0) return;
      if (!this._active) {
        this._active = true;
        this._strokeMode = 'arrow';
        this._points = [{ x: e.x, y: e.y }];
        this._cursor = { x: e.x, y: e.y };
        this._syncOverlay();
        return;
      }
      // Second click finishes arrow
      const start = this._points[0];
      const color = appStore.getState().annotateColor;
      const lineWidth = appStore.getState().annotateLineWidth;
      this.cancel();
      if (Math.hypot(e.x - start.x, e.y - start.y) >= 4) {
        void appendAnnotationItem(
          {
            id: `ann-${Date.now()}`,
            type: 'arrow',
            color,
            lineWidth,
            points: [start, { x: e.x, y: e.y }],
          },
          '标注箭头'
        );
      }
      return;
    }

    // Freehand or Rect
    if (e.button !== 0) return;
    this._active = true;
    this._strokeMode = mode;
    this._points = [{ x: e.x, y: e.y }];
    this._cursor = { x: e.x, y: e.y };
    this._syncOverlay();
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerMove(e) {
    if (!this._active) return;
    if (this._strokeMode === 'freehand') {
      const last = this._points[this._points.length - 1];
      if (!last || Math.hypot(e.x - last.x, e.y - last.y) >= 2) {
        this._points.push({ x: e.x, y: e.y });
      }
      this._cursor = null;
      this._syncOverlay();
      return;
    }
    this._cursor = { x: e.x, y: e.y };
    this._syncOverlay();
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerUp(e) {
    if (!this._active) return;
    const color = appStore.getState().annotateColor;
    const lineWidth = appStore.getState().annotateLineWidth;

    if (this._strokeMode === 'freehand') {
      const pts = this._points.slice();
      this.cancel();
      if (pts.length >= 2) {
        void appendAnnotationItem(
          { id: `ann-${Date.now()}`, type: 'freehand', color, lineWidth, points: pts },
          '标注涂鸦'
        );
      }
      return;
    }

    if (this._strokeMode === 'rect') {
      const p0 = this._points[0];
      const x = Math.min(p0.x, e.x);
      const y = Math.min(p0.y, e.y);
      const w = Math.abs(e.x - p0.x);
      const h = Math.abs(e.y - p0.y);
      this.cancel();
      if (w >= 3 && h >= 3) {
        void appendAnnotationItem(
          { id: `ann-${Date.now()}`, type: 'rect', color, lineWidth, x, y, w, h },
          '标注矩形'
        );
      }
      return;
    }

    // Also allow drag-to-finish for arrow if user dragged >= 12px
    if (this._strokeMode === 'arrow') {
      const p0 = this._points[0];
      if (Math.hypot(e.x - p0.x, e.y - p0.y) >= 12) {
        this.cancel();
        void appendAnnotationItem(
          {
            id: `ann-${Date.now()}`,
            type: 'arrow',
            color,
            lineWidth,
            points: [p0, { x: e.x, y: e.y }],
          },
          '标注箭头'
        );
      }
    }
  }

  doubleClick() {
    if (this._active && this._strokeMode === 'polyline' && this._points.length >= 2) {
      this._commitPolyline(false);
    }
  }

  commit() {
    if (this._active && this._strokeMode === 'polyline' && this._points.length >= 2) {
      this._commitPolyline(false);
    }
  }

  cancel() {
    this._active = false;
    this._points = [];
    this._cursor = null;
    setCustomOverlayDrawer(null);
  }

  /**
   * @param {KeyboardEvent} e
   * @returns {boolean}
   */
  keyDown(e) {
    if (this._active && this._strokeMode === 'polyline' && e.key === 'Backspace') {
      e.preventDefault();
      if (this._points.length > 1) {
        this._points.pop();
        this._syncOverlay();
      } else {
        this.cancel();
      }
      return true;
    }
    return false;
  }
}

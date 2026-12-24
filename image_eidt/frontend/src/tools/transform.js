// @ts-check

import {
  buildCropLayerToContentCommand,
  setLayerTransformCommand,
} from '../commands/layerCommands.js';
import { extractSelectionLayerForTransform } from '../commands/selectionCommands.js';
import { assets } from '../core/assets.js';
import { doc } from '../core/document.js';
import { history } from '../core/history.js';
import { cloneTransform } from '../core/layer.js';
import { selection } from '../core/selection.js';
import { setCustomOverlayDrawer } from '../render/overlays/brushCursor.js';
import { renderer } from '../render/renderer.js';
import { viewport } from '../render/viewport.js';
import { showToast } from '../ui/toast.js';
import { BaseTool } from './Tool.js';
import { toolManager } from './toolManager.js';

/** @typedef {'nw'|'n'|'ne'|'e'|'se'|'s'|'sw'|'w'|'rot'|'move'} HandleKind */

/** @type {Set<() => void>} */
const draftListeners = new Set();

/** @type {TransformTool|null} */
let activeInstance = null;

/**
 * Compute rotated corner/midpoint handle coordinates in doc space for a transform.
 * @param {import('../types.js').LayerTransform} t
 * @param {number} assetW
 * @param {number} assetH
 * @param {number} zoom
 */
function computeTransformGeometry(t, assetW, assetH, zoom) {
  const w = assetW * t.scaleX;
  const h = assetH * t.scaleY;
  const rad = (t.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  /**
   * @param {number} lx
   * @param {number} ly
   */
  const toDoc = (lx, ly) => ({
    x: t.x + lx * cos - ly * sin,
    y: t.y + lx * sin + ly * cos,
  });

  const nw = toDoc(0, 0);
  const n = toDoc(w / 2, 0);
  const ne = toDoc(w, 0);
  const e = toDoc(w, h / 2);
  const se = toDoc(w, h);
  const s = toDoc(w / 2, h);
  const sw = toDoc(0, h);
  const wPt = toDoc(0, h / 2);
  const center = toDoc(w / 2, h / 2);
  const rotOffset = 26 / Math.max(0.05, zoom);
  const rot = toDoc(w / 2, -rotOffset);

  return { nw, n, ne, e, se, s, sw, w: wPt, center, rot, wPx: w, hPx: h };
}

/**
 * Keep the layer's visual center fixed when changing its angle.
 * @param {import('../types.js').LayerTransform} t
 * @param {number} assetW
 * @param {number} assetH
 * @param {number} nextAngle
 * @returns {import('../types.js').LayerTransform}
 */
function rotateAroundCenter(t, assetW, assetH, nextAngle) {
  const w = assetW * t.scaleX;
  const h = assetH * t.scaleY;
  const r0 = (t.angle * Math.PI) / 180;
  const cx = t.x + (w / 2) * Math.cos(r0) - (h / 2) * Math.sin(r0);
  const cy = t.y + (w / 2) * Math.sin(r0) + (h / 2) * Math.cos(r0);

  const r1 = (nextAngle * Math.PI) / 180;
  return {
    ...t,
    angle: Math.round(nextAngle * 10) / 10,
    x: Math.round((cx - (w / 2) * Math.cos(r1) + (h / 2) * Math.sin(r1)) * 10) / 10,
    y: Math.round((cy - (w / 2) * Math.sin(r1) - (h / 2) * Math.cos(r1)) * 10) / 10,
  };
}

export class TransformTool extends BaseTool {
  constructor() {
    super({
      id: 'transform',
      cursor: 'default',
      hintText: '拖角缩放 · Shift 等比 · 顶部手柄旋转 · 方向键 1px / Shift+方向键 10px · Enter 确认 · Esc 取消',
    });
    /** @type {string|null} */
    this._layerId = null;
    this._assetW = 0;
    this._assetH = 0;
    /** @type {import('../types.js').LayerTransform|null} */
    this._beforeTransform = null;
    /** @type {import('../types.js').LayerTransform|null} */
    this._draftTransform = null;
    /** @type {HandleKind|null} */
    this._dragKind = null;
    this._dragStartDocX = 0;
    this._dragStartDocY = 0;
    /** @type {import('../types.js').LayerTransform|null} */
    this._dragStartTransform = null;
    this._dragStartAngle = 0;
    this._dragCenter = { x: 0, y: 0 };
    this._syncCanvas = false;
  }

  enabled() {
    const layer = doc.getActiveLayer();
    if (!layer || !layer.assetId) return false;
    if (selection.hasSelection()) return true;
    return !layer.locked;
  }

  isBusy() {
    return Boolean(this._layerId);
  }

  activate() {
    activeInstance = this;
    this._syncCanvas = false;
    let layer = doc.getActiveLayer();
    if (!layer || !layer.assetId) {
      showToast('请先选中一个图片图层', 'info');
      toolManager.activate('move');
      return;
    }

    // If a selection is active, float the selected pixels into a new unlocked layer (PS-like non-destructive transform)
    if (selection.hasSelection()) {
      const extracted = extractSelectionLayerForTransform();
      if (!extracted) {
        toolManager.activate('move');
        return;
      }
      layer = extracted;
      showToast('已将选区提取为新图层并进入自由变换（Enter 确认，Esc 取消）', 'info');
    } else if (layer.locked) {
      showToast('当前图层已锁定，请解锁 🔒 后再自由变换', 'info');
      toolManager.activate('move');
      return;
    }
    const asset = assets.get(layer.assetId);
    if (!asset) return;

    this._layerId = layer.id;
    this._assetW = asset.width;
    this._assetH = asset.height;
    this._beforeTransform = cloneTransform(layer.transform);
    this._draftTransform = cloneTransform(layer.transform);

    setCustomOverlayDrawer((ctx, zoom) => this._drawOverlay(ctx, zoom));
    this._notifyDraft();
  }

  deactivate() {
    if (this._layerId && this._beforeTransform) {
      renderer.clearLayerPreview(this._layerId);
    }
    this._layerId = null;
    this._beforeTransform = null;
    this._draftTransform = null;
    this._dragKind = null;
    setCustomOverlayDrawer(null);
    activeInstance = null;
    this._notifyDraft();
  }

  _notifyDraft() {
    for (const fn of draftListeners) fn();
    renderer.requestRender();
  }

  /**
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} zoom
   */
  _drawOverlay(ctx, zoom) {
    if (!this._draftTransform) return;
    const invZoom = 1 / Math.max(0.05, zoom);
    const g = computeTransformGeometry(this._draftTransform, this._assetW, this._assetH, zoom);

    ctx.save();
    ctx.strokeStyle = '#3b82f6';
    ctx.lineWidth = 1.5 * invZoom;
    ctx.beginPath();
    ctx.moveTo(g.nw.x, g.nw.y);
    ctx.lineTo(g.ne.x, g.ne.y);
    ctx.lineTo(g.se.x, g.se.y);
    ctx.lineTo(g.sw.x, g.sw.y);
    ctx.closePath();
    ctx.stroke();

    // Rotation stem + lollipop handle
    ctx.beginPath();
    ctx.moveTo(g.n.x, g.n.y);
    ctx.lineTo(g.rot.x, g.rot.y);
    ctx.stroke();

    const hs = 4.5 * invZoom;
    const handles = [g.nw, g.n, g.ne, g.e, g.se, g.s, g.sw, g.w];
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 1.5 * invZoom;
    for (const pt of handles) {
      ctx.fillRect(pt.x - hs, pt.y - hs, hs * 2, hs * 2);
      ctx.strokeRect(pt.x - hs, pt.y - hs, hs * 2, hs * 2);
    }

    ctx.beginPath();
    ctx.arc(g.rot.x, g.rot.y, 5 * invZoom, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Hit-test transform handles in document coordinates.
   * @param {number} docX
   * @param {number} docY
   * @returns {HandleKind|null}
   */
  _hitTest(docX, docY) {
    if (!this._draftTransform) return null;
    const zoom = viewport.getState().zoom;
    const g = computeTransformGeometry(this._draftTransform, this._assetW, this._assetH, zoom);
    const tol = 10 / Math.max(0.05, zoom);

    /** @type {Array<[HandleKind, {x: number, y: number}]>} */
    const pts = [
      ['rot', g.rot],
      ['nw', g.nw],
      ['ne', g.ne],
      ['se', g.se],
      ['sw', g.sw],
      ['n', g.n],
      ['e', g.e],
      ['s', g.s],
      ['w', g.w],
    ];
    for (const [kind, pt] of pts) {
      if (Math.hypot(docX - pt.x, docY - pt.y) <= tol) return kind;
    }

    // Check inside rotated rectangle
    const t = this._draftTransform;
    const dx = docX - t.x;
    const dy = docY - t.y;
    const rad = (-t.angle * Math.PI) / 180;
    const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
    if (lx >= 0 && lx <= g.wPx && ly >= 0 && ly <= g.hPx) {
      return 'move';
    }
    return 'rot';
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerDown(e) {
    if (e.button !== 0 || !this._draftTransform) return;
    const kind = this._hitTest(e.x, e.y);
    if (!kind) return;

    this._dragKind = kind;
    this._dragStartDocX = e.x;
    this._dragStartDocY = e.y;
    this._dragStartTransform = cloneTransform(this._draftTransform);
    const g = computeTransformGeometry(
      this._draftTransform,
      this._assetW,
      this._assetH,
      viewport.getState().zoom
    );
    this._dragCenter = g.center;
    this._dragStartAngle = Math.atan2(e.y - g.center.y, e.x - g.center.x);
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerMove(e) {
    if (!this._draftTransform) return;
    if (!this._dragKind || !this._dragStartTransform) {
      const hover = this._hitTest(e.x, e.y);
      renderer.setCursor(
        hover === 'move' ? 'move' : hover === 'rot' ? 'grab' : hover ? 'nwse-resize' : 'default'
      );
      return;
    }

    const start = this._dragStartTransform;
    const kind = this._dragKind;

    if (kind === 'move') {
      const next = {
        ...start,
        x: Math.round(start.x + (e.x - this._dragStartDocX)),
        y: Math.round(start.y + (e.y - this._dragStartDocY)),
      };
      this.applyDraft(next);
      return;
    }

    if (kind === 'rot') {
      const curAngle = Math.atan2(e.y - this._dragCenter.y, e.x - this._dragCenter.x);
      let deltaDeg = ((curAngle - this._dragStartAngle) * 180) / Math.PI;
      let nextAngle = start.angle + deltaDeg;
      if (e.shiftKey) nextAngle = Math.round(nextAngle / 15) * 15;
      const next = rotateAroundCenter(start, this._assetW, this._assetH, nextAngle);
      this.applyDraft(next);
      return;
    }

    // Scale handle: compute delta in start's unrotated local frame
    const rad = (-start.angle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dxWorld = e.x - this._dragStartDocX;
    const dyWorld = e.y - this._dragStartDocY;
    const dx = dxWorld * cos - dyWorld * sin;
    const dy = dxWorld * sin + dyWorld * cos;

    const startW = this._assetW * start.scaleX;
    const startH = this._assetH * start.scaleY;
    let newW = startW;
    let newH = startH;
    let shiftLocalX = 0;
    let shiftLocalY = 0;

    const hasW = kind.includes('w');
    const hasE = kind.includes('e');
    const hasN = kind.includes('n');
    const hasS = kind.includes('s');

    if (hasE) newW = Math.max(8, startW + dx);
    if (hasW) {
      newW = Math.max(8, startW - dx);
      shiftLocalX = startW - newW;
    }
    if (hasS) newH = Math.max(8, startH + dy);
    if (hasN) {
      newH = Math.max(8, startH - dy);
      shiftLocalY = startH - newH;
    }

    // Shift keeps aspect ratio on corner handles
    if (e.shiftKey && (hasW || hasE) && (hasN || hasS)) {
      const ratio = startW / Math.max(1, startH);
      if (Math.abs(newW - startW) >= Math.abs(newH - startH)) {
        const adjH = Math.max(8, newW / ratio);
        if (hasN) shiftLocalY = startH - adjH;
        newH = adjH;
      } else {
        const adjW = Math.max(8, newH * ratio);
        if (hasW) shiftLocalX = startW - adjW;
        newW = adjW;
      }
    }

    const fwdRad = (start.angle * Math.PI) / 180;
    const fCos = Math.cos(fwdRad);
    const fSin = Math.sin(fwdRad);
    const next = {
      ...start,
      x: Math.round((start.x + shiftLocalX * fCos - shiftLocalY * fSin) * 10) / 10,
      y: Math.round((start.y + shiftLocalX * fSin + shiftLocalY * fCos) * 10) / 10,
      scaleX: newW / this._assetW,
      scaleY: newH / this._assetH,
    };
    this.applyDraft(next);
  }

  pointerUp() {
    this._dragKind = null;
    this._dragStartTransform = null;
  }

  /**
   * @param {KeyboardEvent} e
   * @returns {boolean}
   */
  keyDown(e) {
    if (!this._draftTransform || !this._layerId) return false;
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const step = e.shiftKey ? 10 : 1;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else return false;

    e.preventDefault();
    if (this._dragKind) return true;
    this.applyDraft({
      ...this._draftTransform,
      x: Math.round((this._draftTransform.x + dx) * 10) / 10,
      y: Math.round((this._draftTransform.y + dy) * 10) / 10,
    });
    return true;
  }

  /** @param {import('../types.js').LayerTransform} next */
  applyDraft(next) {
    if (!this._layerId) return;
    this._draftTransform = cloneTransform(next);
    renderer.setLayerPreviewTransform(this._layerId, this._draftTransform);
    this._notifyDraft();
  }

  commit() {
    if (!this._layerId || !this._beforeTransform || !this._draftTransform) {
      toolManager.activate('move');
      return;
    }
    const layerId = this._layerId;
    const before = cloneTransform(this._beforeTransform);
    const after = cloneTransform(this._draftTransform);
    // Clear draft before deactivate so deactivate doesn't overwrite preview awkwardly
    this._beforeTransform = null;
    toolManager.activate('move');
    const cmd = setLayerTransformCommand(layerId, before, after, '自由变换');
    if (cmd) {
      void history.execute(
        this._syncCanvas
          ? createCanvasSyncTransformCommand(cmd, layerId, after, this._assetW, this._assetH)
          : cmd
      );
    }
  }

  cancel() {
    if (this._layerId && this._beforeTransform) {
      renderer.clearLayerPreview(this._layerId);
    }
    toolManager.activate('move');
  }

  getDraftInfo() {
    if (!this._draftTransform || !this._layerId) return null;
    return {
      layerId: this._layerId,
      assetW: this._assetW,
      assetH: this._assetH,
      transform: cloneTransform(this._draftTransform),
    };
  }

  /** @param {boolean} enabled */
  setSyncCanvas(enabled) {
    this._syncCanvas = enabled;
  }
}

/**
 * Keep the transformed layer inside a canvas sized to its rotated bounds.
 * The offset is applied to every layer so their relative positions stay fixed.
 * @param {import('../types.js').Command} transformCommand
 * @param {string} layerId
 * @param {import('../types.js').LayerTransform} after
 * @param {number} assetW
 * @param {number} assetH
 * @returns {import('../types.js').Command}
 */
function createCanvasSyncTransformCommand(transformCommand, layerId, after, assetW, assetH) {
  const state = doc.getState();
  const positions = state.layers.map((layer) => ({
    id: layer.id,
    x: layer.transform.x,
    y: layer.transform.y,
  }));
  const rad = (after.angle * Math.PI) / 180;
  const width = assetW * after.scaleX;
  const height = assetH * after.scaleY;
  const corners = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ].map(([x, y]) => ({
    x: snapNearInteger(after.x + x * Math.cos(rad) - y * Math.sin(rad)),
    y: snapNearInteger(after.y + x * Math.sin(rad) + y * Math.cos(rad)),
  }));
  const minX = Math.min(...corners.map((point) => point.x));
  const minY = Math.min(...corners.map((point) => point.y));
  const maxX = Math.max(...corners.map((point) => point.x));
  const maxY = Math.max(...corners.map((point) => point.y));
  const offsetX = -Math.floor(minX);
  const offsetY = -Math.floor(minY);
  const beforeSize = { width: state.width, height: state.height };
  const afterSize = {
    width: Math.max(1, Math.ceil(maxX) + offsetX),
    height: Math.max(1, Math.ceil(maxY) + offsetY),
  };

  return {
    label: '自由变换并同步画布',
    do() {
      transformCommand.do();
      for (const position of positions) {
        const layer = doc.getLayer(position.id);
        if (!layer) continue;
        const isTarget = position.id === layerId;
        doc.updateLayer(position.id, {
          transform: {
            ...layer.transform,
            x: (isTarget ? after.x : position.x) + offsetX,
            y: (isTarget ? after.y : position.y) + offsetY,
          },
        });
      }
      doc.setMainLayer(state.mainLayerId, afterSize);
      viewport.fitToScreen();
    },
    undo() {
      transformCommand.undo();
      for (const position of positions) {
        const layer = doc.getLayer(position.id);
        if (layer) {
          doc.updateLayer(position.id, {
            transform: { ...layer.transform, x: position.x, y: position.y },
          });
        }
      }
      doc.setMainLayer(state.mainLayerId, beforeSize);
      viewport.fitToScreen();
    },
  };
}

/** @param {number} value */
function snapNearInteger(value) {
  const nearest = Math.round(value);
  return Math.abs(value - nearest) < 1e-9 ? nearest : value;
}

export const transformActions = {
  /** @param {() => void} cb */
  subscribe(cb) {
    draftListeners.add(cb);
    return () => draftListeners.delete(cb);
  },

  getInfo() {
    return activeInstance?.getDraftInfo() ?? null;
  },

  /** @param {boolean} enabled */
  setSyncCanvas(enabled) {
    activeInstance?.setSyncCanvas(enabled);
  },

  /** @param {Partial<{x: number, y: number, w: number, h: number, angle: number}>} patch */
  updateNumeric(patch) {
    const info = activeInstance?.getDraftInfo();
    if (!info || !activeInstance) return;
    let next = cloneTransform(info.transform);
    if (typeof patch.x === 'number' && !Number.isNaN(patch.x)) next.x = patch.x;
    if (typeof patch.y === 'number' && !Number.isNaN(patch.y)) next.y = patch.y;
    if (typeof patch.w === 'number' && patch.w >= 4) next.scaleX = patch.w / info.assetW;
    if (typeof patch.h === 'number' && patch.h >= 4) next.scaleY = patch.h / info.assetH;
    if (typeof patch.angle === 'number' && !Number.isNaN(patch.angle)) {
      next = rotateAroundCenter(next, info.assetW, info.assetH, patch.angle);
    }
    activeInstance.applyDraft(next);
  },

  /** @param {'x'|'y'} axis */
  flip(axis) {
    const info = activeInstance?.getDraftInfo();
    if (!info || !activeInstance) return;
    const next = cloneTransform(info.transform);
    if (axis === 'x') next.flipX = !next.flipX;
    else next.flipY = !next.flipY;
    activeInstance.applyDraft(next);
  },

  /** @param {number} deltaDeg */
  rotateBy(deltaDeg) {
    const info = activeInstance?.getDraftInfo();
    if (!info || !activeInstance) return;
    const next = rotateAroundCenter(
      info.transform,
      info.assetW,
      info.assetH,
      info.transform.angle + deltaDeg
    );
    activeInstance.applyDraft(next);
  },

  async cropToContent() {
    const layer = doc.getActiveLayer();
    if (!layer) return;
    if (layer.locked) {
      showToast('当前图层已锁定，请解锁 🔒 后再裁到内容', 'info');
      return;
    }
    // Commit pending transform first if active
    if (activeInstance?.isBusy()) {
      activeInstance.commit();
    }
    const cmd = await buildCropLayerToContentCommand(layer.id);
    if (!cmd) {
      showToast('当前图层已紧贴非透明内容，无需裁剪', 'info');
      return;
    }
    await history.execute(cmd);
    showToast('已将图层裁切到非透明内容边界', 'success');
  },

  commit() {
    activeInstance?.commit();
  },

  cancel() {
    activeInstance?.cancel();
  },
};

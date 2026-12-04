// @ts-check

import {
  clearSelectionCommand,
  executeSelectionMutation,
} from '../commands/selectionCommands.js';
import { doc } from '../core/document.js';
import { selection } from '../core/selection.js';
import { setLassoPreview } from '../render/overlays/brushCursor.js';
import { viewport } from '../render/viewport.js';
import { appStore } from '../state/store.js';
import { BaseTool } from './Tool.js';

/**
 * @param {import('../types.js').ToolPointerEvent} e
 * @returns {'replace'|'add'|'subtract'}
 */
function resolveOp(e) {
  if (e.shiftKey) return 'add';
  if (e.altKey) return 'subtract';
  return appStore.getState().selectionOp;
}

export class LassoTool extends BaseTool {
  constructor() {
    super({
      id: 'lasso',
      cursor: 'crosshair',
      hintText: '',
    });
    this._active = false;
    /** @type {'freehand'|'polygon'} */
    this._strokeMode = 'freehand';
    /** @type {'replace'|'add'|'subtract'} */
    this._op = 'replace';
    /** @type {Array<{x: number, y: number}>} */
    this._points = [];
    /** @type {{x: number, y: number}|null} */
    this._cursor = null;
  }

  hint() {
    return appStore.getState().lassoMode === 'polygon'
      ? '多边形套索：左击加点 · 双击 / Ctrl+左击 / 右击闭合 · Backspace 退一点 · Shift+L 切自由套索'
      : '自由套索：按住拖动圈选 · Shift 加选 · Alt 减选 · Shift+L 切多边形套索';
  }

  isBusy() {
    return this._active;
  }

  deactivate() {
    this.cancel();
  }

  _finishPolygon() {
    const pts = this._points.slice();
    const op = this._op;
    const strokeMode = this._strokeMode;
    this.cancel();
    if (pts.length < 3) {
      if (strokeMode === 'freehand' && op === 'replace' && selection.hasSelection()) {
        void clearSelectionCommand();
      }
      return;
    }
    const feather = appStore.getState().selectionFeather;
    void executeSelectionMutation(
      strokeMode === 'polygon' ? '多边形套索选区' : '自由套索选区',
      () => selection.applyPolygon(pts, op, feather)
    );
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerDown(e) {
    if (!doc.hasDocument()) return;
    const mode = appStore.getState().lassoMode;

    if (mode === 'polygon') {
      if (e.button === 2) {
        if (this._active && this._points.length >= 3) {
          this._finishPolygon();
        } else {
          this.cancel();
        }
        return;
      }
      if (e.button !== 0) return;

      if (!this._active) {
        this._active = true;
        this._strokeMode = 'polygon';
        this._op = resolveOp(e);
        this._points = [{ x: e.x, y: e.y }];
        this._cursor = { x: e.x, y: e.y };
        setLassoPreview({ points: this._points, cursor: this._cursor, closed: false });
        return;
      }

      // Close if Ctrl+click or clicking close to first point
      const p0 = this._points[0];
      const distScreen = Math.hypot(e.x - p0.x, e.y - p0.y) * viewport.getState().zoom;
      if ((e.ctrlKey || distScreen <= 10) && this._points.length >= 3) {
        this._finishPolygon();
        return;
      }

      this._points.push({ x: e.x, y: e.y });
      this._cursor = { x: e.x, y: e.y };
      setLassoPreview({ points: this._points, cursor: this._cursor, closed: false });
      return;
    }

    // Freehand lasso
    if (e.button !== 0) return;
    this._active = true;
    this._strokeMode = 'freehand';
    this._op = resolveOp(e);
    this._points = [{ x: e.x, y: e.y }];
    this._cursor = null;
    setLassoPreview({ points: this._points, cursor: null, closed: false });
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerMove(e) {
    if (!this._active) return;
    if (this._strokeMode === 'polygon') {
      this._cursor = { x: e.x, y: e.y };
      setLassoPreview({ points: this._points, cursor: this._cursor, closed: false });
      return;
    }
    const last = this._points[this._points.length - 1];
    if (!last || Math.hypot(e.x - last.x, e.y - last.y) >= 2) {
      this._points.push({ x: e.x, y: e.y });
      setLassoPreview({ points: this._points, cursor: null, closed: false });
    }
  }

  pointerUp() {
    if (!this._active) return;
    if (this._strokeMode === 'freehand') {
      this._finishPolygon();
    }
  }

  doubleClick() {
    if (this._active && this._strokeMode === 'polygon' && this._points.length >= 3) {
      this._finishPolygon();
    }
  }

  commit() {
    if (this._active && this._points.length >= 3) {
      this._finishPolygon();
    }
  }

  cancel() {
    this._active = false;
    this._points = [];
    this._cursor = null;
    setLassoPreview(null);
  }

  /**
   * @param {KeyboardEvent} e
   * @returns {boolean}
   */
  keyDown(e) {
    if (this._active && this._strokeMode === 'polygon' && e.key === 'Backspace') {
      e.preventDefault();
      if (this._points.length > 1) {
        this._points.pop();
        setLassoPreview({ points: this._points, cursor: this._cursor, closed: false });
      } else {
        this.cancel();
      }
      return true;
    }
    return false;
  }
}

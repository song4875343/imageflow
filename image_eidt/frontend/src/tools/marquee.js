// @ts-check

import {
  clearSelectionCommand,
  executeSelectionMutation,
} from '../commands/selectionCommands.js';
import { doc } from '../core/document.js';
import { selection } from '../core/selection.js';
import { setMarqueePreview } from '../render/overlays/brushCursor.js';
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

export class MarqueeTool extends BaseTool {
  constructor() {
    super({
      id: 'marquee',
      label: '矩形选框',
      key: 'M',
      icon: 'marquee',
      cursor: 'crosshair',
      hintText: '拖动框选 · Shift 加选 · Alt 减选 · Esc 取消',
    });
    this._dragging = false;
    this._startX = 0;
    this._startY = 0;
    /** @type {'replace'|'add'|'subtract'} */
    this._op = 'replace';
    /** @type {{x: number, y: number, w: number, h: number}|null} */
    this._rect = null;
  }

  isBusy() {
    return this._dragging;
  }

  deactivate() {
    this.cancel();
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerDown(e) {
    if (e.button !== 0 || !doc.hasDocument()) return;
    this._dragging = true;
    this._startX = e.x;
    this._startY = e.y;
    this._op = resolveOp(e);
    this._rect = { x: e.x, y: e.y, w: 0, h: 0 };
    setMarqueePreview(this._rect);
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerMove(e) {
    if (!this._dragging) return;
    const x = Math.min(this._startX, e.x);
    const y = Math.min(this._startY, e.y);
    const w = Math.abs(e.x - this._startX);
    const h = Math.abs(e.y - this._startY);
    this._rect = { x, y, w, h };
    setMarqueePreview(this._rect);
  }

  pointerUp() {
    if (!this._dragging) return;
    const rect = this._rect;
    const op = this._op;
    this._dragging = false;
    this._rect = null;
    setMarqueePreview(null);

    if (!rect || rect.w < 2 || rect.h < 2) {
      if (op === 'replace' && selection.hasSelection()) {
        void clearSelectionCommand();
      }
      return;
    }

    const feather = appStore.getState().selectionFeather;
    void executeSelectionMutation('矩形选框', () => {
      selection.applyRect(rect, op, feather);
    });
  }

  cancel() {
    this._dragging = false;
    this._rect = null;
    setMarqueePreview(null);
  }
}

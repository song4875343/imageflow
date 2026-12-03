// @ts-check

import { renderer } from '../render/renderer.js';
import { viewport } from '../render/viewport.js';
import { BaseTool } from './Tool.js';

export class HandTool extends BaseTool {
  constructor() {
    super({
      id: 'hand',
      label: '抓手',
      key: 'H',
      icon: 'hand',
      cursor: 'grab',
      hintText: '拖动平移画布 · 滚轮缩放',
    });
    this._dragging = false;
    this._lastX = 0;
    this._lastY = 0;
  }

  isBusy() {
    return this._dragging;
  }

  deactivate() {
    this._dragging = false;
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerDown(e) {
    this._dragging = true;
    this._lastX = e.screenX;
    this._lastY = e.screenY;
    renderer.setCursor('grabbing');
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerMove(e) {
    if (!this._dragging) return;
    const dx = e.screenX - this._lastX;
    const dy = e.screenY - this._lastY;
    this._lastX = e.screenX;
    this._lastY = e.screenY;
    viewport.panBy(dx, dy);
  }

  pointerUp() {
    if (!this._dragging) return;
    this._dragging = false;
    renderer.setCursor('grab');
  }

  cancel() {
    this._dragging = false;
    renderer.setCursor('grab');
  }
}

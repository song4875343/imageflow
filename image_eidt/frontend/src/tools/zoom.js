// @ts-check

import { viewport } from '../render/viewport.js';
import { BaseTool } from './Tool.js';

export class ZoomTool extends BaseTool {
  constructor() {
    super({
      id: 'zoom',
      label: '缩放',
      key: 'Z',
      icon: 'zoom',
      cursor: 'zoom-in',
      hintText: '点击放大 · Alt+点击缩小 · 滚轮缩放 · Ctrl+0 适应屏幕',
    });
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerDown(e) {
    const factor = e.altKey ? 1 / 1.25 : 1.25;
    viewport.zoomBy(factor, e.screenX, e.screenY);
  }
}

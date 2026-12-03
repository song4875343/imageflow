// @ts-check

import { doc } from '../core/document.js';
import { appStore } from '../state/store.js';
import { BaseTool } from './Tool.js';
import { appendAnnotationItem } from './annotateBrush.js';

export class MarkerTool extends BaseTool {
  constructor() {
    super({
      id: 'marker',
      label: '标记点',
      key: 'P',
      icon: 'marker',
      cursor: 'crosshair',
      hintText: '点击画布放置编号标记点 · 选项栏可切换颜色或重置编号',
    });
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerDown(e) {
    if (e.button !== 0 || !doc.hasDocument()) return;
    const state = appStore.getState();
    const num = state.markerNextNumber;
    appStore.setState({ markerNextNumber: num + 1 });

    void appendAnnotationItem(
      {
        id: `mk-${Date.now()}`,
        type: 'marker',
        color: state.annotateColor,
        lineWidth: 2,
        x: Math.round(e.x),
        y: Math.round(e.y),
        number: num,
        fontSize: state.textFontSize,
      },
      `放置标记点 #${num}`
    );
  }
}

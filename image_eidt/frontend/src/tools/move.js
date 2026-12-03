// @ts-check

import { setLayerTransformCommand } from '../commands/layerCommands.js';
import { doc } from '../core/document.js';
import { history } from '../core/history.js';
import { cloneTransform } from '../core/layer.js';
import { renderer } from '../render/renderer.js';
import { appStore } from '../state/store.js';
import { showToast } from '../ui/toast.js';
import { BaseTool } from './Tool.js';

export class MoveTool extends BaseTool {
  constructor() {
    super({
      id: 'move',
      label: '移动',
      key: 'V',
      icon: 'move',
      cursor: 'default',
      hintText: '拖动移动 · 方向键 1px · Shift+方向键 10px',
    });
    this._dragging = false;
    /** @type {string|null} */
    this._layerId = null;
    this._startDocX = 0;
    this._startDocY = 0;
    /** @type {import('../types.js').LayerTransform|null} */
    this._startTransform = null;
    /** @type {import('../types.js').LayerTransform|null} */
    this._currentTransform = null;
  }

  isBusy() {
    return this._dragging;
  }

  deactivate() {
    this.cancel();
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerDown(e) {
    if (!doc.hasDocument()) return;

    let target = doc.getActiveLayer();
    if (appStore.getState().autoSelectLayer) {
      const hit = renderer.hitTestLayer(e.x, e.y, { ignoreLocked: true });
      if (hit) {
        doc.selectLayer(hit.id);
        target = hit;
      }
    }

    if (!target) return;
    if (!target.visible) {
      showToast('当前图层已隐藏，无法移动', 'info');
      return;
    }
    if (target.locked) {
      showToast('当前图层已锁定，请在图层面板点击 🔒 解锁后再移动', 'info');
      return;
    }

    this._dragging = true;
    this._layerId = target.id;
    this._startDocX = e.x;
    this._startDocY = e.y;
    this._startTransform = cloneTransform(target.transform);
    this._currentTransform = cloneTransform(target.transform);
    renderer.setCursor('move');
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerMove(e) {
    if (!this._dragging || !this._layerId || !this._startTransform) return;
    let dx = e.x - this._startDocX;
    let dy = e.y - this._startDocY;
    if (e.shiftKey) {
      if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    this._currentTransform = {
      ...this._startTransform,
      x: Math.round(this._startTransform.x + dx),
      y: Math.round(this._startTransform.y + dy),
    };
    renderer.setLayerPreviewTransform(this._layerId, this._currentTransform);
  }

  pointerUp() {
    if (!this._dragging || !this._layerId || !this._startTransform || !this._currentTransform) {
      this._dragging = false;
      return;
    }
    const layerId = this._layerId;
    const before = this._startTransform;
    const after = this._currentTransform;

    this._dragging = false;
    this._layerId = null;
    this._startTransform = null;
    this._currentTransform = null;
    renderer.setCursor('default');

    const cmd = setLayerTransformCommand(layerId, before, after);
    if (cmd) {
      void history.execute(cmd);
    } else {
      renderer.clearLayerPreview(layerId);
    }
  }

  cancel() {
    if (this._dragging && this._layerId) {
      renderer.clearLayerPreview(this._layerId);
    }
    this._dragging = false;
    this._layerId = null;
    this._startTransform = null;
    this._currentTransform = null;
    renderer.setCursor('default');
  }

  /**
   * @param {KeyboardEvent} e
   * @returns {boolean}
   */
  keyDown(e) {
    if (!doc.hasDocument()) return false;
    const step = e.shiftKey ? 10 : 1;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else return false;

    const layer = doc.getActiveLayer();
    if (!layer) return false;
    if (layer.locked) {
      showToast('当前图层已锁定，无法微移', 'info');
      return true;
    }
    e.preventDefault();
    const before = cloneTransform(layer.transform);
    const after = { ...before, x: Math.round(before.x + dx), y: Math.round(before.y + dy) };
    const cmd = setLayerTransformCommand(layer.id, before, after, `微移图层「${layer.name}」`);
    if (cmd) void history.execute(cmd);
    return true;
  }
}

/**
 * Align the active unlocked layer relative to the document canvas.
 * @param {'left'|'centerX'|'right'|'top'|'centerY'|'bottom'} edge
 */
export function alignActiveLayer(edge) {
  const state = doc.getState();
  const layer = doc.getActiveLayer();
  if (!layer || !doc.hasDocument()) return;
  if (layer.locked) {
    showToast('当前图层已锁定，请解锁后再对齐', 'info');
    return;
  }
  const bounds = renderer.getLayerBounds(layer.id);
  if (!bounds) return;

  let dx = 0;
  let dy = 0;
  if (edge === 'left') dx = -bounds.x;
  else if (edge === 'centerX') dx = (state.width - bounds.w) / 2 - bounds.x;
  else if (edge === 'right') dx = state.width - bounds.w - bounds.x;
  else if (edge === 'top') dy = -bounds.y;
  else if (edge === 'centerY') dy = (state.height - bounds.h) / 2 - bounds.y;
  else if (edge === 'bottom') dy = state.height - bounds.h - bounds.y;

  const before = cloneTransform(layer.transform);
  const after = {
    ...before,
    x: Math.round(before.x + dx),
    y: Math.round(before.y + dy),
  };
  const cmd = setLayerTransformCommand(layer.id, before, after, `对齐图层「${layer.name}」`);
  if (cmd) void history.execute(cmd);
}

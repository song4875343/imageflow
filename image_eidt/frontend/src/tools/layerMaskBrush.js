// @ts-check

import { replaceLayerMaskCommand } from '../commands/layerCommands.js';
import { assets } from '../core/assets.js';
import {
  buildLayerLocalSelectionMask,
  stampBrushLine,
} from '../core/brushEngine.js';
import { doc } from '../core/document.js';
import { history } from '../core/history.js';
import { docToLayerLocal } from '../core/layer.js';
import { composeImageWithMask } from '../core/raster.js';
import { setBrushCursor } from '../render/overlays/brushCursor.js';
import { renderer } from '../render/renderer.js';
import { appStore } from '../state/store.js';
import { showToast } from '../ui/toast.js';
import { BaseTool } from './Tool.js';

export class LayerMaskBrushTool extends BaseTool {
  constructor() {
    super({
      id: 'layerMaskBrush',
      label: '图层蒙版画笔',
      key: 'Q',
      icon: 'layerMaskBrush',
      cursor: 'none',
      hintText: '',
    });
    this._painting = false;
    /** @type {string|null} */
    this._layerId = null;
    /** @type {string|null} */
    this._beforeMaskId = null;
    this._assetW = 0;
    this._assetH = 0;
    this._lastLocalX = 0;
    this._lastLocalY = 0;
    /** @type {HTMLImageElement|null} */
    this._layerImage = null;
    /** @type {HTMLCanvasElement|null} */
    this._baseMaskCanvas = null;
    /** @type {HTMLCanvasElement|null} */
    this._strokeCanvas = null;
    /** @type {HTMLCanvasElement|null} */
    this._workMaskCanvas = null;
    /** @type {HTMLCanvasElement|null} */
    this._previewCanvas = null;
    /** @type {HTMLCanvasElement|null} */
    this._selectionClip = null;
  }

  hint() {
    const mode = appStore.getState().maskBrushMode;
    return `图层蒙版（当前：${mode === 'hide' ? '黑色隐藏' : '白色恢复'}）· 按 X 切换黑白 · [ / ] 调笔宽`;
  }

  isBusy() {
    return this._painting;
  }

  deactivate() {
    this.cancel();
    setBrushCursor(null);
  }

  _updatePreview() {
    if (
      !this._baseMaskCanvas ||
      !this._strokeCanvas ||
      !this._workMaskCanvas ||
      !this._previewCanvas ||
      !this._layerImage
    ) {
      return;
    }

    const w = this._assetW;
    const h = this._assetH;
    const { opacity } = appStore.getState().maskBrush;
    const mode = appStore.getState().maskBrushMode;

    const strokeMask = document.createElement('canvas');
    strokeMask.width = w;
    strokeMask.height = h;
    const smCtx = strokeMask.getContext('2d');
    if (!smCtx) return;
    smCtx.globalAlpha = opacity;
    smCtx.drawImage(this._strokeCanvas, 0, 0);
    if (this._selectionClip) {
      smCtx.globalAlpha = 1;
      smCtx.globalCompositeOperation = 'destination-in';
      smCtx.drawImage(this._selectionClip, 0, 0);
    }

    const wctx = this._workMaskCanvas.getContext('2d');
    if (!wctx) return;
    wctx.clearRect(0, 0, w, h);
    wctx.globalCompositeOperation = 'source-over';
    wctx.drawImage(this._baseMaskCanvas, 0, 0);
    wctx.globalCompositeOperation = mode === 'hide' ? 'destination-out' : 'source-over';
    wctx.drawImage(strokeMask, 0, 0);
    wctx.globalCompositeOperation = 'source-over';

    const pctx = this._previewCanvas.getContext('2d');
    if (pctx) {
      pctx.clearRect(0, 0, w, h);
      const composed = composeImageWithMask(this._layerImage, this._workMaskCanvas);
      pctx.drawImage(composed, 0, 0);
    }
    renderer.requestRender();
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
      showToast('当前图层已锁定，请解锁 🔒 后再编辑图层蒙版', 'info');
      return;
    }
    const asset = assets.get(layer.assetId);
    if (!asset) return;

    const w = asset.width;
    const h = asset.height;

    const baseMask = document.createElement('canvas');
    baseMask.width = w;
    baseMask.height = h;
    const bmCtx = baseMask.getContext('2d');
    if (bmCtx) {
      const existingMask = layer.maskAssetId ? assets.get(layer.maskAssetId) : null;
      if (existingMask) {
        bmCtx.drawImage(existingMask.image, 0, 0, w, h);
      } else {
        bmCtx.fillStyle = '#ffffff';
        bmCtx.fillRect(0, 0, w, h);
      }
    }

    const stroke = document.createElement('canvas');
    stroke.width = w;
    stroke.height = h;

    const workMask = document.createElement('canvas');
    workMask.width = w;
    workMask.height = h;

    const preview = document.createElement('canvas');
    preview.width = w;
    preview.height = h;

    this._painting = true;
    this._layerId = layer.id;
    this._beforeMaskId = layer.maskAssetId;
    this._assetW = w;
    this._assetH = h;
    this._layerImage = asset.image;
    this._baseMaskCanvas = baseMask;
    this._strokeCanvas = stroke;
    this._workMaskCanvas = workMask;
    this._previewCanvas = preview;
    this._selectionClip = buildLayerLocalSelectionMask(layer, w, h);

    renderer.setLayerPreviewCanvas(layer.id, preview);

    const local = docToLayerLocal(layer, e.x, e.y, w, h);
    this._lastLocalX = local.x;
    this._lastLocalY = local.y;

    const brush = appStore.getState().maskBrush;
    const avgScale = Math.max(0.05, (Math.abs(layer.transform.scaleX) + Math.abs(layer.transform.scaleY)) / 2);
    const sctx = stroke.getContext('2d');
    if (sctx) {
      stampBrushLine(sctx, local.x, local.y, local.x, local.y, {
        size: brush.size / avgScale,
        flow: brush.flow,
        hardness: brush.hardness,
      });
    }
    this._updatePreview();
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerMove(e) {
    const brush = appStore.getState().maskBrush;
    const mode = appStore.getState().maskBrushMode;
    setBrushCursor({
      x: e.x,
      y: e.y,
      radius: brush.size / 2,
      color: mode === 'hide' ? '#ef4444' : '#22c55e',
    });
    if (!this._painting || !this._layerId || !this._strokeCanvas) return;
    const layer = doc.getLayer(this._layerId);
    if (!layer) return;

    const local = docToLayerLocal(layer, e.x, e.y, this._assetW, this._assetH);
    const avgScale = Math.max(0.05, (Math.abs(layer.transform.scaleX) + Math.abs(layer.transform.scaleY)) / 2);
    const sctx = this._strokeCanvas.getContext('2d');
    if (sctx) {
      stampBrushLine(sctx, this._lastLocalX, this._lastLocalY, local.x, local.y, {
        size: brush.size / avgScale,
        flow: brush.flow,
        hardness: brush.hardness,
      });
    }
    this._lastLocalX = local.x;
    this._lastLocalY = local.y;
    this._updatePreview();
  }

  async pointerUp() {
    if (!this._painting || !this._layerId || !this._workMaskCanvas) return;
    const layerId = this._layerId;
    const beforeMaskId = this._beforeMaskId;
    const dataUrl = this._workMaskCanvas.toDataURL('image/png');
    this._cleanup(layerId);

    const nextMask = await assets.loadFromDataUrl(dataUrl);
    const cmd = replaceLayerMaskCommand(layerId, beforeMaskId, nextMask.id, '编辑图层蒙版');
    if (cmd) await history.execute(cmd);
  }

  cancel() {
    if (this._layerId) {
      this._cleanup(this._layerId);
    }
  }

  /**
   * @param {KeyboardEvent} e
   * @returns {boolean}
   */
  keyDown(e) {
    if (e.key.toLowerCase() === 'x' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const next = appStore.getState().maskBrushMode === 'hide' ? 'reveal' : 'hide';
      appStore.setState({ maskBrushMode: next, toolHint: this.hint() });
      showToast(next === 'hide' ? '图层蒙版：黑色（隐藏）' : '图层蒙版：白色（恢复）', 'info');
      return true;
    }
    return false;
  }

  /** @param {string} layerId */
  _cleanup(layerId) {
    this._painting = false;
    this._layerId = null;
    this._beforeMaskId = null;
    this._layerImage = null;
    this._baseMaskCanvas = null;
    this._strokeCanvas = null;
    this._workMaskCanvas = null;
    this._previewCanvas = null;
    this._selectionClip = null;
    renderer.setLayerPreviewCanvas(layerId, null);
  }
}

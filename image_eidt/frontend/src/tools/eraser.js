// @ts-check

import { replaceLayerAssetCommand } from '../commands/layerCommands.js';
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

export class EraserTool extends BaseTool {
  constructor() {
    super({
      id: 'eraser',
      label: '橡皮擦',
      key: 'E',
      icon: 'eraser',
      cursor: 'none',
      hintText: '涂抹擦成透明 · 有选区时只在选区内生效 · [ / ] 调笔宽',
    });
    this._painting = false;
    /** @type {string|null} */
    this._layerId = null;
    /** @type {string|null} */
    this._beforeAssetId = null;
    this._assetW = 0;
    this._assetH = 0;
    this._lastLocalX = 0;
    this._lastLocalY = 0;
    /** @type {HTMLCanvasElement|null} */
    this._baseCanvas = null;
    /** @type {HTMLCanvasElement|null} */
    this._strokeCanvas = null;
    /** @type {HTMLCanvasElement|null} */
    this._selectionClip = null;
    /** @type {HTMLCanvasElement|null} */
    this._workCanvas = null;
    /** @type {HTMLCanvasElement|null} */
    this._previewCanvas = null;
    /** @type {HTMLImageElement|null} */
    this._maskImage = null;
  }

  isBusy() {
    return this._painting;
  }

  deactivate() {
    this.cancel();
    setBrushCursor(null);
  }

  _updatePreview() {
    if (!this._baseCanvas || !this._strokeCanvas || !this._workCanvas) return;
    const w = this._assetW;
    const h = this._assetH;
    const { opacity } = appStore.getState().eraserBrush;

    // Build effective erase alpha (clipped to global selection if active)
    const eraseMask = document.createElement('canvas');
    eraseMask.width = w;
    eraseMask.height = h;
    const emCtx = eraseMask.getContext('2d');
    if (!emCtx) return;
    emCtx.globalAlpha = opacity;
    emCtx.drawImage(this._strokeCanvas, 0, 0);
    if (this._selectionClip) {
      emCtx.globalAlpha = 1;
      emCtx.globalCompositeOperation = 'destination-in';
      emCtx.drawImage(this._selectionClip, 0, 0);
    }

    const wctx = this._workCanvas.getContext('2d');
    if (!wctx) return;
    wctx.clearRect(0, 0, w, h);
    wctx.globalCompositeOperation = 'source-over';
    wctx.drawImage(this._baseCanvas, 0, 0);
    wctx.globalCompositeOperation = 'destination-out';
    wctx.drawImage(eraseMask, 0, 0);
    wctx.globalCompositeOperation = 'source-over';

    if (this._previewCanvas) {
      const pctx = this._previewCanvas.getContext('2d');
      if (pctx) {
        pctx.clearRect(0, 0, w, h);
        const composed = this._maskImage
          ? composeImageWithMask(this._workCanvas, this._maskImage)
          : this._workCanvas;
        pctx.drawImage(composed, 0, 0);
      }
      renderer.requestRender();
    }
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
      showToast('当前图层已锁定，请解锁 🔒 后再擦除', 'info');
      return;
    }
    const asset = assets.get(layer.assetId);
    if (!asset) return;

    const w = asset.width;
    const h = asset.height;
    const base = document.createElement('canvas');
    base.width = w;
    base.height = h;
    base.getContext('2d')?.drawImage(asset.image, 0, 0);

    const stroke = document.createElement('canvas');
    stroke.width = w;
    stroke.height = h;

    const work = document.createElement('canvas');
    work.width = w;
    work.height = h;

    const preview = document.createElement('canvas');
    preview.width = w;
    preview.height = h;

    this._painting = true;
    this._layerId = layer.id;
    this._beforeAssetId = layer.assetId;
    this._assetW = w;
    this._assetH = h;
    this._baseCanvas = base;
    this._strokeCanvas = stroke;
    this._workCanvas = work;
    this._previewCanvas = preview;
    this._maskImage = layer.maskAssetId ? assets.get(layer.maskAssetId)?.image ?? null : null;
    this._selectionClip = buildLayerLocalSelectionMask(layer, w, h);

    renderer.setLayerPreviewCanvas(layer.id, preview);

    const local = docToLayerLocal(layer, e.x, e.y, w, h);
    this._lastLocalX = local.x;
    this._lastLocalY = local.y;

    const brush = appStore.getState().eraserBrush;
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
    const brush = appStore.getState().eraserBrush;
    setBrushCursor({ x: e.x, y: e.y, radius: brush.size / 2 });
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
    if (!this._painting || !this._layerId || !this._workCanvas) return;
    const layerId = this._layerId;
    const beforeAssetId = this._beforeAssetId;
    const dataUrl = this._workCanvas.toDataURL('image/png');
    this._cleanup(layerId);

    const nextAsset = await assets.loadFromDataUrl(dataUrl);
    const cmd = replaceLayerAssetCommand(layerId, beforeAssetId, nextAsset.id, '橡皮擦擦除');
    if (cmd) await history.execute(cmd);
  }

  cancel() {
    if (this._layerId) {
      this._cleanup(this._layerId);
    }
  }

  /** @param {string} layerId */
  _cleanup(layerId) {
    this._painting = false;
    this._layerId = null;
    this._beforeAssetId = null;
    this._baseCanvas = null;
    this._strokeCanvas = null;
    this._workCanvas = null;
    this._previewCanvas = null;
    this._selectionClip = null;
    this._maskImage = null;
    renderer.setLayerPreviewCanvas(layerId, null);
  }
}

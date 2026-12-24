// @ts-check

import { replaceLayerMaskCommand } from '../commands/layerCommands.js';
import { assets } from '../core/assets.js';
import { doc, documentStore } from '../core/document.js';
import { history } from '../core/history.js';
import { renderer } from '../render/renderer.js';
import { appStore } from '../state/store.js';
import { showToast } from '../ui/toast.js';
import { blitRect, ctx2d, makeCanvas, rasterizeMask, RasterBrushTool } from './rasterBrush.js';

const HIDDEN_TINT = 'rgba(239, 68, 68, 1)';
const HIDDEN_TINT_ALPHA = 0.4;

/**
 * Draw the masked layer plus a red tint over the hidden (recoverable) pixels inside rect r.
 * @param {CanvasRenderingContext2D} pctx
 * @param {CanvasRenderingContext2D} tctx
 * @param {CanvasImageSource} image
 * @param {CanvasImageSource} mask
 * @param {import('./rasterBrush.js').Rect} r
 */
function drawMaskedWithTint(pctx, tctx, image, mask, r) {
  tctx.clearRect(r.x, r.y, r.w, r.h);
  blitRect(tctx, image, r);
  blitRect(tctx, mask, r, 'destination-out');
  tctx.globalCompositeOperation = 'source-in';
  tctx.fillStyle = HIDDEN_TINT;
  tctx.fillRect(r.x, r.y, r.w, r.h);
  tctx.globalCompositeOperation = 'source-over';

  pctx.clearRect(r.x, r.y, r.w, r.h);
  blitRect(pctx, image, r);
  blitRect(pctx, mask, r, 'destination-in');
  blitRect(pctx, /** @type {HTMLCanvasElement} */ (tctx.canvas), r, 'source-over', HIDDEN_TINT_ALPHA);
}

export class LayerMaskBrushTool extends RasterBrushTool {
  constructor() {
    super({
      id: 'layerMaskBrush',
      cursor: 'none',
      hintText: '',
    });
    /** @type {string|null} */
    this._beforeMaskId = null;
    /** @type {CanvasImageSource|null} */
    this._layerImage = null;
    /** @type {HTMLCanvasElement|null} */
    this._baseMask = null;
    /** @type {HTMLCanvasElement|null} */
    this._workMask = null;
    /** @type {HTMLCanvasElement|null} */
    this._tint = null;
    /** @type {string|null} */
    this._idleLayerId = null;
    this._sessionActive = false;
    /** @type {(() => void)|null} */
    this._unsub = null;
    /** @type {(() => void)|null} */
    this._unsubOverlay = null;
  }

  hint() {
    const { maskBrushMode: mode, maskOverlayMode: overlay } = appStore.getState();
    const overlayText =
      overlay === 'always' ? '常显红蒙版' : overlay === 'off' ? '纯效果' : '绘制时显红';
    return `图层蒙版（${mode === 'hide' ? '黑色隐藏' : '白色恢复'} · ${overlayText}）· 按下看红蒙版，松开看效果 · X 切换黑白 · \\ 切换常显红 · [ / ] 调笔宽`;
  }

  _shouldShowTint() {
    const overlay = appStore.getState().maskOverlayMode;
    return overlay === 'always' || (overlay === 'stroke' && this._sessionActive);
  }

  brushSettings() {
    return appStore.getState().maskBrush;
  }

  cursorColor() {
    return appStore.getState().maskBrushMode === 'hide' ? '#ef4444' : '#22c55e';
  }

  lockedMessage() {
    return '当前图层已锁定，请解锁 🔒 后再编辑图层蒙版';
  }

  activate() {
    this._unsub = documentStore.subscribe(
      (s) => `${s.revision}:${s.activeLayerId}`,
      () => {
        if (!this._painting) this._syncIdleTint();
      }
    );
    this._unsubOverlay = appStore.subscribe(
      (s) => s.maskOverlayMode,
      () => {
        if (!this._painting) this._syncIdleTint();
      }
    );
    this._syncIdleTint();
  }

  deactivate() {
    super.deactivate();
    this._unsub?.();
    this._unsub = null;
    this._unsubOverlay?.();
    this._unsubOverlay = null;
    this._clearIdleTint();
  }

  afterStroke() {
    this._syncIdleTint();
  }

  _syncIdleTint() {
    if (appStore.getState().maskOverlayMode === 'always') {
      this._showIdleTint();
    } else {
      this._clearIdleTint();
    }
  }

  _clearIdleTint() {
    if (this._idleLayerId) {
      const id = this._idleLayerId;
      this._idleLayerId = null;
      renderer.setLayerPreviewCanvas(id, null);
    }
  }

  _showIdleTint() {
    const layer = doc.getActiveLayer();
    const asset = layer?.assetId ? assets.get(layer.assetId) : null;
    const mask = layer && asset ? rasterizeMask(layer.maskAssetId, asset.width, asset.height) : null;
    if (!layer || !asset || !mask) {
      this._clearIdleTint();
      return;
    }
    if (this._idleLayerId && this._idleLayerId !== layer.id) this._clearIdleTint();
    const preview = makeCanvas(asset.width, asset.height);
    const tint = makeCanvas(asset.width, asset.height);
    drawMaskedWithTint(ctx2d(preview), ctx2d(tint), asset.image, mask, {
      x: 0,
      y: 0,
      w: asset.width,
      h: asset.height,
    });
    this._idleLayerId = layer.id;
    renderer.setLayerPreviewCanvas(layer.id, preview);
  }

  /**
   * @param {import('../types.js').Layer} layer
   * @param {import('../types.js').AssetRecord} asset
   */
  beginSession(layer, asset) {
    this._idleLayerId = null;
    this._sessionActive = true;
    this._beforeMaskId = layer.maskAssetId;
    this._layerImage = asset.image;
    this._baseMask = rasterizeMask(layer.maskAssetId, this._w, this._h);
    if (!this._baseMask) {
      this._baseMask = makeCanvas(this._w, this._h);
      const bctx = ctx2d(this._baseMask);
      bctx.fillStyle = '#ffffff';
      bctx.fillRect(0, 0, this._w, this._h);
    }
    this._workMask = makeCanvas(this._w, this._h);
    this._tint = makeCanvas(this._w, this._h);
    return true;
  }

  /** @param {import('./rasterBrush.js').Rect} r */
  compositeRect(r) {
    if (!this._baseMask || !this._workMask || !this._effective || !this._preview || !this._tint || !this._layerImage) return;
    const hide = appStore.getState().maskBrushMode === 'hide';
    const mctx = ctx2d(this._workMask);
    mctx.clearRect(r.x, r.y, r.w, r.h);
    blitRect(mctx, this._baseMask, r);
    blitRect(mctx, this._effective, r, hide ? 'destination-out' : 'source-over');
    if (this._shouldShowTint()) {
      drawMaskedWithTint(ctx2d(this._preview), ctx2d(this._tint), this._layerImage, this._workMask, r);
    } else {
      const pctx = ctx2d(this._preview);
      pctx.clearRect(r.x, r.y, r.w, r.h);
      blitRect(pctx, this._layerImage, r);
      blitRect(pctx, this._workMask, r, 'destination-in');
    }
  }

  /** @param {string} layerId */
  async commitStroke(layerId) {
    if (!this._workMask) return;
    const nextMask = assets.fromCanvas(this._workMask);
    const cmd = replaceLayerMaskCommand(layerId, this._beforeMaskId, nextMask.id, '编辑图层蒙版');
    if (cmd) await history.execute(cmd);
  }

  endSession() {
    this._sessionActive = false;
    this._beforeMaskId = null;
    this._layerImage = null;
    this._baseMask = null;
    this._workMask = null;
    this._tint = null;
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
    if (e.key === '\\' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const next = appStore.getState().maskOverlayMode === 'always' ? 'stroke' : 'always';
      appStore.setState({ maskOverlayMode: next, toolHint: this.hint() });
      if (this._painting && this._preview) {
        this.compositeRect({ x: 0, y: 0, w: this._w, h: this._h });
        renderer.requestRender();
      }
      showToast(
        next === 'always'
          ? '蒙版红显：常显红色覆盖（再按 \\ 切回绘制时显红）'
          : '蒙版红显：绘制时显红，松开看实际效果',
        'info'
      );
      return true;
    }
    return false;
  }
}

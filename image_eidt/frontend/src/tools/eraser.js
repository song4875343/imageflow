// @ts-check

import { replaceLayerAssetCommand } from '../commands/layerCommands.js';
import { assets } from '../core/assets.js';
import { history } from '../core/history.js';
import { appStore } from '../state/store.js';
import { blitRect, ctx2d, makeCanvas, rasterizeMask, RasterBrushTool } from './rasterBrush.js';

export class EraserTool extends RasterBrushTool {
  constructor() {
    super({
      id: 'eraser',
      label: '橡皮擦',
      key: 'E',
      icon: 'eraser',
      cursor: 'none',
      hintText: '直接删除像素（破坏性，只能撤销找回）· 想以后还能恢复请用图层蒙版 Q · 有选区时只在选区内 · [ / ] 调笔宽',
    });
    /** @type {string|null} */
    this._beforeAssetId = null;
    /** @type {HTMLCanvasElement|null} */
    this._base = null;
    /** @type {HTMLCanvasElement|null} */
    this._work = null;
    /** @type {HTMLCanvasElement|null} */
    this._mask = null;
  }

  brushSettings() {
    return appStore.getState().eraserBrush;
  }

  lockedMessage() {
    return '当前图层已锁定，请解锁 🔒 后再擦除';
  }

  /**
   * @param {import('../types.js').Layer} layer
   * @param {import('../types.js').AssetRecord} asset
   */
  beginSession(layer, asset) {
    this._beforeAssetId = layer.assetId;
    this._base = makeCanvas(this._w, this._h);
    ctx2d(this._base).drawImage(asset.image, 0, 0);
    this._work = makeCanvas(this._w, this._h);
    this._mask = rasterizeMask(layer.maskAssetId, this._w, this._h);
    return true;
  }

  /** @param {import('./rasterBrush.js').Rect} r */
  compositeRect(r) {
    if (!this._base || !this._work || !this._effective || !this._preview) return;
    const wctx = ctx2d(this._work);
    wctx.clearRect(r.x, r.y, r.w, r.h);
    blitRect(wctx, this._base, r);
    blitRect(wctx, this._effective, r, 'destination-out');
    const pctx = ctx2d(this._preview);
    pctx.clearRect(r.x, r.y, r.w, r.h);
    blitRect(pctx, this._work, r);
    if (this._mask) blitRect(pctx, this._mask, r, 'destination-in');
  }

  /** @param {string} layerId */
  async commitStroke(layerId) {
    if (!this._work) return;
    const nextAsset = assets.fromCanvas(this._work);
    const cmd = replaceLayerAssetCommand(layerId, this._beforeAssetId, nextAsset.id, '橡皮擦擦除');
    if (cmd) await history.execute(cmd);
  }

  endSession() {
    this._beforeAssetId = null;
    this._base = null;
    this._work = null;
    this._mask = null;
  }
}

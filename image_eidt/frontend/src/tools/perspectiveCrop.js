// @ts-check

import { hasPyApi, pyapi } from '../bridge/pyapi.js';
import { addLayerCommand } from '../commands/layerCommands.js';
import { assets } from '../core/assets.js';
import { doc } from '../core/document.js';
import { drawLayerOnContext } from '../core/export.js';
import { history } from '../core/history.js';
import { createLayer } from '../core/layer.js';
import { setCustomOverlayDrawer } from '../render/overlays/brushCursor.js';
import { drawPerspectiveGuide } from '../render/overlays/perspectiveGuide.js';
import { renderer } from '../render/renderer.js';
import { viewport } from '../render/viewport.js';
import { appStore } from '../state/store.js';
import { showToast } from '../ui/toast.js';
import { BaseTool } from './Tool.js';
import { toolManager } from './toolManager.js';

/** @type {PerspectiveCropTool|null} */
let activeTool = null;

export class PerspectiveCropTool extends BaseTool {
  constructor() {
    super({
      id: 'perspectiveCrop',
      label: '透视裁剪',
      key: 'C',
      icon: 'perspectiveCrop',
      cursor: 'crosshair',
      hintText: '拖动四个角点对齐四边形 · Enter 拉正为新图层 · Esc 取消',
    });
    /** @type {string|null} */
    this._layerId = null;
    /** @type {Array<{x: number, y: number}>} */
    this._points = [];
    this._dragIndex = -1;
    this._busy = false;
  }

  enabled() {
    const layer = doc.getActiveLayer();
    return Boolean(layer && layer.assetId);
  }

  isBusy() {
    return this._points.length === 4;
  }

  activate() {
    activeTool = this;
    const layer = doc.getActiveLayer();
    if (!layer || !layer.assetId) {
      showToast('请先选中一个图片图层再使用透视裁剪', 'info');
      toolManager.activate('move');
      return;
    }
    const bounds = renderer.getLayerBounds(layer.id);
    if (!bounds || bounds.w < 8 || bounds.h < 8) {
      toolManager.activate('move');
      return;
    }

    this._layerId = layer.id;
    const padX = Math.min(40, bounds.w * 0.08);
    const padY = Math.min(40, bounds.h * 0.08);
    this._points = [
      { x: bounds.x + padX, y: bounds.y + padY },
      { x: bounds.x + bounds.w - padX, y: bounds.y + padY },
      { x: bounds.x + bounds.w - padX, y: bounds.y + bounds.h - padY },
      { x: bounds.x + padX, y: bounds.y + bounds.h - padY },
    ];
    this._dragIndex = -1;

    setCustomOverlayDrawer((ctx, zoom) => {
      drawPerspectiveGuide(
        ctx,
        zoom,
        this._points,
        appStore.getState().perspectiveGridDivisions,
        this._dragIndex
      );
    });
    renderer.requestRender();
  }

  deactivate() {
    this._layerId = null;
    this._points = [];
    this._dragIndex = -1;
    this._busy = false;
    setCustomOverlayDrawer(null);
    activeTool = null;
  }

  /**
   * @param {number} docX
   * @param {number} docY
   * @returns {number}
   */
  _hitCorner(docX, docY) {
    const tol = 14 / Math.max(0.05, viewport.getState().zoom);
    let best = -1;
    let bestDist = Infinity;
    this._points.forEach((p, idx) => {
      const d = Math.hypot(p.x - docX, p.y - docY);
      if (d < bestDist) {
        bestDist = d;
        best = idx;
      }
    });
    return bestDist <= tol ? best : -1;
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerDown(e) {
    if (e.button !== 0 || this._points.length !== 4) return;
    const idx = this._hitCorner(e.x, e.y);
    if (idx < 0) return;
    this._dragIndex = idx;
    renderer.setCursor('grabbing');
    renderer.requestRender();
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerMove(e) {
    if (this._points.length !== 4) return;
    if (this._dragIndex >= 0) {
      this._points[this._dragIndex] = { x: e.x, y: e.y };
      renderer.requestRender();
      return;
    }
    const hover = this._hitCorner(e.x, e.y);
    renderer.setCursor(hover >= 0 ? 'grab' : 'crosshair');
  }

  pointerUp() {
    if (this._dragIndex >= 0) {
      this._dragIndex = -1;
      renderer.setCursor('crosshair');
      renderer.requestRender();
    }
  }

  commit() {
    void this.apply();
  }

  cancel() {
    toolManager.activate('move');
  }

  async apply() {
    if (this._busy || this._points.length !== 4 || !this._layerId) return;
    if (!hasPyApi()) {
      showToast('当前非 pywebview 环境，无法调用后端透视矫正', 'error');
      return;
    }
    const layer = doc.getLayer(this._layerId);
    if (!layer || !layer.assetId) return;

    this._busy = true;
    try {
      const pts = this._points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const pad = 8;
      const ox = Math.floor(Math.min(...xs)) - pad;
      const oy = Math.floor(Math.min(...ys)) - pad;
      const regionW = Math.max(16, Math.ceil(Math.max(...xs)) - ox + pad);
      const regionH = Math.max(16, Math.ceil(Math.max(...ys)) - oy + pad);

      // Upsample if the source layer is scaled down so rectified output stays crisp
      const objScale = Math.max(
        0.001,
        Math.min(Math.abs(layer.transform.scaleX || 1), Math.abs(layer.transform.scaleY || 1))
      );
      const comp = Math.max(1, Math.min(4, 1 / objScale));

      const topLen = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const bottomLen = Math.hypot(pts[2].x - pts[3].x, pts[2].y - pts[3].y);
      const leftLen = Math.hypot(pts[3].x - pts[0].x, pts[3].y - pts[0].y);
      const rightLen = Math.hypot(pts[2].x - pts[1].x, pts[2].y - pts[1].y);
      const worldOutW = Math.max(8, (topLen + bottomLen) / 2);
      const worldOutH = Math.max(8, (leftLen + rightLen) / 2);
      const outWidth = Math.max(8, Math.round(worldOutW * comp));
      const outHeight = Math.max(8, Math.round(worldOutH * comp));

      const regionCanvas = document.createElement('canvas');
      regionCanvas.width = Math.max(1, Math.round(regionW * comp));
      regionCanvas.height = Math.max(1, Math.round(regionH * comp));
      const rctx = regionCanvas.getContext('2d');
      if (!rctx) throw new Error('无法创建透视裁剪采样画布');
      rctx.scale(comp, comp);
      rctx.translate(-ox, -oy);
      drawLayerOnContext(rctx, layer);

      const localQuad = pts.map((p) => ({
        x: Math.round((p.x - ox) * comp),
        y: Math.round((p.y - oy) * comp),
      }));

      const res = await pyapi.perspectiveCorrectImageData(
        regionCanvas.toDataURL('image/png'),
        localQuad,
        outWidth,
        outHeight
      );
      if (res?.error || !res?.imageData) {
        throw new Error(res?.error || '透视矫正失败');
      }

      const rectifiedAsset = await assets.loadFromDataUrl(res.imageData);
      const minX = Math.floor(Math.min(pts[0].x, pts[3].x));
      const minY = Math.floor(Math.min(pts[0].y, pts[1].y));

      const newLayer = createLayer({
        kind: 'raster',
        name: `透视校正 · ${layer.name}`,
        assetId: rectifiedAsset.id,
        transform: {
          x: minX,
          y: minY,
          scaleX: 1 / comp,
          scaleY: 1 / comp,
        },
        locked: false,
      });

      const insertAt = doc.getLayerIndex(layer.id) + 1;
      toolManager.activate('move');
      await history.execute(addLayerCommand(newLayer, insertAt));
      showToast(`已生成透视校正图层（${Math.round(worldOutW)}×${Math.round(worldOutH)}）`, 'success');
    } catch (err) {
      showToast(`透视裁剪失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      this._busy = false;
    }
  }
}

export const perspectiveCropActions = {
  apply() {
    if (activeTool) void activeTool.apply();
  },
  cancel() {
    activeTool?.cancel();
  },
};

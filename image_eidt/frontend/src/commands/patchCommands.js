// @ts-check

import { refreshCandidatePreview } from '../ai/fuse.js';
import { variants } from '../ai/variants.js';
import { hasPyApi, pyapi } from '../bridge/pyapi.js';
import { assets } from '../core/assets.js';
import { doc } from '../core/document.js';
import {
  drawLayerOnContext,
  renderLayerToDocCanvas,
} from '../core/export.js';
import { history } from '../core/history.js';
import { createLayer } from '../core/layer.js';
import { computeOpaqueBounds } from '../core/raster.js';
import { selection } from '../core/selection.js';
import { busy } from '../state/busy.js';
import { toolManager } from '../tools/toolManager.js';
import { showToast } from '../ui/toast.js';
import { addLayerCommand } from './layerCommands.js';

/**
 * Render visible composite EXCLUDING one specified source layer (so it serves as the base for patch fusion).
 * @param {string} excludeLayerId
 * @returns {string|null}
 */
function exportBaseExcludingLayer(excludeLayerId) {
  const state = doc.getState();
  if (state.width <= 0 || state.height <= 0) return null;
  const canvas = document.createElement('canvas');
  canvas.width = state.width;
  canvas.height = state.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  for (const layer of state.layers) {
    if (!layer.visible || layer.id === excludeLayerId) continue;
    drawLayerOnContext(ctx, layer);
  }
  return canvas.toDataURL('image/png');
}

/**
 * Build a black/white mask data URL from a doc-sized layer canvas's non-transparent alpha channel.
 * @param {HTMLCanvasElement} layerDocCanvas
 * @returns {string}
 */
function buildAlphaMaskDataUrl(layerDocCanvas) {
  const w = layerDocCanvas.width;
  const h = layerDocCanvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);

  const white = document.createElement('canvas');
  white.width = w;
  white.height = h;
  const wctx = white.getContext('2d');
  if (wctx) {
    wctx.drawImage(layerDocCanvas, 0, 0);
    wctx.globalCompositeOperation = 'source-in';
    wctx.fillStyle = '#ffffff';
    wctx.fillRect(0, 0, w, h);
    ctx.drawImage(white, 0, 0);
  }
  return out.toDataURL('image/png');
}

/**
 * 生成补丁（M3.9）：
 * 将当前选中的非主图图片图层，按全局选区（无选区时按该图层自身非透明轮廓）与底图做置信度融回，生成融合补丁图层。
 */
export async function generatePatchFromActiveLayer() {
  if (!hasPyApi()) {
    showToast('当前非 pywebview 环境，无法调用后端补丁融合', 'error');
    return;
  }
  const state = doc.getState();
  const active = doc.getActiveLayer();
  if (!active || !active.assetId) {
    showToast('请先选中一个非主图图片图层作为补丁来源', 'info');
    return;
  }
  if (active.id === state.mainLayerId) {
    showToast('请选中参考图 / 局部图等非主图图层后再生成补丁', 'info');
    return;
  }

  if (busy.isBusy('patch-prepare')) {
    return;
  }

  busy.begin('patch-prepare', {
    label: `正在准备「${active.name}」补丁融回预览…`,
    kind: 'patch',
    delayMs: 0,
  });
  // Yield one frame so the frosted pill & button loading state paint before heavy PNG encoding
  await new Promise((r) => requestAnimationFrame(() => r(undefined)));

  try {
    const baseDataUrl = exportBaseExcludingLayer(active.id);
    const sourceCanvas = renderLayerToDocCanvas(active);
    if (!baseDataUrl || !sourceCanvas) {
      showToast('无法准备补丁融合图像', 'error');
      return;
    }

    const maskDataUrl = selection.hasSelection()
      ? selection.exportMaskDataUrl()
      : buildAlphaMaskDataUrl(sourceCanvas);
    if (!maskDataUrl) {
      showToast('无法建立补丁蒙版', 'error');
      return;
    }

    const sourceDataUrl = sourceCanvas.toDataURL('image/png');
    const upload = async (/** @type {string} */ dataUrl) => {
      const r = await pyapi.assetPut(dataUrl);
      if (r?.error || !r?.assetId) throw new Error(r?.error || '上传图像缓存失败');
      return /** @type {string} */ (r.assetId);
    };
    const [baseAssetId, rawAssetId, selectionAssetId] = await Promise.all([
      upload(baseDataUrl),
      upload(sourceDataUrl),
      upload(maskDataUrl),
    ]);
    const box = { x: 0, y: 0, w: state.width, h: state.height };
    variants.setBatch({
      mode: 'patch',
      baseBackendAssetId: baseAssetId,
      selectionBackendAssetId: selectionAssetId,
      box,
      modelLabel: `补丁源：${active.name}`,
      sourceLayerId: active.id,
      sourceLayerName: active.name,
      candidates: [
        {
          id: `patch-${Date.now()}`,
          backendAssetId: rawAssetId,
          contextBox: box,
          width: state.width,
          height: state.height,
          sourceIndex: 1,
          imageData: sourceDataUrl,
        },
      ],
    });
    busy.update('patch-prepare', { label: '正在计算补丁融回预览…' });
    await refreshCandidatePreview();
    showToast(
      `已进入补丁融回预览（来源：${active.name}），可在右侧「候选与融回」切换算法、实时预览并应用`,
      'success'
    );
  } catch (err) {
    variants.clear();
    showToast(`生成补丁失败：${err instanceof Error ? err.message : String(err)}`, 'error');
  } finally {
    busy.end('patch-prepare');
  }
}

/**
 * 从图层取图（原「蒙板取图」，M3.9）：
 * 按全局选区从当前选中图层截取像素为新图层，并附加可编辑图层蒙版（自动切到图层蒙版画笔 Q，可直接涂抹/擦除增删）。
 */
export async function cropFromLayerWithSelection() {
  if (!selection.hasSelection()) {
    showToast('请先建立选区，再执行「从图层取图」', 'info');
    return;
  }
  const layer = doc.getActiveLayer();
  const maskCanvas = selection.getMaskCanvas();
  if (!layer || !layer.assetId || !maskCanvas) {
    showToast('请先选中一个图片图层作为取图来源', 'info');
    return;
  }

  const rendered = renderLayerToDocCanvas(layer);
  if (!rendered) return;

  // Crop to the padded selection bounds so user can paint back neighboring pixels with white mask brush!
  const selBounds = selection.getBounds();
  if (!selBounds) return;
  const pad = 48;
  const state = doc.getState();
  const rx = Math.max(0, selBounds.x - pad);
  const ry = Math.max(0, selBounds.y - pad);
  const rw = Math.min(state.width - rx, selBounds.w + pad * 2);
  const rh = Math.min(state.height - ry, selBounds.h + pad * 2);

  const srcCrop = document.createElement('canvas');
  srcCrop.width = rw;
  srcCrop.height = rh;
  srcCrop.getContext('2d')?.drawImage(rendered, rx, ry, rw, rh, 0, 0, rw, rh);

  const maskCrop = document.createElement('canvas');
  maskCrop.width = rw;
  maskCrop.height = rh;
  maskCrop.getContext('2d')?.drawImage(maskCanvas, rx, ry, rw, rh, 0, 0, rw, rh);

  // Verify non-empty overlap
  const check = document.createElement('canvas');
  check.width = rw;
  check.height = rh;
  const cctx = check.getContext('2d');
  if (cctx) {
    cctx.drawImage(srcCrop, 0, 0);
    cctx.globalCompositeOperation = 'destination-in';
    cctx.drawImage(maskCrop, 0, 0);
    const opaque = computeOpaqueBounds(check, 1);
    if (opaque.w <= 0 || opaque.h <= 0) {
      showToast('选区与当前图层没有非透明重叠内容', 'info');
      return;
    }
  }

  const imgAsset = assets.fromCanvas(srcCrop);
  const maskAsset = assets.fromCanvas(maskCrop);

  const newLayer = createLayer({
    kind: 'raster',
    name: `取图 · ${layer.name}`,
    assetId: imgAsset.id,
    maskAssetId: maskAsset.id,
    transform: { x: rx, y: ry },
    locked: false,
  });

  await history.execute(addLayerCommand(newLayer));
  toolManager.activate('layerMaskBrush');
  showToast('已从图层取图，可直接用图层蒙版画笔（Q，X 切换黑白）涂抹增删', 'success');
}

// @ts-check

import { hasPyApi, pyapi } from '../bridge/pyapi.js';
import {
  addLayerCommand,
  deleteLayerCommand,
  reorderLayerCommand,
  setMainLayerCommand,
  toggleLockCommand,
  toggleVisibilityCommand,
} from '../commands/layerCommands.js';
import { assets } from '../core/assets.js';
import { doc } from '../core/document.js';
import {
  exportLayerDataUrl,
  exportVisibleCompositeDataUrl,
} from '../core/export.js';
import { history } from '../core/history.js';
import { createLayer } from '../core/layer.js';
import { viewport } from '../render/viewport.js';
import { openSaveDialog } from './dialogs/saveDialog.js';
import { showToast } from './toast.js';

/**
 * Open a main image from disk via pywebview dialog, resetting the document.
 */
export async function openMainImage() {
  if (!hasPyApi()) {
    showToast('当前非 pywebview 环境，无法打开本地文件', 'error');
    return;
  }
  try {
    const res = await pyapi.openImage();
    if (res?.cancelled) return;
    if (res?.error) throw new Error(res.error);
    if (!res?.bg_image) throw new Error('未能读取图片内容');

    const asset = await assets.loadFromDataUrl(res.bg_image, {
      backendAssetId: res.assetId ?? null,
    });
    const mainLayer = createLayer({
      kind: 'raster',
      name: res.name || '主图',
      assetId: asset.id,
      locked: true,
    });
    history.clear();
    doc.resetDocument({
      width: asset.width,
      height: asset.height,
      mainLayer,
    });
    viewport.setDocumentSize(asset.width, asset.height);
    viewport.fitToScreen();
    showToast(`已打开主图：${mainLayer.name}（${asset.width}×${asset.height}）`, 'success');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`打开主图失败：${msg}`, 'error');
  }
}

/**
 * Open an image passed directly as a data URL (e.g. from EROOM export).
 * @param {string} imageData
 * @param {string} [label]
 */
export async function openMainImageFromDataUrl(imageData, label = '空间设计输出') {
  try {
    let backendAssetId = null;
    if (hasPyApi()) {
      const res = await pyapi.openImageData(imageData);
      if (res?.error) throw new Error(res.error);
      backendAssetId = res?.assetId ?? null;
    }
    const asset = await assets.loadFromDataUrl(imageData, { backendAssetId });
    const mainLayer = createLayer({
      kind: 'raster',
      name: label,
      assetId: asset.id,
      locked: true,
    });
    history.clear();
    doc.resetDocument({
      width: asset.width,
      height: asset.height,
      mainLayer,
    });
    viewport.setDocumentSize(asset.width, asset.height);
    viewport.fitToScreen();
    showToast(`已导入主图：${label}（${asset.width}×${asset.height}）`, 'success');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`导入图片失败：${msg}`, 'error');
  }
}

/**
 * Load another image file as a new unlocked reference layer.
 */
export async function loadOtherImage() {
  if (!hasPyApi()) {
    showToast('当前非 pywebview 环境，无法加载本地文件', 'error');
    return;
  }
  if (!doc.hasDocument()) {
    showToast('请先打开主图后再加载其他图层', 'info');
    return;
  }
  try {
    const res = await pyapi.loadOtherImage();
    if (res?.cancelled) return;
    if (res?.error) throw new Error(res.error);
    if (!res?.data_url) throw new Error('未能读取图片内容');

    const asset = await assets.loadFromDataUrl(res.data_url, {
      backendAssetId: res.assetId ?? null,
    });
    const layer = createLayer({
      kind: 'reference',
      name: res.name || `参考图 ${doc.getState().layers.length}`,
      assetId: asset.id,
      locked: false,
    });
    await history.execute(addLayerCommand(layer));
    showToast(`已加载图层：${layer.name}（可直接移动）`, 'success');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`加载图层失败：${msg}`, 'error');
  }
}

/**
 * Save either the currently selected layer or the visible composited document.
 * @param {'selected'|'composite'} mode
 */
export async function saveImage(mode) {
  if (!hasPyApi()) {
    showToast('当前非 pywebview 环境，无法保存文件', 'error');
    return;
  }
  if (!doc.hasDocument()) {
    showToast('请先打开图片', 'info');
    return;
  }
  try {
    const imageData =
      mode === 'selected'
        ? exportLayerDataUrl(doc.getState().activeLayerId)
        : exportVisibleCompositeDataUrl();
    if (!imageData) {
      showToast(
        mode === 'selected' ? '当前没有可保存的选中图层' : '当前没有可见图层可导出',
        'info'
      );
      return;
    }
    const res = await pyapi.saveImage(imageData);
    if (res?.cancelled) return;
    if (res?.error) throw new Error(res.error);
    showToast(`图片已保存：${res.path || ''}`, 'success');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`保存失败：${msg}`, 'error');
  }
}

export function promptSaveImage() {
  if (!doc.hasDocument()) {
    showToast('请先打开图片', 'info');
    return;
  }
  openSaveDialog({
    onSaveSelected: () => {
      void saveImage('selected');
    },
    onSaveComposite: () => {
      void saveImage('composite');
    },
  });
}

export async function performUndo() {
  const label = await history.undo();
  if (label) showToast(`已撤销：${label}`, 'info');
}

export async function performRedo() {
  const label = await history.redo();
  if (label) showToast(`已重做：${label}`, 'info');
}

/**
 * Delete the active layer (or specified layer), guarding against deleting the last remaining layer.
 * @param {string|null} [layerId]
 */
export async function deleteLayerAction(layerId) {
  const targetId = layerId ?? doc.getState().activeLayerId;
  if (!targetId) return;
  const state = doc.getState();
  if (state.layers.length <= 1) {
    showToast('至少保留一个图层', 'info');
    return;
  }
  const cmd = deleteLayerCommand(targetId);
  if (cmd) await history.execute(cmd);
}

/** @param {string|null} [layerId] */
export async function toggleLayerVisibilityAction(layerId) {
  const targetId = layerId ?? doc.getState().activeLayerId;
  if (!targetId) return;
  const cmd = toggleVisibilityCommand(targetId);
  if (cmd) await history.execute(cmd);
}

/** @param {string|null} [layerId] */
export async function toggleLayerLockAction(layerId) {
  const targetId = layerId ?? doc.getState().activeLayerId;
  if (!targetId) return;
  const cmd = toggleLockCommand(targetId);
  if (cmd) await history.execute(cmd);
}

/** @param {string|null} [layerId] */
export async function setMainLayerAction(layerId) {
  const targetId = layerId ?? doc.getState().activeLayerId;
  if (!targetId) return;
  const cmd = setMainLayerCommand(targetId);
  if (cmd) {
    await history.execute(cmd);
    const layer = doc.getLayer(targetId);
    if (layer) showToast(`已将「${layer.name}」设为主图`, 'success');
  }
}

/**
 * Move a layer up/down/top/bottom in z-order.
 * @param {'up'|'down'|'top'|'bottom'} direction
 * @param {string|null} [layerId]
 */
export async function shiftLayerOrderAction(direction, layerId) {
  const targetId = layerId ?? doc.getState().activeLayerId;
  if (!targetId) return;
  const idx = doc.getLayerIndex(targetId);
  const total = doc.getState().layers.length;
  if (idx === -1 || total <= 1) return;
  let nextIdx = idx;
  if (direction === 'up') nextIdx = Math.min(total - 1, idx + 1);
  else if (direction === 'down') nextIdx = Math.max(0, idx - 1);
  else if (direction === 'top') nextIdx = total - 1;
  else if (direction === 'bottom') nextIdx = 0;

  const cmd = reorderLayerCommand(targetId, nextIdx);
  if (cmd) await history.execute(cmd);
}

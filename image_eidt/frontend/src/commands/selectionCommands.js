// @ts-check

import { assets } from '../core/assets.js';
import { doc } from '../core/document.js';
import { renderLayerToDocCanvas } from '../core/export.js';
import { history } from '../core/history.js';
import { createLayer } from '../core/layer.js';
import { computeOpaqueBounds } from '../core/raster.js';
import { selection } from '../core/selection.js';
import { showToast } from '../ui/toast.js';
import { addLayerCommand, replaceLayerAssetCommand } from './layerCommands.js';

/**
 * Create an undoable command wrapping a before/after SelectionSnapshot pair.
 * @param {string} label
 * @param {import('../core/selection.js').SelectionSnapshot} before
 * @param {import('../core/selection.js').SelectionSnapshot} after
 * @returns {import('../types.js').Command}
 */
export function selectionChangeCommand(label, before, after) {
  return {
    label,
    do() {
      selection.restore(after);
    },
    undo() {
      selection.restore(before);
    },
  };
}

/**
 * Run a synchronous selection mutation and record it as a single undoable command.
 * @param {string} label
 * @param {() => void} mutator
 */
export async function executeSelectionMutation(label, mutator) {
  const before = selection.snapshot();
  mutator();
  const after = selection.snapshot();
  // Restore before and run via history so undo/redo stack stays consistent
  selection.restore(before);
  await history.execute(selectionChangeCommand(label, before, after));
}

export async function selectAllCommand() {
  if (!doc.hasDocument()) return;
  await executeSelectionMutation('全选', () => selection.selectAll());
}

export async function clearSelectionCommand() {
  if (!selection.hasSelection()) return;
  await executeSelectionMutation('取消选区', () => selection.clear());
}

export async function invertSelectionCommand() {
  if (!doc.hasDocument()) return;
  await executeSelectionMutation('反选', () => selection.invert());
}

/** @param {number} radius */
export async function featherSelectionCommand(radius) {
  if (!selection.hasSelection()) {
    showToast('请先建立选区', 'info');
    return;
  }
  const r = Math.max(1, Math.min(64, Math.round(radius)));
  await executeSelectionMutation(`选区羽化 ${r}px`, () => selection.feather(r));
  showToast(`已羽化选区 ${r}px`, 'success');
}

/** @param {number} deltaPx */
export async function expandContractSelectionCommand(deltaPx) {
  if (!selection.hasSelection()) {
    showToast('请先建立选区', 'info');
    return;
  }
  const d = Math.round(deltaPx);
  if (!d) return;
  const label = d > 0 ? `扩展选区 ${d}px` : `收缩选区 ${Math.abs(d)}px`;
  await executeSelectionMutation(label, () => selection.expandContract(d));
  showToast(`已${label}`, 'success');
}

export async function selectionFromActiveLayerAlphaCommand() {
  const layer = doc.getActiveLayer();
  if (!layer || !layer.assetId) {
    showToast('请先选中一个图片图层', 'info');
    return;
  }
  await executeSelectionMutation(`从图层建立选区「${layer.name}」`, () =>
    selection.fromLayerAlpha(layer)
  );
  showToast(`已从「${layer.name}」透明度建立选区`, 'success');
}

/**
 * Copy the active layer's pixels inside the global selection into a new unlocked layer (Ctrl+J).
 * @returns {Promise<boolean>}
 */
export async function copySelectionToNewLayer() {
  if (!selection.hasSelection()) return false;
  const layer = doc.getActiveLayer();
  const maskCanvas = selection.getMaskCanvas();
  if (!layer || !layer.assetId || !maskCanvas) {
    showToast('请先选中一个图片图层', 'info');
    return false;
  }

  const rendered = renderLayerToDocCanvas(layer);
  if (!rendered) return false;
  const rctx = rendered.getContext('2d');
  if (!rctx) return false;

  // Clip layer pixels by global selection mask
  rctx.globalCompositeOperation = 'destination-in';
  rctx.drawImage(maskCanvas, 0, 0);
  rctx.globalCompositeOperation = 'source-over';

  const bounds = computeOpaqueBounds(rendered, 1);
  if (bounds.w <= 0 || bounds.h <= 0) {
    showToast('选区内没有可复制的像素', 'info');
    return false;
  }

  const crop = document.createElement('canvas');
  crop.width = bounds.w;
  crop.height = bounds.h;
  const cctx = crop.getContext('2d');
  if (!cctx) return false;
  cctx.drawImage(
    rendered,
    bounds.x,
    bounds.y,
    bounds.w,
    bounds.h,
    0,
    0,
    bounds.w,
    bounds.h
  );

  const dataUrl = crop.toDataURL('image/png');
  const asset = await assets.loadFromDataUrl(dataUrl);
  const newLayer = createLayer({
    kind: 'raster',
    name: `${layer.name} 选区副本`,
    assetId: asset.id,
    transform: { x: bounds.x, y: bounds.y },
    locked: false,
  });
  const insertAt = doc.getLayerIndex(layer.id) + 1;
  await history.execute(addLayerCommand(newLayer, insertAt));
  showToast(`已复制选区为新图层「${newLayer.name}」`, 'success');
  return true;
}

/**
 * Erase pixels inside the global selection on the active unlocked raster layer (Delete).
 * @returns {Promise<boolean>}
 */
export async function eraseSelectionOnActiveLayer() {
  if (!selection.hasSelection()) return false;
  const layer = doc.getActiveLayer();
  const maskCanvas = selection.getMaskCanvas();
  if (!layer || !layer.assetId || !maskCanvas) return false;
  if (layer.locked) {
    showToast('当前图层已锁定，请解锁 🔒 后再擦除选区', 'info');
    return true;
  }

  const asset = assets.get(layer.assetId);
  if (!asset) return false;

  const work = document.createElement('canvas');
  work.width = asset.width;
  work.height = asset.height;
  const ctx = work.getContext('2d');
  if (!ctx) return false;
  ctx.drawImage(asset.image, 0, 0);

  // Transform doc-space selection mask into layer local pixel space and erase
  const t = layer.transform;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  if (t.flipX || t.flipY) {
    ctx.translate(t.flipX ? asset.width : 0, t.flipY ? asset.height : 0);
    ctx.scale(t.flipX ? -1 : 1, t.flipY ? -1 : 1);
  }
  ctx.scale(1 / (t.scaleX || 1), 1 / (t.scaleY || 1));
  if (t.angle) ctx.rotate((-t.angle * Math.PI) / 180);
  ctx.translate(-t.x, -t.y);
  ctx.drawImage(maskCanvas, 0, 0);
  ctx.restore();

  const nextAsset = await assets.loadFromDataUrl(work.toDataURL('image/png'));
  const cmd = replaceLayerAssetCommand(
    layer.id,
    layer.assetId,
    nextAsset.id,
    `擦除选区「${layer.name}」`
  );
  if (cmd) {
    await history.execute(cmd);
    showToast(`已擦除「${layer.name}」选区内像素`, 'success');
  }
  return true;
}

// @ts-check

import { assets } from '../core/assets.js';
import { doc } from '../core/document.js';
import {
  renderLayerToDocCanvas,
  renderVisibleCompositeCanvas,
} from '../core/export.js';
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

  const asset = assets.fromCanvas(crop);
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

  const nextAsset = assets.fromCanvas(work);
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

/**
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @returns {string}
 */
function rgbToHex(r, g, b) {
  const clamp = (/** @type {number} */ v) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

/**
 * Sample visible composited pixel color at document coordinate (docX, docY).
 * @param {number} docX
 * @param {number} docY
 * @returns {string|null}
 */
export function sampleVisibleColorAt(docX, docY) {
  const composite = renderVisibleCompositeCanvas();
  if (!composite) return null;
  const px = Math.floor(docX);
  const py = Math.floor(docY);
  if (px < 0 || py < 0 || px >= composite.width || py >= composite.height) {
    return null;
  }
  const ctx = composite.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const data = ctx.getImageData(px, py, 1, 1).data;
  if (data[3] < 16) return null;
  return rgbToHex(data[0], data[1], data[2]);
}

/**
 * Auto-sample median background color from a ring immediately outside the current selection.
 * Useful for quickly covering foreground text/objects with surrounding background color.
 * @returns {string}
 */
export function sampleSelectionBackgroundColor() {
  const bounds = selection.getBounds();
  const maskCanvas = selection.getMaskCanvas();
  const composite = renderVisibleCompositeCanvas();
  if (!bounds || !maskCanvas || !composite) return '#ffffff';

  const pad = 10;
  const x0 = Math.max(0, bounds.x - pad);
  const y0 = Math.max(0, bounds.y - pad);
  const x1 = Math.min(composite.width, bounds.x + bounds.w + pad);
  const y1 = Math.min(composite.height, bounds.y + bounds.h + pad);
  const rw = x1 - x0;
  const rh = y1 - y0;
  if (rw <= 0 || rh <= 0) return '#ffffff';

  const cctx = composite.getContext('2d', { willReadFrequently: true });
  const mctx = maskCanvas.getContext('2d', { willReadFrequently: true });
  if (!cctx || !mctx) return '#ffffff';

  const imgData = cctx.getImageData(x0, y0, rw, rh).data;
  const maskData = mctx.getImageData(x0, y0, rw, rh).data;

  /** @type {number[]} */
  const rs = [];
  /** @type {number[]} */
  const gs = [];
  /** @type {number[]} */
  const bs = [];

  const step = Math.max(1, Math.floor(Math.max(rw, rh) / 140));
  for (let y = 0; y < rh; y += step) {
    for (let x = 0; x < rw; x += step) {
      const idx = (y * rw + x) * 4;
      const maskA = maskData[idx + 3];
      const imgA = imgData[idx + 3];
      if (maskA >= 16 || imgA < 128) continue;
      // Prefer pixels within ~10px of the selection boundary (already bounded by x0..x1,y0..y1)
      rs.push(imgData[idx]);
      gs.push(imgData[idx + 1]);
      bs.push(imgData[idx + 2]);
    }
  }

  if (rs.length === 0) return '#ffffff';
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = Math.floor(rs.length / 2);
  return rgbToHex(rs[mid], gs[mid], bs[mid]);
}

/**
 * Fill the current selection with a solid color (typically sampled background color to cover foreground).
 * @param {{color: string, feather?: number, target?: 'layer'|'inplace'}} opts
 * @returns {Promise<boolean>}
 */
export async function fillSelectionWithColor({ color, feather = 0, target = 'layer' }) {
  if (!selection.hasSelection()) {
    showToast('请先建立选区', 'info');
    return false;
  }
  const maskCanvas = selection.getMaskCanvas();
  const state = doc.getState();
  if (!maskCanvas || state.width <= 0 || state.height <= 0) return false;

  const blurPx = Math.max(0, Math.min(32, Math.round(feather || 0)));

  // Build selection-clipped solid color canvas in document space
  const fillCanvas = document.createElement('canvas');
  fillCanvas.width = state.width;
  fillCanvas.height = state.height;
  const fctx = fillCanvas.getContext('2d');
  if (!fctx) return false;

  if (blurPx > 0) {
    fctx.filter = `blur(${blurPx}px)`;
  }
  fctx.drawImage(maskCanvas, 0, 0);
  fctx.filter = 'none';
  fctx.globalCompositeOperation = 'source-in';
  fctx.fillStyle = color;
  fctx.fillRect(0, 0, state.width, state.height);
  fctx.globalCompositeOperation = 'source-over';

  if (target === 'inplace') {
    const layer = doc.getActiveLayer();
    if (!layer || !layer.assetId) {
      showToast('请先选中一个图片图层', 'info');
      return false;
    }
    if (layer.locked) {
      showToast('当前图层已锁定，请解锁 🔒 或改选「新建遮盖层」', 'info');
      return false;
    }
    const asset = assets.get(layer.assetId);
    if (!asset) return false;

    const work = document.createElement('canvas');
    work.width = asset.width;
    work.height = asset.height;
    const ctx = work.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(asset.image, 0, 0);

    const t = layer.transform;
    ctx.save();
    if (t.flipX || t.flipY) {
      ctx.translate(t.flipX ? asset.width : 0, t.flipY ? asset.height : 0);
      ctx.scale(t.flipX ? -1 : 1, t.flipY ? -1 : 1);
    }
    ctx.scale(1 / (t.scaleX || 1), 1 / (t.scaleY || 1));
    if (t.angle) ctx.rotate((-t.angle * Math.PI) / 180);
    ctx.translate(-t.x, -t.y);
    ctx.drawImage(fillCanvas, 0, 0);
    ctx.restore();

    const nextAsset = assets.fromCanvas(work);
    const cmd = replaceLayerAssetCommand(
      layer.id,
      layer.assetId,
      nextAsset.id,
      `填充选区 ${color}`
    );
    if (cmd) {
      await history.execute(cmd);
      showToast(`已用 ${color} 填充「${layer.name}」选区`, 'success');
    }
    return true;
  }

  // Default: non-destructive cover layer above active layer
  const bounds = computeOpaqueBounds(fillCanvas, 1);
  if (bounds.w <= 0 || bounds.h <= 0) {
    showToast('选区为空，无法填充', 'info');
    return false;
  }
  const crop = document.createElement('canvas');
  crop.width = bounds.w;
  crop.height = bounds.h;
  const cctx = crop.getContext('2d');
  if (!cctx) return false;
  cctx.drawImage(
    fillCanvas,
    bounds.x,
    bounds.y,
    bounds.w,
    bounds.h,
    0,
    0,
    bounds.w,
    bounds.h
  );

  const asset = assets.fromCanvas(crop);
  const newLayer = createLayer({
    kind: 'raster',
    name: `填色遮盖 ${color.toUpperCase()}`,
    assetId: asset.id,
    transform: { x: bounds.x, y: bounds.y },
    locked: false,
  });
  const active = doc.getActiveLayer();
  const insertAt = active ? doc.getLayerIndex(active.id) + 1 : undefined;
  await history.execute(addLayerCommand(newLayer, insertAt));
  showToast(`已新建遮盖图层「${newLayer.name}」`, 'success');
  return true;
}

/**
 * Synchronously extract the active layer's selected pixels into a new unlocked layer
 * and clear the selection as a single undoable command, ready for immediate Free Transform (Ctrl+T).
 * @returns {import('../types.js').Layer|null}
 */
export function extractSelectionLayerForTransform() {
  if (!selection.hasSelection()) return null;
  const layer = doc.getActiveLayer();
  const maskCanvas = selection.getMaskCanvas();
  if (!layer || !layer.assetId || !maskCanvas) return null;

  const rendered = renderLayerToDocCanvas(layer);
  if (!rendered) return null;
  const rctx = rendered.getContext('2d');
  if (!rctx) return null;
  rctx.globalCompositeOperation = 'destination-in';
  rctx.drawImage(maskCanvas, 0, 0);
  rctx.globalCompositeOperation = 'source-over';

  const bounds = computeOpaqueBounds(rendered, 1);
  if (bounds.w <= 0 || bounds.h <= 0) {
    showToast('选区内没有可变换的像素', 'info');
    return null;
  }

  const crop = document.createElement('canvas');
  crop.width = bounds.w;
  crop.height = bounds.h;
  const cctx = crop.getContext('2d');
  if (!cctx) return null;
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

  const asset = assets.fromCanvas(crop);
  const newLayer = createLayer({
    kind: 'raster',
    name: `${layer.name} 选区变换`,
    assetId: asset.id,
    transform: { x: bounds.x, y: bounds.y },
    locked: false,
  });

  const prevActive = doc.getState().activeLayerId;
  const insertAt = doc.getLayerIndex(layer.id) + 1;
  const beforeSel = selection.snapshot();
  selection.clear();
  const afterSel = selection.snapshot();
  selection.restore(beforeSel);

  void history.execute({
    label: `提取选区变换「${layer.name}」`,
    do() {
      doc.insertLayer(newLayer, insertAt);
      selection.restore(afterSel);
    },
    undo() {
      doc.removeLayer(newLayer.id);
      if (prevActive && doc.getLayer(prevActive)) {
        doc.selectLayer(prevActive);
      }
      selection.restore(beforeSel);
    },
  });

  return doc.getLayer(newLayer.id) ?? null;
}

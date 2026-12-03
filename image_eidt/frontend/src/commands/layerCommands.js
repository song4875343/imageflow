// @ts-check

import { assets } from '../core/assets.js';
import { doc } from '../core/document.js';
import { drawLayerOnContext } from '../core/export.js';
import {
  cloneLayer,
  cloneTransform,
  createLayer,
  nextLayerId,
} from '../core/layer.js';
import { composeImageWithMask, computeOpaqueBounds } from '../core/raster.js';

/**
 * Add a layer at the given z-index (default: top).
 * @param {import('../types.js').Layer} layer
 * @param {number} [index]
 * @returns {import('../types.js').Command}
 */
export function addLayerCommand(layer, index) {
  const snapshot = cloneLayer(layer);
  const prevActive = doc.getState().activeLayerId;
  return {
    label: `添加图层「${snapshot.name}」`,
    do() {
      doc.insertLayer(cloneLayer(snapshot), index);
    },
    undo() {
      doc.removeLayer(snapshot.id);
      if (prevActive) doc.selectLayer(prevActive);
    },
  };
}

/**
 * Delete a layer by id.
 * @param {string} layerId
 * @returns {import('../types.js').Command|null}
 */
export function deleteLayerCommand(layerId) {
  const existing = doc.getLayer(layerId);
  const index = doc.getLayerIndex(layerId);
  if (!existing || index === -1) return null;

  const snapshot = cloneLayer(existing);
  const prevState = doc.getState();
  const prevMainId = prevState.mainLayerId;
  const prevWidth = prevState.width;
  const prevHeight = prevState.height;

  return {
    label: `删除图层「${snapshot.name}」`,
    do() {
      doc.removeLayer(snapshot.id);
    },
    undo() {
      doc.insertLayer(cloneLayer(snapshot), index);
      if (prevMainId === snapshot.id) {
        doc.setMainLayer(prevMainId, { width: prevWidth, height: prevHeight });
      }
      doc.selectLayer(snapshot.id);
    },
  };
}

/**
 * Move a layer to a new z-index (0 = bottom, layers.length - 1 = top).
 * @param {string} layerId
 * @param {number} toIndex
 * @returns {import('../types.js').Command|null}
 */
export function reorderLayerCommand(layerId, toIndex) {
  const fromIndex = doc.getLayerIndex(layerId);
  const layer = doc.getLayer(layerId);
  const total = doc.getState().layers.length;
  if (!layer || fromIndex === -1) return null;
  const clamped = Math.max(0, Math.min(total - 1, toIndex));
  if (fromIndex === clamped) return null;

  return {
    label: `调整图层顺序「${layer.name}」`,
    do() {
      doc.moveLayer(layerId, clamped);
    },
    undo() {
      doc.moveLayer(layerId, fromIndex);
    },
  };
}

/**
 * Toggle visibility of a layer.
 * @param {string} layerId
 * @returns {import('../types.js').Command|null}
 */
export function toggleVisibilityCommand(layerId) {
  const layer = doc.getLayer(layerId);
  if (!layer) return null;
  const before = layer.visible;
  const after = !before;
  return {
    label: `${after ? '显示' : '隐藏'}图层「${layer.name}」`,
    do() {
      doc.updateLayer(layerId, { visible: after });
    },
    undo() {
      doc.updateLayer(layerId, { visible: before });
    },
  };
}

/**
 * Toggle lock state of a layer.
 * @param {string} layerId
 * @returns {import('../types.js').Command|null}
 */
export function toggleLockCommand(layerId) {
  const layer = doc.getLayer(layerId);
  if (!layer) return null;
  const before = layer.locked;
  const after = !before;
  return {
    label: `${after ? '锁定' : '解锁'}图层「${layer.name}」`,
    do() {
      doc.updateLayer(layerId, { locked: after });
    },
    undo() {
      doc.updateLayer(layerId, { locked: before });
    },
  };
}

/**
 * Set a layer as the document's main layer (⭐).
 * @param {string} layerId
 * @returns {import('../types.js').Command|null}
 */
export function setMainLayerCommand(layerId) {
  const layer = doc.getLayer(layerId);
  const state = doc.getState();
  if (!layer || state.mainLayerId === layerId) return null;

  const prevMainId = state.mainLayerId;
  const prevSize = { width: state.width, height: state.height };
  const asset = assets.get(layer.assetId);
  const nextSize = asset
    ? { width: asset.width, height: asset.height }
    : prevSize;

  return {
    label: `设为主图「${layer.name}」`,
    do() {
      doc.setMainLayer(layerId, nextSize);
      doc.selectLayer(layerId);
    },
    undo() {
      doc.setMainLayer(prevMainId, prevSize);
      if (prevMainId) doc.selectLayer(prevMainId);
    },
  };
}

/**
 * Update a layer's transform (e.g. after Move drag, nudge, or align).
 * @param {string} layerId
 * @param {import('../types.js').LayerTransform} beforeTransform
 * @param {import('../types.js').LayerTransform} afterTransform
 * @param {string} [label]
 * @returns {import('../types.js').Command|null}
 */
export function setLayerTransformCommand(
  layerId,
  beforeTransform,
  afterTransform,
  label
) {
  const layer = doc.getLayer(layerId);
  if (!layer) return null;
  const before = cloneTransform(beforeTransform);
  const after = cloneTransform(afterTransform);
  if (
    before.x === after.x &&
    before.y === after.y &&
    before.scaleX === after.scaleX &&
    before.scaleY === after.scaleY &&
    before.angle === after.angle &&
    before.flipX === after.flipX &&
    before.flipY === after.flipY
  ) {
    return null;
  }
  return {
    label: label || `移动图层「${layer.name}」`,
    do() {
      doc.updateLayer(layerId, { transform: cloneTransform(after) });
    },
    undo() {
      doc.updateLayer(layerId, { transform: cloneTransform(before) });
    },
  };
}

/**
 * Update layer opacity.
 * @param {string} layerId
 * @param {number} beforeOpacity
 * @param {number} afterOpacity
 * @returns {import('../types.js').Command|null}
 */
export function setLayerOpacityCommand(layerId, beforeOpacity, afterOpacity) {
  const layer = doc.getLayer(layerId);
  if (!layer || beforeOpacity === afterOpacity) return null;
  const clamped = Math.max(0, Math.min(1, afterOpacity));
  return {
    label: `调整不透明度「${layer.name}」`,
    do() {
      doc.updateLayer(layerId, { opacity: clamped });
    },
    undo() {
      doc.updateLayer(layerId, { opacity: beforeOpacity });
    },
  };
}

/**
 * Replace a layer's raster asset (and optionally transform) atomically.
 * @param {string} layerId
 * @param {string|null} beforeAssetId
 * @param {string|null} afterAssetId
 * @param {string} [label]
 * @param {{before: import('../types.js').LayerTransform, after: import('../types.js').LayerTransform}} [transformPair]
 * @returns {import('../types.js').Command|null}
 */
export function replaceLayerAssetCommand(
  layerId,
  beforeAssetId,
  afterAssetId,
  label,
  transformPair
) {
  const layer = doc.getLayer(layerId);
  if (!layer) return null;
  const beforeT = transformPair ? cloneTransform(transformPair.before) : null;
  const afterT = transformPair ? cloneTransform(transformPair.after) : null;
  return {
    label: label || `修改像素「${layer.name}」`,
    do() {
      doc.updateLayer(layerId, {
        assetId: afterAssetId,
        ...(afterT ? { transform: cloneTransform(afterT) } : {}),
      });
    },
    undo() {
      doc.updateLayer(layerId, {
        assetId: beforeAssetId,
        ...(beforeT ? { transform: cloneTransform(beforeT) } : {}),
      });
    },
  };
}

/**
 * Replace a layer's mask asset atomically.
 * @param {string} layerId
 * @param {string|null} beforeMaskId
 * @param {string|null} afterMaskId
 * @param {string} [label]
 * @returns {import('../types.js').Command|null}
 */
export function replaceLayerMaskCommand(
  layerId,
  beforeMaskId,
  afterMaskId,
  label
) {
  const layer = doc.getLayer(layerId);
  if (!layer) return null;
  return {
    label: label || `编辑图层蒙版「${layer.name}」`,
    do() {
      doc.updateLayer(layerId, { maskAssetId: afterMaskId });
    },
    undo() {
      doc.updateLayer(layerId, { maskAssetId: beforeMaskId });
    },
  };
}

/**
 * Duplicate a layer as an unlocked copy directly above it (Ctrl+J when no selection).
 * @param {string} layerId
 * @returns {import('../types.js').Command|null}
 */
export function duplicateLayerCommand(layerId) {
  const source = doc.getLayer(layerId);
  const idx = doc.getLayerIndex(layerId);
  if (!source || idx === -1) return null;
  const copy = cloneLayer(source);
  copy.id = nextLayerId();
  copy.name = `${source.name} 副本`;
  copy.locked = false;
  copy.visible = true;
  return addLayerCommand(copy, idx + 1);
}

/**
 * Crop a layer's raster asset to its non-transparent opaque bounds (updating x/y so visual position stays fixed).
 * @param {string} layerId
 * @returns {Promise<import('../types.js').Command|null>}
 */
export async function buildCropLayerToContentCommand(layerId) {
  const layer = doc.getLayer(layerId);
  if (!layer || !layer.assetId) return null;
  const asset = assets.get(layer.assetId);
  if (!asset) return null;

  const bounds = computeOpaqueBounds(asset.image, 1);
  if (
    bounds.w <= 0 ||
    bounds.h <= 0 ||
    (bounds.x === 0 &&
      bounds.y === 0 &&
      bounds.w === asset.width &&
      bounds.h === asset.height)
  ) {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = bounds.w;
  canvas.height = bounds.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(
    asset.image,
    bounds.x,
    bounds.y,
    bounds.w,
    bounds.h,
    0,
    0,
    bounds.w,
    bounds.h
  );
  const nextAsset = assets.fromCanvas(canvas);

  const before = cloneTransform(layer.transform);
  const rad = (before.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dxLocal = (before.flipX ? asset.width - (bounds.x + bounds.w) : bounds.x) * before.scaleX;
  const dyLocal = (before.flipY ? asset.height - (bounds.y + bounds.h) : bounds.y) * before.scaleY;
  const after = {
    ...before,
    x: Math.round(before.x + dxLocal * cos - dyLocal * sin),
    y: Math.round(before.y + dxLocal * sin + dyLocal * cos),
  };

  return replaceLayerAssetCommand(
    layer.id,
    layer.assetId,
    nextAsset.id,
    `裁到内容「${layer.name}」`,
    { before, after }
  );
}

/**
 * Merge >= 2 non-main image layers into a single flattened RGBA layer (Ctrl+E).
 * @param {string[]} layerIds
 * @returns {Promise<import('../types.js').Command|null>}
 */
export async function buildMergeLayersCommand(layerIds) {
  const state = doc.getState();
  const candidates = state.layers
    .map((layer, index) => ({ layer, index }))
    .filter(
      ({ layer }) =>
        layerIds.includes(layer.id) &&
        layer.id !== state.mainLayerId &&
        Boolean(layer.assetId)
    );
  if (candidates.length < 2) return null;

  const canvas = document.createElement('canvas');
  canvas.width = state.width;
  canvas.height = state.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  for (const { layer } of candidates) {
    drawLayerOnContext(ctx, layer);
  }

  const bounds = computeOpaqueBounds(canvas, 1);
  const crop = document.createElement('canvas');
  crop.width = Math.max(1, bounds.w);
  crop.height = Math.max(1, bounds.h);
  const cctx = crop.getContext('2d');
  if (!cctx) return null;
  cctx.drawImage(
    canvas,
    bounds.x,
    bounds.y,
    crop.width,
    crop.height,
    0,
    0,
    crop.width,
    crop.height
  );

  const mergedAsset = assets.fromCanvas(crop);
  const topIndex = candidates[candidates.length - 1].index;
  const mergedLayer = createLayer({
    kind: 'raster',
    name: `合并图层（${candidates.length}）`,
    assetId: mergedAsset.id,
    transform: { x: bounds.x, y: bounds.y },
    locked: false,
  });

  const removedSnapshots = candidates.map(({ layer, index }) => ({
    layer: cloneLayer(layer),
    index,
  }));

  return {
    label: `合并 ${candidates.length} 个图层`,
    do() {
      // Remove from highest index downward so indices stay valid
      for (let i = removedSnapshots.length - 1; i >= 0; i--) {
        doc.removeLayer(removedSnapshots[i].layer.id);
      }
      const insertIdx = Math.max(0, topIndex - (removedSnapshots.length - 1));
      doc.insertLayer(cloneLayer(mergedLayer), insertIdx);
    },
    undo() {
      doc.removeLayer(mergedLayer.id);
      for (const item of removedSnapshots) {
        doc.insertLayer(cloneLayer(item.layer), item.index);
      }
      doc.selectLayer(removedSnapshots[removedSnapshots.length - 1].layer.id);
    },
  };
}

/**
 * Bake a layer's mask into its pixels (hidden areas become transparent) and drop the mask.
 * @param {string} layerId
 * @returns {import('../types.js').Command|null}
 */
export function applyLayerMaskCommand(layerId) {
  const layer = doc.getLayer(layerId);
  const asset = layer?.assetId ? assets.get(layer.assetId) : null;
  const mask = layer?.maskAssetId ? assets.get(layer.maskAssetId) : null;
  if (!layer || !asset || !mask) return null;
  const baked = assets.fromCanvas(composeImageWithMask(asset.image, mask.image));
  const beforeAssetId = layer.assetId;
  const beforeMaskId = layer.maskAssetId;
  return {
    label: `应用图层蒙版「${layer.name}」`,
    do() {
      doc.updateLayer(layerId, { assetId: baked.id, maskAssetId: null });
    },
    undo() {
      doc.updateLayer(layerId, { assetId: beforeAssetId, maskAssetId: beforeMaskId });
    },
  };
}

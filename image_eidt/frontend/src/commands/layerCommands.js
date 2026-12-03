// @ts-check

import { assets } from '../core/assets.js';
import { doc } from '../core/document.js';
import { cloneLayer, cloneTransform } from '../core/layer.js';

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

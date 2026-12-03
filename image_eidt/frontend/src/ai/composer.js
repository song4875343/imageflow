// @ts-check

import { assets } from '../core/assets.js';
import { doc } from '../core/document.js';
import { exportLayerDataUrl } from '../core/export.js';
import { createStore } from '../state/store.js';

/**
 * @typedef ReferenceItem
 * @property {string} id
 * @property {string} name
 * @property {string} dataUrl
 * @property {string|null} backendAssetId
 */

/**
 * @typedef ComposerState
 * @property {string} prompt
 * @property {ReferenceItem[]} references
 * @property {number} count
 */

/** @type {ComposerState} */
const initialComposerState = {
  prompt: '',
  references: [],
  count: 1,
};

export const composerStore = createStore(initialComposerState);

let refSeq = 1;

export const composer = {
  getState() {
    return composerStore.getState();
  },

  /**
   * @template S
   * @param {(s: ComposerState) => S} selector
   * @param {(val: S, prev: S) => void} cb
   */
  subscribe(selector, cb) {
    return composerStore.subscribe(selector, cb);
  },

  /** @param {string} prompt */
  setPrompt(prompt) {
    composerStore.setState({ prompt });
  },

  /** @param {number} count */
  setCount(count) {
    composerStore.setState({ count: Math.max(1, Math.min(4, Math.round(count))) });
  },

  /**
   * Add a reference image from raw data URL.
   * @param {{name: string, dataUrl: string, backendAssetId?: string|null}} item
   */
  addReference(item) {
    composerStore.setState((prev) => ({
      ...prev,
      references: [
        ...prev.references,
        {
          id: `ref-${Date.now().toString(36)}-${refSeq++}`,
          name: item.name,
          dataUrl: item.dataUrl,
          backendAssetId: item.backendAssetId ?? null,
        },
      ],
    }));
  },

  /**
   * Add an existing document layer as a numbered reference image (dragged from Layers panel or clicked).
   * @param {string} layerId
   * @returns {boolean}
   */
  addLayerAsReference(layerId) {
    const layer = doc.getLayer(layerId);
    if (!layer || !layer.assetId) return false;
    const dataUrl = exportLayerDataUrl(layer.id);
    if (!dataUrl) return false;
    const asset = assets.get(layer.assetId);
    this.addReference({
      name: layer.name,
      dataUrl,
      backendAssetId: asset?.backendAssetId ?? null,
    });
    return true;
  },

  /** @param {string} refId */
  removeReference(refId) {
    composerStore.setState((prev) => ({
      ...prev,
      references: prev.references.filter((r) => r.id !== refId),
    }));
  },

  clearReferences() {
    composerStore.setState({ references: [] });
  },
};

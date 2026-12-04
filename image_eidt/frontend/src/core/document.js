// @ts-check

import { createStore } from '../state/store.js';

/** @type {import('../types.js').DocumentState} */
const initialDocState = {
  width: 0,
  height: 0,
  layers: [],
  mainLayerId: null,
  activeLayerId: null,
  selectedLayerIds: [],
  revision: 0,
};

export const documentStore = createStore(initialDocState);

export const doc = {
  /** @returns {import('../types.js').DocumentState} */
  getState() {
    return documentStore.getState();
  },

  /** @returns {boolean} */
  hasDocument() {
    const s = documentStore.getState();
    return s.width > 0 && s.height > 0 && s.layers.length > 0;
  },

  /**
   * @param {string|null} id
   * @returns {import('../types.js').Layer|undefined}
   */
  getLayer(id) {
    if (!id) return undefined;
    return documentStore.getState().layers.find((l) => l.id === id);
  },

  /**
   * @param {string} id
   * @returns {number}
   */
  getLayerIndex(id) {
    return documentStore.getState().layers.findIndex((l) => l.id === id);
  },

  /** @returns {import('../types.js').Layer|undefined} */
  getActiveLayer() {
    return this.getLayer(documentStore.getState().activeLayerId);
  },

  /** @returns {import('../types.js').Layer|undefined} */
  getMainLayer() {
    return this.getLayer(documentStore.getState().mainLayerId);
  },

  /**
   * Reset the document with a new main image layer.
   * @param {{width: number, height: number, mainLayer: import('../types.js').Layer}} opts
   */
  resetDocument({ width, height, mainLayer }) {
    documentStore.setState((prev) => ({
      width,
      height,
      layers: [mainLayer],
      mainLayerId: mainLayer.id,
      activeLayerId: mainLayer.id,
      selectedLayerIds: [mainLayer.id],
      revision: prev.revision + 1,
    }));
  },

  /**
   * Insert a layer at the given z-index (default: top).
   * @param {import('../types.js').Layer} layer
   * @param {number} [index]
   */
  insertLayer(layer, index) {
    documentStore.setState((prev) => {
      const layers = prev.layers.slice();
      const target =
        typeof index === 'number'
          ? Math.max(0, Math.min(layers.length, index))
          : layers.length;
      layers.splice(target, 0, layer);
      return {
        ...prev,
        layers,
        activeLayerId: layer.id,
        selectedLayerIds: [layer.id],
        revision: prev.revision + 1,
      };
    });
  },

  /**
   * Remove a layer by id.
   * @param {string} id
   * @returns {{layer: import('../types.js').Layer, index: number}|null}
   */
  removeLayer(id) {
    const prev = documentStore.getState();
    const index = prev.layers.findIndex((l) => l.id === id);
    if (index === -1) return null;
    const removed = prev.layers[index];
    const layers = prev.layers.filter((l) => l.id !== id);
    const remainingSelected = prev.selectedLayerIds.filter((sid) => sid !== id);
    let nextActive = prev.activeLayerId === id ? null : prev.activeLayerId;
    if (!nextActive && layers.length > 0) {
      nextActive = layers[Math.min(index, layers.length - 1)].id;
    }
    const nextMain =
      prev.mainLayerId === id
        ? layers[0]?.id ?? null
        : prev.mainLayerId;

    documentStore.setState({
      ...prev,
      layers,
      mainLayerId: nextMain,
      activeLayerId: nextActive,
      selectedLayerIds:
        remainingSelected.length > 0
          ? remainingSelected
          : nextActive
            ? [nextActive]
            : [],
      revision: prev.revision + 1,
    });
    return { layer: removed, index };
  },

  /**
   * Update properties of an existing layer.
   * @param {string} id
   * @param {Partial<import('../types.js').Layer>} patch
   */
  updateLayer(id, patch) {
    documentStore.setState((prev) => {
      let changed = false;
      const layers = prev.layers.map((layer) => {
        if (layer.id !== id) return layer;
        changed = true;
        return {
          ...layer,
          ...patch,
          transform: patch.transform
            ? { ...layer.transform, ...patch.transform }
            : layer.transform,
        };
      });
      if (!changed) return prev;
      return {
        ...prev,
        layers,
        revision: prev.revision + 1,
      };
    });
  },

  /**
   * Move a layer to a new z-index (0 = bottom, layers.length - 1 = top).
   * @param {string} id
   * @param {number} toIndex
   */
  moveLayer(id, toIndex) {
    documentStore.setState((prev) => {
      const fromIndex = prev.layers.findIndex((l) => l.id === id);
      if (fromIndex === -1) return prev;
      const clamped = Math.max(0, Math.min(prev.layers.length - 1, toIndex));
      if (fromIndex === clamped) return prev;
      const layers = prev.layers.slice();
      const [item] = layers.splice(fromIndex, 1);
      layers.splice(clamped, 0, item);
      return {
        ...prev,
        layers,
        revision: prev.revision + 1,
      };
    });
  },

  /**
   * Set the main layer id and optionally update document canvas dimensions.
   * @param {string|null} id
   * @param {{width: number, height: number}} [size]
   */
  setMainLayer(id, size) {
    documentStore.setState((prev) => ({
      ...prev,
      mainLayerId: id,
      width: size ? size.width : prev.width,
      height: size ? size.height : prev.height,
      revision: prev.revision + 1,
    }));
  },

  /**
   * Select an active layer.
   * @param {string|null} id
   * @param {'replace'|'toggle'|'range'} [mode]
   */
  selectLayer(id, mode = 'replace') {
    documentStore.setState((prev) => {
      if (!id) {
        return { ...prev, activeLayerId: null, selectedLayerIds: [] };
      }
      if (!prev.layers.some((l) => l.id === id)) return prev;

      if (mode === 'toggle') {
        const exists = prev.selectedLayerIds.includes(id);
        let nextSelected = exists
          ? prev.selectedLayerIds.filter((sid) => sid !== id)
          : [...prev.selectedLayerIds, id];
        if (nextSelected.length === 0) nextSelected = [id];
        return {
          ...prev,
          activeLayerId: id,
          selectedLayerIds: nextSelected,
        };
      }

      if (mode === 'range' && prev.activeLayerId) {
        const a = prev.layers.findIndex((l) => l.id === prev.activeLayerId);
        const b = prev.layers.findIndex((l) => l.id === id);
        if (a !== -1 && b !== -1) {
          const [start, end] = a < b ? [a, b] : [b, a];
          const rangeIds = prev.layers.slice(start, end + 1).map((l) => l.id);
          return {
            ...prev,
            activeLayerId: id,
            selectedLayerIds: rangeIds,
          };
        }
      }

      return {
        ...prev,
        activeLayerId: id,
        selectedLayerIds: [id],
      };
    });
  },

  /**
   * @template S
   * @param {(s: import('../types.js').DocumentState) => S} selector
   * @param {(val: S, prev: S) => void} cb
   */
  subscribe(selector, cb) {
    return documentStore.subscribe(selector, cb);
  },
};

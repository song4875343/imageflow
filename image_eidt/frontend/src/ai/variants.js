// @ts-check

import { setCustomOverlayDrawer } from '../render/overlays/brushCursor.js';
import { renderer } from '../render/renderer.js';
import { createStore } from '../state/store.js';

/**
 * @typedef CandidateItem
 * @property {string} id
 * @property {string} backendAssetId
 * @property {import('../types.js').Box} contextBox
 * @property {number} width
 * @property {number} height
 * @property {number} sourceIndex
 * @property {string} imageData
 */

/**
 * @typedef FusedPreview
 * @property {string} backendAssetId
 * @property {string} imageData
 * @property {HTMLImageElement} image
 * @property {import('../types.js').Box} overlay
 * @property {{moved: boolean, dx: number, dy: number}} alignment
 * @property {string} label
 */

/**
 * @typedef VariantsState
 * @property {'local'|'full'} mode
 * @property {string|null} baseBackendAssetId
 * @property {string|null} selectionBackendAssetId
 * @property {import('../types.js').Box|null} box
 * @property {string} modelLabel
 * @property {CandidateItem[]} candidates
 * @property {string|null} selectedId
 * @property {import('../types.js').FuseParams} fuseParams
 * @property {FusedPreview|null} preview
 * @property {boolean} fusing
 * @property {boolean} comparingOriginal
 */

/** @type {import('../types.js').FuseParams} */
export const DEFAULT_FUSE_PARAMS = {
  method: 'confidence',
  feather: 6,
  toneStrength: 1.0,
  align: true,
};

/** @type {VariantsState} */
const initialVariantsState = {
  mode: 'local',
  baseBackendAssetId: null,
  selectionBackendAssetId: null,
  box: null,
  modelLabel: '',
  candidates: [],
  selectedId: null,
  fuseParams: { ...DEFAULT_FUSE_PARAMS },
  preview: null,
  fusing: false,
  comparingOriginal: false,
};

export const variantsStore = createStore(initialVariantsState);

/**
 * Render the active candidate/fused preview directly onto the canvas (unless user holds "对比原图").
 */
function syncPreviewOverlay() {
  const s = variantsStore.getState();
  if (!s.preview || s.comparingOriginal) {
    setCustomOverlayDrawer(null);
    renderer.requestRender();
    return;
  }
  const preview = s.preview;
  setCustomOverlayDrawer((ctx) => {
    ctx.drawImage(
      preview.image,
      preview.overlay.x,
      preview.overlay.y,
      preview.overlay.w,
      preview.overlay.h
    );
  });
  renderer.requestRender();
}

export const variants = {
  getState() {
    return variantsStore.getState();
  },

  /**
   * @template S
   * @param {(s: VariantsState) => S} selector
   * @param {(val: S, prev: S) => void} cb
   */
  subscribe(selector, cb) {
    return variantsStore.subscribe(selector, cb);
  },

  /**
   * Replace the current candidate set after a generation job finishes.
   * @param {{
   *   mode: 'local'|'full',
   *   baseBackendAssetId: string|null,
   *   selectionBackendAssetId: string|null,
   *   box: import('../types.js').Box|null,
   *   modelLabel: string,
   *   candidates: CandidateItem[],
   * }} batch
   */
  setBatch(batch) {
    const firstId = batch.candidates[0]?.id ?? null;
    variantsStore.setState({
      mode: batch.mode,
      baseBackendAssetId: batch.baseBackendAssetId,
      selectionBackendAssetId: batch.selectionBackendAssetId,
      box: batch.box,
      modelLabel: batch.modelLabel,
      candidates: batch.candidates,
      selectedId: firstId,
      fuseParams: { ...DEFAULT_FUSE_PARAMS },
      preview: null,
      fusing: false,
      comparingOriginal: false,
    });
    syncPreviewOverlay();
  },

  /** @param {string} id */
  selectCandidate(id) {
    variantsStore.setState({ selectedId: id, preview: null });
    syncPreviewOverlay();
  },

  /** @param {Partial<import('../types.js').FuseParams>} patch */
  updateFuseParams(patch) {
    variantsStore.setState((prev) => ({
      ...prev,
      fuseParams: { ...prev.fuseParams, ...patch },
    }));
  },

  /** @param {FusedPreview|null} preview */
  setPreview(preview) {
    variantsStore.setState({ preview, fusing: false });
    syncPreviewOverlay();
  },

  /** @param {boolean} fusing */
  setFusing(fusing) {
    variantsStore.setState({ fusing });
  },

  /** @param {boolean} comparing */
  setComparingOriginal(comparing) {
    variantsStore.setState({ comparingOriginal: comparing });
    syncPreviewOverlay();
  },

  clear() {
    variantsStore.setState({
      candidates: [],
      selectedId: null,
      preview: null,
      fusing: false,
      comparingOriginal: false,
    });
    syncPreviewOverlay();
  },

  /** @returns {CandidateItem|null} */
  getSelectedCandidate() {
    const s = variantsStore.getState();
    return s.candidates.find((c) => c.id === s.selectedId) || null;
  },
};

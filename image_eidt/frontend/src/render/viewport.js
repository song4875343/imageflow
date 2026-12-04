// @ts-check

import { appStore } from '../state/store.js';

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 16;

/** @type {Set<() => void>} */
const listeners = new Set();

const state = {
  zoom: 1,
  tx: 0,
  ty: 0,
  stageWidth: 800,
  stageHeight: 600,
  docWidth: 0,
  docHeight: 0,
};

function notify() {
  appStore.setState({ zoom: state.zoom });
  for (const fn of listeners) {
    fn();
  }
}

/**
 * @param {number} z
 * @returns {number}
 */
function clampZoom(z) {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
}

export const viewport = {
  getState() {
    return { ...state };
  },

  /**
   * @param {() => void} fn
   * @returns {() => void}
   */
  subscribe(fn) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },

  /**
   * @param {number} width
   * @param {number} height
   */
  setStageSize(width, height) {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (w === state.stageWidth && h === state.stageHeight) return;
    const prevCenterX = state.stageWidth / 2;
    const prevCenterY = state.stageHeight / 2;
    const docCenter = this.screenToDoc(prevCenterX, prevCenterY);
    state.stageWidth = w;
    state.stageHeight = h;
    if (state.docWidth > 0 && state.docHeight > 0) {
      state.tx = w / 2 - docCenter.x * state.zoom;
      state.ty = h / 2 - docCenter.y * state.zoom;
    }
    notify();
  },

  /**
   * @param {number} width
   * @param {number} height
   */
  setDocumentSize(width, height) {
    state.docWidth = Math.max(0, Math.round(width));
    state.docHeight = Math.max(0, Math.round(height));
    appStore.setState({
      canvasSize:
        state.docWidth > 0 && state.docHeight > 0
          ? { width: state.docWidth, height: state.docHeight }
          : null,
    });
  },

  /**
   * @param {number} sx
   * @param {number} sy
   * @returns {{x: number, y: number}}
   */
  screenToDoc(sx, sy) {
    return {
      x: (sx - state.tx) / state.zoom,
      y: (sy - state.ty) / state.zoom,
    };
  },

  /**
   * @param {number} dx
   * @param {number} dy
   * @returns {{x: number, y: number}}
   */
  docToScreen(dx, dy) {
    return {
      x: dx * state.zoom + state.tx,
      y: dy * state.zoom + state.ty,
    };
  },

  /**
   * Zoom to a target scale around an optional screen-space anchor point.
   * @param {number} nextZoom
   * @param {number} [anchorX]
   * @param {number} [anchorY]
   */
  setZoom(nextZoom, anchorX = state.stageWidth / 2, anchorY = state.stageHeight / 2) {
    const clamped = clampZoom(nextZoom);
    const docPt = this.screenToDoc(anchorX, anchorY);
    state.zoom = clamped;
    state.tx = anchorX - docPt.x * clamped;
    state.ty = anchorY - docPt.y * clamped;
    notify();
  },

  /**
   * Zoom by a multiplicative factor around a screen anchor point.
   * @param {number} factor
   * @param {number} [anchorX]
   * @param {number} [anchorY]
   */
  zoomBy(factor, anchorX, anchorY) {
    this.setZoom(state.zoom * factor, anchorX, anchorY);
  },

  /**
   * Pan the viewport by screen-space deltas.
   * @param {number} dxScreen
   * @param {number} dyScreen
   */
  panBy(dxScreen, dyScreen) {
    state.tx += dxScreen;
    state.ty += dyScreen;
    notify();
  },

  /**
   * Fit the entire document nicely inside the stage.
   * @param {number} [padding]
   */
  fitToScreen(padding = 36) {
    if (state.docWidth <= 0 || state.docHeight <= 0) return;
    const availW = Math.max(40, state.stageWidth - padding * 2);
    const availH = Math.max(40, state.stageHeight - padding * 2);
    const z = clampZoom(Math.min(availW / state.docWidth, availH / state.docHeight, 4));
    state.zoom = z;
    state.tx = (state.stageWidth - state.docWidth * z) / 2;
    state.ty = (state.stageHeight - state.docHeight * z) / 2;
    notify();
  },

  /** Reset zoom to 100% centered on the document. */
  reset100() {
    if (state.docWidth <= 0 || state.docHeight <= 0) {
      this.setZoom(1);
      return;
    }
    state.zoom = 1;
    state.tx = (state.stageWidth - state.docWidth) / 2;
    state.ty = (state.stageHeight - state.docHeight) / 2;
    notify();
  },

  /** @returns {[number, number, number, number, number, number]} */
  toFabricTransform() {
    return [state.zoom, 0, 0, state.zoom, state.tx, state.ty];
  },
};

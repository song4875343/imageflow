// @ts-check

/**
 * Minimal reactive store with selector-based subscriptions.
 * @template T
 * @param {T} initialState
 */
export function createStore(initialState) {
  let state = initialState;
  /** @type {Set<() => void>} */
  const listeners = new Set();

  return {
    /** @returns {T} */
    getState() {
      return state;
    },

    /**
     * @param {Partial<T> | ((prev: T) => T)} updater
     */
    setState(updater) {
      const next =
        typeof updater === 'function'
          ? /** @type {(prev: T) => T} */ (updater)(state)
          : { ...state, ...updater };
      if (Object.is(next, state)) return;
      state = next;
      for (const listener of listeners) {
        listener();
      }
    },

    /**
     * @template S
     * @param {(s: T) => S} selector
     * @param {(value: S, prevValue: S) => void} callback
     * @returns {() => void}
     */
    subscribe(selector, callback) {
      let current = selector(state);
      const listener = () => {
        const next = selector(state);
        if (!Object.is(next, current)) {
          const prev = current;
          current = next;
          callback(next, prev);
        }
      };
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** @type {import('../types.js').AppState} */
const initialAppState = {
  workspace: 'editor',
  theme: 'dark',
  panelsVisible: true,
  showLayerOutline: true,
  showContextBar: true,
  activeToolId: 'move',
  toolHint: '拖动移动 · 方向键 1px · Shift+方向键 10px',
  autoSelectLayer: false,
  selectionOp: 'replace',
  selectionFeather: 0,
  lassoMode: 'freehand',
  selectBrushMode: 'add',
  selectBrushSize: 36,
  colorSelectTolerance: 32,
  colorSelectExpand: 1,
  colorSelectColor: null,
  eraserBrush: { size: 36, opacity: 1, flow: 1, hardness: 0.8 },
  maskBrush: { size: 40, opacity: 0.3, flow: 0.3, hardness: 0.3 },
  maskBrushMode: 'hide',
  maskOverlayMode: 'stroke',
  perspectiveGridDivisions: 4,
  annotateMode: 'freehand',
  annotateColor: '#ef4444',
  annotateLineWidth: 4,
  textFontSize: 28,
  markerNextNumber: 1,
  zoom: 1,
  canvasSize: null,
  jobStatus: '就绪',
  canUndo: false,
  canRedo: false,
  undoLabel: '',
  redoLabel: '',
};

export const appStore = createStore(initialAppState);

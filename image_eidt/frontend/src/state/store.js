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
  activeToolId: 'move',
  zoom: 1,
  canvasSize: null,
  jobStatus: '就绪',
};

export const appStore = createStore(initialAppState);

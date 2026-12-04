// @ts-check

import { appStore } from '../state/store.js';

const MAX_HISTORY_STEPS = 100;

/** @type {import('../types.js').Command[]} */
const undoStack = [];
/** @type {import('../types.js').Command[]} */
const redoStack = [];

function syncStore() {
  appStore.setState({
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    undoLabel: undoStack.length > 0 ? undoStack[undoStack.length - 1].label : '',
    redoLabel: redoStack.length > 0 ? redoStack[redoStack.length - 1].label : '',
  });
}

/**
 * @param {any} value
 * @returns {value is Promise<any>}
 */
function isPromiseLike(value) {
  return Boolean(value && typeof value.then === 'function');
}

export const history = {
  /**
   * Execute a command and record it on the undo stack.
   * Synchronous commands commit immediately in the same tick.
   * @param {import('../types.js').Command} command
   * @returns {Promise<void>}
   */
  execute(command) {
    const finalize = () => {
      undoStack.push(command);
      if (undoStack.length > MAX_HISTORY_STEPS) {
        undoStack.shift();
      }
      redoStack.length = 0;
      syncStore();
    };
    const res = command.do();
    if (isPromiseLike(res)) {
      return res.then(finalize);
    }
    finalize();
    return Promise.resolve();
  },

  /** @returns {Promise<string|null>} Label of undone command, or null */
  undo() {
    const cmd = undoStack.pop();
    if (!cmd) return Promise.resolve(null);
    const finalize = () => {
      redoStack.push(cmd);
      syncStore();
      return cmd.label;
    };
    const res = cmd.undo();
    if (isPromiseLike(res)) {
      return res.then(finalize);
    }
    return Promise.resolve(finalize());
  },

  /** @returns {Promise<string|null>} Label of redone command, or null */
  redo() {
    const cmd = redoStack.pop();
    if (!cmd) return Promise.resolve(null);
    const finalize = () => {
      undoStack.push(cmd);
      syncStore();
      return cmd.label;
    };
    const res = cmd.do();
    if (isPromiseLike(res)) {
      return res.then(finalize);
    }
    return Promise.resolve(finalize());
  },

  clear() {
    undoStack.length = 0;
    redoStack.length = 0;
    syncStore();
  },

  /** @returns {boolean} */
  canUndo() {
    return undoStack.length > 0;
  },

  /** @returns {boolean} */
  canRedo() {
    return redoStack.length > 0;
  },

  /** @returns {number} */
  size() {
    return undoStack.length;
  },
};

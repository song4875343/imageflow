// @ts-check

import { appStore, createStore } from './store.js';

/**
 * @typedef {'ai'|'patch'|'fuse'|'task'} BusyKind
 */

/**
 * @typedef BusyTask
 * @property {string} id
 * @property {string} label
 * @property {BusyKind} kind
 * @property {boolean} cancellable
 * @property {(() => void)|null} onCancel
 * @property {number} startedAt
 * @property {boolean} visible
 */

/**
 * @typedef BusyState
 * @property {BusyTask[]} tasks
 * @property {number} elapsedSec
 */

/** @type {BusyState} */
const initialBusyState = {
  tasks: [],
  elapsedSec: 0,
};

export const busyStore = createStore(initialBusyState);

/** @type {Map<string, ReturnType<typeof setTimeout>>} */
const delayTimers = new Map();

/** @type {ReturnType<typeof setInterval>|null} */
let elapsedTimer = null;

/** Priority order: AI > patch > fuse > task */
const KIND_PRIORITY = { ai: 4, patch: 3, fuse: 2, task: 1 };

/**
 * Pick the highest-priority task from a list.
 * @param {BusyTask[]} tasks
 * @param {boolean} visibleOnly
 * @returns {BusyTask|null}
 */
function pickPrimary(tasks, visibleOnly) {
  const pool = visibleOnly ? tasks.filter((t) => t.visible) : tasks;
  if (!pool.length) return null;
  let best = pool[0];
  for (let i = 1; i < pool.length; i++) {
    if (KIND_PRIORITY[pool[i].kind] >= KIND_PRIORITY[best.kind]) {
      best = pool[i];
    }
  }
  return best;
}

function syncSideEffects() {
  const tasks = busyStore.getState().tasks;
  const primary = pickPrimary(tasks, false);

  if (!primary) {
    if (elapsedTimer) {
      clearInterval(elapsedTimer);
      elapsedTimer = null;
    }
    if (busyStore.getState().elapsedSec !== 0) {
      busyStore.setState({ elapsedSec: 0 });
    }
    if (appStore.getState().jobStatus !== '就绪') {
      appStore.setState({ jobStatus: '就绪' });
    }
    return;
  }

  if (!elapsedTimer) {
    elapsedTimer = setInterval(() => {
      const cur = pickPrimary(busyStore.getState().tasks, false);
      if (!cur) return;
      const sec = Math.max(0, Math.floor((Date.now() - cur.startedAt) / 1000));
      if (sec !== busyStore.getState().elapsedSec) {
        busyStore.setState({ elapsedSec: sec });
      }
      const nextStatus = sec >= 1 ? `${cur.label} ${sec}s` : cur.label;
      if (appStore.getState().jobStatus !== nextStatus) {
        appStore.setState({ jobStatus: nextStatus });
      }
    }, 500);
  }

  const sec = Math.max(0, Math.floor((Date.now() - primary.startedAt) / 1000));
  const statusText = sec >= 1 ? `${primary.label} ${sec}s` : primary.label;
  if (appStore.getState().jobStatus !== statusText) {
    appStore.setState({ jobStatus: statusText });
  }
}

export const busy = {
  /**
   * Start (or replace) a named busy task.
   * @param {string} id
   * @param {{
   *   label: string,
   *   kind?: BusyKind,
   *   cancellable?: boolean,
   *   onCancel?: (() => void)|null,
   *   delayMs?: number,
   * }} opts
   */
  begin(id, opts) {
    const existingTimer = delayTimers.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      delayTimers.delete(id);
    }

    const delayMs = Math.max(0, Number(opts.delayMs || 0));
    const prev = busyStore.getState().tasks.find((t) => t.id === id);
    /** @type {BusyTask} */
    const task = {
      id,
      label: opts.label,
      kind: opts.kind || 'task',
      cancellable: Boolean(opts.cancellable),
      onCancel: opts.onCancel || null,
      startedAt: prev ? prev.startedAt : Date.now(),
      visible: delayMs === 0 || Boolean(prev?.visible),
    };

    busyStore.setState((s) => ({
      ...s,
      tasks: [...s.tasks.filter((t) => t.id !== id), task],
    }));

    if (!task.visible && delayMs > 0) {
      const timer = setTimeout(() => {
        delayTimers.delete(id);
        busyStore.setState((s) => ({
          ...s,
          tasks: s.tasks.map((t) => (t.id === id ? { ...t, visible: true } : t)),
        }));
      }, delayMs);
      delayTimers.set(id, timer);
    }
    syncSideEffects();
  },

  /**
   * Update label / cancellability of an active task.
   * @param {string} id
   * @param {{label?: string, cancellable?: boolean}} patch
   */
  update(id, patch) {
    busyStore.setState((s) => ({
      ...s,
      tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    }));
    syncSideEffects();
  },

  /** @param {string} id */
  end(id) {
    const timer = delayTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      delayTimers.delete(id);
    }
    busyStore.setState((s) => ({
      ...s,
      tasks: s.tasks.filter((t) => t.id !== id),
    }));
    syncSideEffects();
  },

  /**
   * Check whether any task (or a specific id/kind) is running.
   * @param {string} [idOrKind]
   * @returns {boolean}
   */
  isBusy(idOrKind) {
    const tasks = busyStore.getState().tasks;
    if (!idOrKind) return tasks.length > 0;
    return tasks.some((t) => t.id === idOrKind || t.kind === idOrKind);
  },

  /** @returns {BusyTask|null} */
  getPrimaryVisible() {
    return pickPrimary(busyStore.getState().tasks, true);
  },
};

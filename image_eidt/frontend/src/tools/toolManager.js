// @ts-check

import { clearSelectionCommand } from '../commands/selectionCommands.js';
import { selection } from '../core/selection.js';
import { renderer } from '../render/renderer.js';
import { appStore } from '../state/store.js';
import { showToast } from '../ui/toast.js';

/** @type {Map<string, import('../types.js').Tool>} */
const registry = new Map();

/** @type {import('../types.js').Tool|null} */
let activeTool = null;

/** @type {string|null} */
let suspendedToolId = null;

function syncToolState() {
  if (!activeTool) return;
  appStore.setState({
    activeToolId: activeTool.id,
    toolHint: activeTool.hint(),
  });
  renderer.setCursor(activeTool.cursor || 'default');
}

export const toolManager = {
  /**
   * Register a tool implementation.
   * @param {import('../types.js').Tool} tool
   */
  register(tool) {
    registry.set(tool.id, tool);
  },

  /**
   * @param {string} id
   * @returns {import('../types.js').Tool|undefined}
   */
  get(id) {
    return registry.get(id);
  },

  /**
   * @param {string} id
   * @returns {boolean}
   */
  has(id) {
    return registry.has(id);
  },

  /** @returns {import('../types.js').Tool|null} */
  getActive() {
    return activeTool;
  },

  /** @returns {boolean} */
  isActiveToolBusy() {
    return Boolean(activeTool?.isBusy?.());
  },

  /**
   * Switch active tool, always deactivating the previous one first (D8).
   * @param {string} id
   * @returns {boolean}
   */
  activate(id) {
    const next = registry.get(id);
    if (!next) {
      showToast('该工具将在后续里程碑中接入', 'info');
      return false;
    }
    if (next.enabled && !next.enabled()) {
      showToast(`当前无法使用「${next.label}」`, 'info');
      return false;
    }
    if (activeTool === next) {
      syncToolState();
      return true;
    }
    if (activeTool) {
      activeTool.deactivate();
    }
    activeTool = next;
    activeTool.activate();
    syncToolState();
    return true;
  },

  /**
   * Temporarily activate a tool (e.g. hold Space for hand pan).
   * @param {string} id
   */
  pushTemporary(id) {
    if (suspendedToolId !== null) return;
    if (!activeTool || activeTool.id === id) return;
    if (!registry.has(id)) return;
    suspendedToolId = activeTool.id;
    this.activate(id);
  },

  /** Restore the tool suspended by pushTemporary(). */
  popTemporary() {
    if (!suspendedToolId) return;
    const prevId = suspendedToolId;
    suspendedToolId = null;
    this.activate(prevId);
  },

  refreshHint() {
    if (activeTool) {
      appStore.setState({ toolHint: activeTool.hint() });
    }
  },

  /** @param {import('../types.js').ToolPointerEvent} e */
  handlePointerDown(e) {
    activeTool?.pointerDown?.(e);
  },

  /** @param {import('../types.js').ToolPointerEvent} e */
  handlePointerMove(e) {
    activeTool?.pointerMove?.(e);
  },

  /** @param {import('../types.js').ToolPointerEvent} e */
  handlePointerUp(e) {
    activeTool?.pointerUp?.(e);
  },

  /** @param {import('../types.js').ToolPointerEvent} e */
  handleDoubleClick(e) {
    activeTool?.doubleClick?.(e);
  },

  /**
   * @param {KeyboardEvent} e
   * @returns {boolean}
   */
  handleKeyDown(e) {
    return Boolean(activeTool?.keyDown?.(e));
  },

  /**
   * Unified Escape handling (§6.3):
   * 1. Cancel active tool in-progress operation;
   * 2. Else if a global selection exists, clear it;
   * 3. Else fall back to 'move' tool.
   */
  handleEscape() {
    if (activeTool?.isBusy?.()) {
      activeTool.cancel?.();
      this.refreshHint();
      return;
    }
    if (selection.hasSelection()) {
      void clearSelectionCommand();
      return;
    }
    if (activeTool && activeTool.id !== 'move' && registry.has('move')) {
      this.activate('move');
    }
  },

  /** Unified Enter handling (§6.3). */
  handleEnter() {
    activeTool?.commit?.();
  },
};

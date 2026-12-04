// @ts-check

import { getToolMeta } from './toolMeta.js';

/**
 * @typedef {import('../types.js').Tool} ToolInterface
 * Base class implementing the Tool interface (§5.2).
 * @implements {ToolInterface}
 */
export class BaseTool {
  /**
   * Name, shortcut key and icon come from `toolMeta.js` (single source).
   * @param {{id: string, cursor?: string, hintText?: string}} config
   */
  constructor(config) {
    const meta = getToolMeta(config.id);
    if (!meta) throw new Error(`未在 toolMeta.js 中登记的工具：${config.id}`);
    this.id = config.id;
    this.label = meta.label;
    this.key = meta.key;
    this.icon = meta.icon;
    this.cursor = config.cursor || 'default';
    this._hintText = config.hintText || '';
  }

  /** @returns {string} */
  hint() {
    return this._hintText;
  }

  /** @returns {boolean} */
  enabled() {
    return true;
  }

  /** @returns {boolean} */
  isBusy() {
    return false;
  }

  activate() {}

  deactivate() {}

  /** @param {import('../types.js').ToolPointerEvent} _e */
  pointerDown(_e) {}

  /** @param {import('../types.js').ToolPointerEvent} _e */
  pointerMove(_e) {}

  /** @param {import('../types.js').ToolPointerEvent} _e */
  pointerUp(_e) {}

  /** @param {import('../types.js').ToolPointerEvent} _e */
  doubleClick(_e) {}

  /**
   * @param {KeyboardEvent} _e
   * @returns {boolean}
   */
  keyDown(_e) {
    return false;
  }

  commit() {}

  cancel() {}
}

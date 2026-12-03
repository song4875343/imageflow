// @ts-check

/**
 * @typedef {import('../types.js').Tool} ToolInterface
 * Base class implementing the Tool interface (§5.2).
 * @implements {ToolInterface}
 */
export class BaseTool {
  /**
   * @param {{id: string, label: string, key: string, icon: string, cursor?: string, hintText?: string}} config
   */
  constructor(config) {
    this.id = config.id;
    this.label = config.label;
    this.key = config.key;
    this.icon = config.icon;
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

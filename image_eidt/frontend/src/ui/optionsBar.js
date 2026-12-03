// @ts-check

import { appStore } from '../state/store.js';
import { getToolMeta } from './shortcuts.js';

export function initOptionsBar() {
  const titleEl = document.getElementById('options-tool-title');
  const contentEl = document.getElementById('options-content');

  /** @param {string} toolId */
  const sync = (toolId) => {
    const meta = getToolMeta(toolId);
    if (titleEl) {
      titleEl.textContent = meta ? `${meta.label}（${meta.key}）` : toolId;
    }
    if (contentEl) {
      contentEl.textContent = meta ? meta.hint : '';
    }
  };

  sync(appStore.getState().activeToolId);
  appStore.subscribe((s) => s.activeToolId, sync);
}

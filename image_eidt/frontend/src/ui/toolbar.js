// @ts-check

import { ICONS } from '../../icons/icons.js';
import { appStore } from '../state/store.js';
import { toolManager } from '../tools/toolManager.js';
import { TOOL_LIST } from './shortcuts.js';

export function initToolbar() {
  const container = document.getElementById('toolbar');
  if (!container) return;
  container.innerHTML = '';

  /** @type {Map<string, HTMLButtonElement>} */
  const buttons = new Map();
  let lastGroup = '';

  for (const tool of TOOL_LIST) {
    if (lastGroup && lastGroup !== tool.group) {
      const sep = document.createElement('div');
      sep.className = 'toolbar-sep';
      container.appendChild(sep);
    }
    lastGroup = tool.group;

    const implemented = toolManager.has(tool.id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tool-btn';
    btn.dataset.toolId = tool.id;
    btn.disabled = !implemented;
    btn.title = implemented
      ? `${tool.label}（${tool.key}）`
      : `${tool.label}（${tool.key}）· 后续里程碑接入`;
    btn.setAttribute('aria-label', btn.title);
    btn.innerHTML = ICONS[tool.icon] || '';
    btn.addEventListener('click', () => {
      toolManager.activate(tool.id);
    });
    container.appendChild(btn);
    buttons.set(tool.id, btn);
  }

  /** @param {string} activeId */
  const syncActive = (activeId) => {
    for (const [id, btn] of buttons) {
      btn.classList.toggle('active', id === activeId);
    }
  };
  syncActive(appStore.getState().activeToolId);
  appStore.subscribe((s) => s.activeToolId, syncActive);
}

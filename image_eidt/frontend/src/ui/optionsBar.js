// @ts-check

import { ICONS } from '../../icons/icons.js';
import { viewport } from '../render/viewport.js';
import { appStore } from '../state/store.js';
import { alignActiveLayer } from '../tools/move.js';
import { getToolMeta } from './shortcuts.js';

/**
 * @param {HTMLElement} container
 */
function renderMoveOptions(container) {
  const checkLabel = document.createElement('label');
  checkLabel.className = 'opt-check';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = appStore.getState().autoSelectLayer;
  checkbox.addEventListener('change', () => {
    appStore.setState({ autoSelectLayer: checkbox.checked });
  });
  checkLabel.append(checkbox, document.createTextNode('自动选择图层'));

  const sep = document.createElement('div');
  sep.className = 'opt-sep';

  const alignGroup = document.createElement('div');
  alignGroup.className = 'opt-group';
  /** @type {Array<{edge: 'left'|'centerX'|'right'|'top'|'centerY'|'bottom', icon: string, title: string}>} */
  const aligns = [
    { edge: 'left', icon: 'alignLeft', title: '左对齐画布' },
    { edge: 'centerX', icon: 'alignCenterH', title: '水平居中' },
    { edge: 'right', icon: 'alignRight', title: '右对齐画布' },
    { edge: 'top', icon: 'alignTop', title: '顶对齐画布' },
    { edge: 'centerY', icon: 'alignCenterV', title: '垂直居中' },
    { edge: 'bottom', icon: 'alignBottom', title: '底对齐画布' },
  ];
  for (const item of aligns) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'icon-btn';
    btn.title = item.title;
    btn.innerHTML = ICONS[item.icon] || '';
    btn.addEventListener('click', () => alignActiveLayer(item.edge));
    alignGroup.appendChild(btn);
  }

  container.append(checkLabel, sep, alignGroup);
}

/**
 * @param {HTMLElement} container
 */
function renderViewOptions(container) {
  const fitBtn = document.createElement('button');
  fitBtn.type = 'button';
  fitBtn.className = 'btn btn-sm';
  fitBtn.textContent = '适应屏幕';
  fitBtn.title = '适应屏幕（Ctrl+0）';
  fitBtn.addEventListener('click', () => viewport.fitToScreen());

  const actualBtn = document.createElement('button');
  actualBtn.type = 'button';
  actualBtn.className = 'btn btn-sm';
  actualBtn.textContent = '100%';
  actualBtn.title = '实际像素（Ctrl+1）';
  actualBtn.addEventListener('click', () => viewport.reset100());

  container.append(fitBtn, actualBtn);
}

export function initOptionsBar() {
  const titleEl = document.getElementById('options-tool-title');
  const contentEl = document.getElementById('options-content');

  /** @param {string} toolId */
  const sync = (toolId) => {
    const meta = getToolMeta(toolId);
    if (titleEl) {
      titleEl.textContent = meta ? `${meta.label}（${meta.key}）` : toolId;
    }
    if (!contentEl) return;
    contentEl.innerHTML = '';

    if (toolId === 'move') {
      renderMoveOptions(contentEl);
    } else if (toolId === 'zoom' || toolId === 'hand') {
      renderViewOptions(contentEl);
    } else if (meta) {
      contentEl.textContent = meta.hint;
    }
  };

  sync(appStore.getState().activeToolId);
  appStore.subscribe((s) => s.activeToolId, sync);
}

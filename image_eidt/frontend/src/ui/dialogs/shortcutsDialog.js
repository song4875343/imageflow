// @ts-check

import { GLOBAL_SHORTCUTS, TOOL_LIST } from '../shortcuts.js';

/** @type {HTMLDivElement|null} */
let backdropEl = null;

export function closeShortcutsDialog() {
  if (backdropEl) {
    backdropEl.remove();
    backdropEl = null;
  }
}

export function openShortcutsDialog() {
  closeShortcutsDialog();

  const backdrop = document.createElement('div');
  backdrop.className = 'dialog-backdrop';

  const toolRows = TOOL_LIST.map(
    (t) =>
      `<div class="shortcut-row"><span>${t.label}</span><kbd class="kbd-tag">${t.key}</kbd></div>`
  ).join('');

  const globalRows = GLOBAL_SHORTCUTS.map(
    (s) =>
      `<div class="shortcut-row"><span>${s.label}</span><kbd class="kbd-tag">${s.key}</kbd></div>`
  ).join('');

  backdrop.innerHTML = `
    <div class="dialog-card dialog-shortcuts" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title">
      <div class="dialog-header">
        <span id="shortcuts-title">快捷键速查（?）</span>
        <button type="button" class="icon-btn" data-close aria-label="关闭">✕</button>
      </div>
      <div class="dialog-body">
        <div class="shortcuts-columns">
          <div class="shortcuts-col">
            <div class="shortcuts-heading">工具切换</div>
            ${toolRows}
          </div>
          <div class="shortcuts-col">
            <div class="shortcuts-heading">常用操作</div>
            ${globalRows}
          </div>
        </div>
        <div class="shortcuts-tip">
          统一规则：<strong>Esc</strong> 取消当前操作 → 清除选区 → 切回移动工具；<strong>Enter</strong> 确认变换/透视/调色；按住<strong>空格</strong>或<strong>中键</strong>随时平移画布。
        </div>
      </div>
      <div class="dialog-footer">
        <button type="button" class="btn btn-primary" data-close>知道了</button>
      </div>
    </div>
  `;

  backdrop.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement|null} */ (e.target);
    if (target === backdrop || target?.closest('[data-close]')) {
      closeShortcutsDialog();
    }
  });

  document.body.appendChild(backdrop);
  backdropEl = backdrop;
}

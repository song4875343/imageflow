// @ts-check

import { cropFromLayerWithSelection } from '../commands/patchCommands.js';
import {
  clearSelectionCommand,
  copySelectionToNewLayer,
  eraseSelectionOnActiveLayer,
  invertSelectionCommand,
  selectionFromActiveLayerAlphaCommand,
} from '../commands/selectionCommands.js';
import { doc } from '../core/document.js';
import { selection } from '../core/selection.js';
import { viewport } from '../render/viewport.js';
import { toolManager } from '../tools/toolManager.js';
import {
  duplicateOrCopySelectionAction,
  promptExpandContractSelection,
  promptFeatherSelection,
} from './actions.js';
import { openSelectionAiBar, openSelectionFillBar } from './contextBar.js';
import { openColorBalanceDialog } from './dialogs/colorBalanceDialog.js';
import { openColorMatchDialog } from './dialogs/colorMatchDialog.js';

/**
 * @typedef ContextMenuItem
 * @property {string} [label]
 * @property {string} [shortcut]
 * @property {() => void} [action]
 * @property {boolean} [disabled]
 * @property {true} [divider]
 */

/** @type {HTMLDivElement|null} */
let menuEl = null;

export function closeCanvasContextMenu() {
  if (menuEl) {
    menuEl.remove();
    menuEl = null;
  }
}

/**
 * Build context menu items based on whether an active selection exists.
 * @returns {ContextMenuItem[]}
 */
function buildItems() {
  const active = doc.getActiveLayer();
  const hasImg = Boolean(active && active.assetId);
  const hasSel = selection.hasSelection();

  if (hasSel) {
    return [
      { label: '取消选区', shortcut: 'Ctrl+D', action: () => void clearSelectionCommand() },
      { label: '反向选择', shortcut: 'Ctrl+Shift+I', action: () => void invertSelectionCommand() },
      { label: '羽化选区…', action: () => void promptFeatherSelection() },
      { label: '扩展选区…', action: () => void promptExpandContractSelection(1) },
      { label: '收缩选区…', action: () => void promptExpandContractSelection(-1) },
      { divider: true },
      { label: '填充背景色遮盖…', shortcut: 'Shift+F5', action: () => openSelectionFillBar() },
      { label: '复制选区为新图层', shortcut: 'Ctrl+J', disabled: !hasImg, action: () => void copySelectionToNewLayer() },
      { label: '提取选区并自由变换', shortcut: 'Ctrl+T', disabled: !hasImg, action: () => toolManager.activate('transform') },
      { label: '从图层取图（附蒙版）', disabled: !hasImg, action: () => void cropFromLayerWithSelection() },
      { label: '擦除选区内像素', shortcut: 'Delete', disabled: !hasImg, action: () => void eraseSelectionOnActiveLayer() },
      { divider: true },
      { label: '色彩平衡（选区内）…', shortcut: 'Ctrl+B', disabled: !hasImg, action: () => openColorBalanceDialog() },
      { label: 'AI 局部生成…', action: () => openSelectionAiBar() },
    ];
  }

  return [
    { label: '自由变换', shortcut: 'Ctrl+T', disabled: !hasImg, action: () => toolManager.activate('transform') },
    { label: '复制当前图层', shortcut: 'Ctrl+J', disabled: !hasImg, action: () => void duplicateOrCopySelectionAction() },
    { label: '色彩平衡…', shortcut: 'Ctrl+B', disabled: !hasImg, action: () => openColorBalanceDialog() },
    { label: '颜色匹配…', disabled: !hasImg, action: () => openColorMatchDialog() },
    { label: '从图层透明度建立选区', disabled: !hasImg, action: () => void selectionFromActiveLayerAlphaCommand() },
    { divider: true },
    { label: '适应屏幕', shortcut: 'Ctrl+0', action: () => viewport.fitToScreen() },
    { label: '实际像素 100%', shortcut: 'Ctrl+1', action: () => viewport.reset100() },
  ];
}

/**
 * Install PS-style right-click context menu on `#canvas-stage`.
 * Automatically suppresses itself when a right-click finishes an active polygon/polyline tool.
 */
export function initCanvasContextMenu() {
  const stage = document.getElementById('canvas-stage');
  if (!stage) return;

  let suppressNext = false;

  // Capture phase: check busy state BEFORE renderer forwards button=2 to toolManager
  stage.addEventListener(
    'pointerdown',
    (ev) => {
      if (ev.button === 2) {
        suppressNext = toolManager.isActiveToolBusy();
      }
    },
    true
  );

  stage.addEventListener('contextmenu', (ev) => {
    if (!doc.hasDocument()) return;
    const target = /** @type {HTMLElement|null} */ (ev.target);
    if (target?.closest('#context-bar')) return;

    ev.preventDefault();
    if (suppressNext) {
      suppressNext = false;
      return;
    }

    closeCanvasContextMenu();

    const menu = document.createElement('div');
    menu.className = 'canvas-context-menu';
    menu.setAttribute('role', 'menu');

    for (const item of buildItems()) {
      if (item.divider) {
        const sep = document.createElement('div');
        sep.className = 'menu-divider';
        menu.appendChild(sep);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-item';
      btn.disabled = Boolean(item.disabled);
      const label = document.createElement('span');
      label.textContent = item.label || '';
      btn.appendChild(label);
      if (item.shortcut) {
        const key = document.createElement('span');
        key.className = 'menu-item-shortcut';
        key.textContent = item.shortcut;
        btn.appendChild(key);
      }
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeCanvasContextMenu();
        item.action?.();
      });
      menu.appendChild(btn);
    }

    document.body.appendChild(menu);
    menuEl = menu;

    // Position clamped within viewport
    const mw = menu.offsetWidth || 220;
    const mh = menu.offsetHeight || 260;
    const left = Math.max(8, Math.min(window.innerWidth - mw - 8, ev.clientX));
    const top = Math.max(8, Math.min(window.innerHeight - mh - 8, ev.clientY));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  });

  document.addEventListener('pointerdown', (ev) => {
    if (menuEl && !menuEl.contains(/** @type {Node} */ (ev.target))) {
      closeCanvasContextMenu();
    }
  });
  window.addEventListener('blur', closeCanvasContextMenu);
}

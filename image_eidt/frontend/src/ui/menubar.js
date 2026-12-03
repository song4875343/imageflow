// @ts-check

import { doc } from '../core/document.js';
import { viewport } from '../render/viewport.js';
import { appStore } from '../state/store.js';
import {
  deleteLayerAction,
  loadOtherImage,
  openMainImage,
  performRedo,
  performUndo,
  promptSaveImage,
  saveImage,
  setMainLayerAction,
  shiftLayerOrderAction,
  toggleLayerLockAction,
  toggleLayerVisibilityAction,
} from './actions.js';
import { toggleTheme } from './theme.js';
import { showToast } from './toast.js';

/**
 * @typedef MenuItemDef
 * @property {string} label
 * @property {string} [shortcut]
 * @property {() => void} [action]
 * @property {() => boolean} [enabled]
 * @property {true} [divider]
 */

/**
 * @typedef MenuDef
 * @property {string} title
 * @property {MenuItemDef[]} items
 */

/** @type {HTMLElement|null} */
let openMenuGroup = null;

function closeAllMenus() {
  if (openMenuGroup) {
    openMenuGroup.classList.remove('open');
    openMenuGroup = null;
  }
}

/**
 * Build menu structure (§6.5).
 * @param {{togglePanels: () => void}} hooks
 * @returns {MenuDef[]}
 */
function buildMenuDefs(hooks) {
  const hasDoc = () => doc.hasDocument();
  const hasActive = () => Boolean(doc.getActiveLayer());
  const comingSoon = (/** @type {string} */ name) => () =>
    showToast(`「${name}」将在后续里程碑接入`, 'info');

  return [
    {
      title: '文件',
      items: [
        { label: '打开主图…', shortcut: 'Ctrl+O', action: () => void openMainImage() },
        { label: '加载其他图…', shortcut: 'Ctrl+Shift+O', action: () => void loadOtherImage(), enabled: hasDoc },
        { label: '', divider: true },
        { label: '保存图片…', shortcut: 'Ctrl+S', action: () => promptSaveImage(), enabled: hasDoc },
        { label: '保存选中图层…', action: () => void saveImage('selected'), enabled: hasActive },
        { label: '保存可见融合图…', shortcut: 'Ctrl+Shift+S', action: () => void saveImage('composite'), enabled: hasDoc },
      ],
    },
    {
      title: '编辑',
      items: [
        { label: '撤销', shortcut: 'Ctrl+Z', action: () => void performUndo(), enabled: () => appStore.getState().canUndo },
        { label: '重做', shortcut: 'Ctrl+Shift+Z', action: () => void performRedo(), enabled: () => appStore.getState().canRedo },
        { label: '', divider: true },
        { label: '删除图层', shortcut: 'Delete', action: () => void deleteLayerAction(), enabled: () => doc.getState().layers.length > 1 },
        { label: '', divider: true },
        { label: '切换深浅主题', action: () => toggleTheme() },
      ],
    },
    {
      title: '图像',
      items: [
        { label: '色彩平衡…', shortcut: 'Ctrl+B', action: comingSoon('色彩平衡'), enabled: () => false },
        { label: '颜色匹配…', action: comingSoon('颜色匹配'), enabled: () => false },
        { label: '透视裁剪', shortcut: 'C', action: comingSoon('透视裁剪'), enabled: () => false },
      ],
    },
    {
      title: '图层',
      items: [
        { label: '新建图层（从文件）…', shortcut: 'Ctrl+Shift+O', action: () => void loadOtherImage(), enabled: hasDoc },
        { label: '置为主图', action: () => void setMainLayerAction(), enabled: hasActive },
        { label: '', divider: true },
        { label: '显示 / 隐藏图层', action: () => void toggleLayerVisibilityAction(), enabled: hasActive },
        { label: '锁定 / 解锁图层', action: () => void toggleLayerLockAction(), enabled: hasActive },
        { label: '', divider: true },
        { label: '上移一层', action: () => void shiftLayerOrderAction('up'), enabled: hasActive },
        { label: '下移一层', action: () => void shiftLayerOrderAction('down'), enabled: hasActive },
        { label: '置顶', action: () => void shiftLayerOrderAction('top'), enabled: hasActive },
        { label: '置底', action: () => void shiftLayerOrderAction('bottom'), enabled: hasActive },
      ],
    },
    {
      title: '选择',
      items: [
        { label: '全选', shortcut: 'Ctrl+A', action: comingSoon('全选'), enabled: () => false },
        { label: '取消选区', shortcut: 'Ctrl+D', action: comingSoon('取消选区'), enabled: () => false },
        { label: '反选', shortcut: 'Ctrl+Shift+I', action: comingSoon('反选'), enabled: () => false },
      ],
    },
    {
      title: 'AI',
      items: [
        { label: '局部修改', action: comingSoon('局部修改'), enabled: () => false },
        { label: '全图替换', action: comingSoon('全图替换'), enabled: () => false },
        { label: '模型管理…', action: comingSoon('模型管理'), enabled: () => false },
      ],
    },
    {
      title: '视图',
      items: [
        { label: '适应屏幕', shortcut: 'Ctrl+0', action: () => viewport.fitToScreen(), enabled: hasDoc },
        { label: '实际像素 100%', shortcut: 'Ctrl+1', action: () => viewport.reset100(), enabled: hasDoc },
        { label: '', divider: true },
        { label: '显示 / 隐藏右侧面板', shortcut: 'Tab', action: () => hooks.togglePanels() },
      ],
    },
    {
      title: '帮助',
      items: [
        {
          label: '快捷键速查',
          shortcut: '?',
          action: () =>
            showToast('V 移动 · H 抓手 · Z 缩放 · 空格平移 · Ctrl+O 打开 · Ctrl+S 保存 · Ctrl+Z 撤销', 'info'),
        },
      ],
    },
  ];
}

/**
 * @param {{togglePanels: () => void}} hooks
 */
export function initMenubar(hooks) {
  const container = document.getElementById('menubar-menus');
  if (!container) return;
  container.innerHTML = '';

  const defs = buildMenuDefs(hooks);

  for (const def of defs) {
    const group = document.createElement('div');
    group.className = 'menu-group';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'menu-trigger';
    trigger.textContent = def.title;

    const dropdown = document.createElement('div');
    dropdown.className = 'menu-dropdown';

    const refreshItems = () => {
      dropdown.innerHTML = '';
      for (const item of def.items) {
        if (item.divider) {
          const sep = document.createElement('div');
          sep.className = 'menu-divider';
          dropdown.appendChild(sep);
          continue;
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'menu-item';
        const isEnabled = item.enabled ? item.enabled() : true;
        btn.disabled = !isEnabled;

        const labelSpan = document.createElement('span');
        labelSpan.textContent = item.label;
        btn.appendChild(labelSpan);

        if (item.shortcut) {
          const keySpan = document.createElement('span');
          keySpan.className = 'menu-item-shortcut';
          keySpan.textContent = item.shortcut;
          btn.appendChild(keySpan);
        }

        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeAllMenus();
          item.action?.();
        });
        dropdown.appendChild(btn);
      }
    };

    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = openMenuGroup !== group;
      closeAllMenus();
      if (willOpen) {
        refreshItems();
        group.classList.add('open');
        openMenuGroup = group;
      }
    });

    trigger.addEventListener('mouseenter', () => {
      if (openMenuGroup && openMenuGroup !== group) {
        closeAllMenus();
        refreshItems();
        group.classList.add('open');
        openMenuGroup = group;
      }
    });

    group.append(trigger, dropdown);
    container.appendChild(group);
  }

  document.addEventListener('click', closeAllMenus);
  window.addEventListener('blur', closeAllMenus);
}

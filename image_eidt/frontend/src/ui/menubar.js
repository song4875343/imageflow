// @ts-check

import { jobService } from '../ai/jobService.js';
import {
  cropFromLayerWithSelection,
  generatePatchFromActiveLayer,
} from '../commands/patchCommands.js';
import {
  clearSelectionCommand,
  expandContractSelectionCommand,
  featherSelectionCommand,
  invertSelectionCommand,
  selectAllCommand,
  selectionFromActiveLayerAlphaCommand,
} from '../commands/selectionCommands.js';
import { doc } from '../core/document.js';
import { selection } from '../core/selection.js';
import { viewport } from '../render/viewport.js';
import { appStore } from '../state/store.js';
import { exportAnnotationLayerAsRaster } from '../tools/annotateBrush.js';
import { toolManager } from '../tools/toolManager.js';
import { transformActions } from '../tools/transform.js';
import {
  deleteSelectionOrLayerAction,
  duplicateOrCopySelectionAction,
  flipLayerQuickAction,
  loadOtherImage,
  mergeSelectedLayersAction,
  openMainImage,
  performRedo,
  performUndo,
  promptExpandContractSelection,
  promptFeatherSelection,
  quitApp,
  rotateLayerQuickAction,
  saveImage,
  setMainLayerAction,
  shiftLayerOrderAction,
  toggleLayerLockAction,
  toggleLayerOutlineAction,
  toggleLayerVisibilityAction,
} from './actions.js';
import { openCommandPalette } from './commandPalette.js';
import { openSelectionFillBar } from './contextBar.js';
import { openColorBalanceDialog } from './dialogs/colorBalanceDialog.js';
import { openColorMatchDialog } from './dialogs/colorMatchDialog.js';
import { openModelDialog } from './dialogs/modelDialog.js';
import { openShortcutsDialog } from './dialogs/shortcutsDialog.js';
import { toggleTheme } from './theme.js';
import { showToast } from './toast.js';

/**
 * @typedef MenuItemDef
 * @property {string | (() => string)} label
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
  const hasSel = () => selection.hasSelection();
  const canMerge = () => {
    const s = doc.getState();
    const count = s.selectedLayerIds.filter((id) => {
      if (id === s.mainLayerId) return false;
      const l = s.layers.find((item) => item.id === id);
      return Boolean(l && l.assetId);
    }).length;
    return count >= 2;
  };

  return [
    {
      title: '文件',
      items: [
        { label: '打开主图…', shortcut: 'Ctrl+O', action: () => void openMainImage() },
        { label: '加载其他图…', shortcut: 'Ctrl+Shift+O', action: () => void loadOtherImage(), enabled: hasDoc },
        { label: '', divider: true },
        { label: '保存选中图层…', shortcut: 'Ctrl+S', action: () => void saveImage('selected'), enabled: hasActive },
        { label: '保存可见融合图…', shortcut: 'Ctrl+Shift+S', action: () => void saveImage('composite'), enabled: hasDoc },
        { label: '', divider: true },
        { label: '退出', shortcut: 'Alt+F4', action: () => void quitApp() },
      ],
    },
    {
      title: '编辑',
      items: [
        { label: '撤销', shortcut: 'Ctrl+Z', action: () => void performUndo(), enabled: () => appStore.getState().canUndo },
        { label: '重做', shortcut: 'Ctrl+Shift+Z', action: () => void performRedo(), enabled: () => appStore.getState().canRedo },
        { label: '', divider: true },
        { label: '复制为新图层', shortcut: 'Ctrl+J', action: () => void duplicateOrCopySelectionAction(), enabled: hasActive },
        { label: '填充背景色遮盖…', shortcut: 'Shift+F5', action: () => openSelectionFillBar(), enabled: hasSel },
        { label: '自由变换', shortcut: 'Ctrl+T', action: () => toolManager.activate('transform'), enabled: hasActive },
        { label: '删除 / 擦除选区', shortcut: 'Delete', action: () => void deleteSelectionOrLayerAction(), enabled: hasDoc },
        { label: '', divider: true },
        { label: '切换深浅主题', action: () => toggleTheme() },
      ],
    },
    {
      title: '图像',
      items: [
        { label: '色彩平衡…', shortcut: 'Ctrl+B', action: () => openColorBalanceDialog(), enabled: hasActive },
        { label: '颜色匹配…', action: () => openColorMatchDialog(), enabled: hasActive },
        { label: '透视裁剪', shortcut: 'C', action: () => toolManager.activate('perspectiveCrop'), enabled: hasActive },
        { label: '', divider: true },
        { label: '裁到非透明内容', action: () => void transformActions.cropToContent(), enabled: hasActive },
        { label: '水平镜像', action: () => void flipLayerQuickAction('x'), enabled: hasActive },
        { label: '垂直镜像', action: () => void flipLayerQuickAction('y'), enabled: hasActive },
        { label: '顺时针旋转 90°', action: () => void rotateLayerQuickAction(90), enabled: hasActive },
        { label: '逆时针旋转 90°', action: () => void rotateLayerQuickAction(-90), enabled: hasActive },
      ],
    },
    {
      title: '图层',
      items: [
        { label: '新建图层（从文件）…', shortcut: 'Ctrl+Shift+O', action: () => void loadOtherImage(), enabled: hasDoc },
        { label: '复制图层', shortcut: 'Ctrl+J', action: () => void duplicateOrCopySelectionAction(), enabled: hasActive },
        { label: '合并选中图层', shortcut: 'Ctrl+E', action: () => void mergeSelectedLayersAction(), enabled: canMerge },
        { label: '导出标注为独立图层', action: () => void exportAnnotationLayerAsRaster(), enabled: hasDoc },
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
        { label: '全选', shortcut: 'Ctrl+A', action: () => void selectAllCommand(), enabled: hasDoc },
        { label: '取消选区', shortcut: 'Ctrl+D', action: () => void clearSelectionCommand(), enabled: hasSel },
        { label: '反选', shortcut: 'Ctrl+Shift+I', action: () => void invertSelectionCommand(), enabled: hasDoc },
        { label: '', divider: true },
        { label: '羽化选区…', action: () => void promptFeatherSelection(), enabled: hasSel },
        { label: '扩展选区…', action: () => void promptExpandContractSelection(1), enabled: hasSel },
        { label: '收缩选区…', action: () => void promptExpandContractSelection(-1), enabled: hasSel },
        { label: '', divider: true },
        { label: '从图层透明度建立选区', action: () => void selectionFromActiveLayerAlphaCommand(), enabled: hasActive },
      ],
    },
    {
      title: 'AI',
      items: [
        { label: '局部修改', shortcut: 'Ctrl+Enter', action: () => void jobService.submit('local'), enabled: hasSel },
        { label: '全图替换', action: () => void jobService.submit('full'), enabled: hasDoc },
        { label: '', divider: true },
        { label: '生成补丁（置信度融回）', action: () => void generatePatchFromActiveLayer(), enabled: hasActive },
        { label: '从图层取图', action: () => void cropFromLayerWithSelection(), enabled: hasSel },
        { label: '', divider: true },
        { label: '模型与生成方式管理…', action: () => void openModelDialog() },
      ],
    },
    {
      title: '视图',
      items: [
        { label: '适应屏幕', shortcut: 'Ctrl+0', action: () => viewport.fitToScreen(), enabled: hasDoc },
        { label: '实际像素 100%', shortcut: 'Ctrl+1', action: () => viewport.reset100(), enabled: hasDoc },
        { label: '', divider: true },
        { label: '显示 / 隐藏右侧面板', shortcut: 'Tab', action: () => hooks.togglePanels() },
        {
          label: () => (appStore.getState().showContextBar ? '✓ 显示选区情境栏' : '显示选区情境栏'),
          action: () =>
            appStore.setState({ showContextBar: !appStore.getState().showContextBar }),
        },
        {
          label: () => (appStore.getState().showLayerOutline ? '✓ 显示图层轮廓' : '显示图层轮廓'),
          action: () => toggleLayerOutlineAction(),
        },
      ],
    },
    {
      title: '帮助',
      items: [
        { label: '命令面板…', shortcut: 'Ctrl+K', action: () => openCommandPalette(hooks) },
        { label: '快捷键速查', shortcut: '?', action: () => openShortcutsDialog() },
        { label: '', divider: true },
        {
          label: '使用说明',
          action: () =>
            showToast(
              '局部修改：选区(M/L/W) → 情境栏输入描述 → Ctrl+Enter → 候选区调融回并应用。按 Ctrl+K 可搜索全部功能。',
              'info'
            ),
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
        labelSpan.textContent = typeof item.label === 'function' ? item.label() : item.label;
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

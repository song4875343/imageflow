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
import { viewport } from '../render/viewport.js';
import { appStore } from '../state/store.js';
import { exportAnnotationLayerAsRaster } from '../tools/annotateBrush.js';
import { autoDetectColorSelection } from '../tools/colorSelect.js';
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
  rotateLayerQuickAction,
  saveImage,
  setMainLayerAction,
  toggleLayerLockAction,
  toggleLayerOutlineAction,
  toggleLayerVisibilityAction,
} from './actions.js';
import { openColorBalanceDialog } from './dialogs/colorBalanceDialog.js';
import { openSelectionFillBar } from './contextBar.js';
import { openColorMatchDialog } from './dialogs/colorMatchDialog.js';
import { openModelDialog } from './dialogs/modelDialog.js';
import { openShortcutsDialog } from './dialogs/shortcutsDialog.js';
import { TOOL_LIST } from './shortcuts.js';
import { toggleTheme } from './theme.js';

/**
 * @typedef PaletteCommand
 * @property {string} category
 * @property {string} label
 * @property {string} [shortcut]
 * @property {string} [keywords]
 * @property {() => void} run
 */

/** @type {HTMLDivElement|null} */
let backdropEl = null;

/**
 * Build full searchable command list for Ctrl+K Command Palette.
 * @param {{togglePanels: () => void}} hooks
 * @returns {PaletteCommand[]}
 */
function buildCommands(hooks) {
  /** @type {PaletteCommand[]} */
  const list = TOOL_LIST.map((t) => ({
    category: '工具',
    label: `切换工具：${t.label}`,
    shortcut: t.key,
    keywords: `${t.id} ${t.label} ${t.key}`,
    run: () => {
      toolManager.activate(t.id);
    },
  }));

  list.push(
    { category: '文件', label: '打开主图…', shortcut: 'Ctrl+O', keywords: 'open main', run: () => void openMainImage() },
    { category: '文件', label: '加载其他图层…', shortcut: 'Ctrl+Shift+O', keywords: 'load layer ref', run: () => void loadOtherImage() },
    { category: '文件', label: '保存选中图层…', shortcut: 'Ctrl+S', keywords: 'save selected', run: () => void saveImage('selected') },
    { category: '文件', label: '保存可见融合图…', shortcut: 'Ctrl+Shift+S', keywords: 'save composite merge', run: () => void saveImage('composite') },
    { category: '编辑', label: '撤销', shortcut: 'Ctrl+Z', keywords: 'undo', run: () => void performUndo() },
    { category: '编辑', label: '重做', shortcut: 'Ctrl+Shift+Z', keywords: 'redo', run: () => void performRedo() },
    { category: '编辑', label: '复制选区 / 复制图层', shortcut: 'Ctrl+J', keywords: 'duplicate copy', run: () => void duplicateOrCopySelectionAction() },
    { category: '编辑', label: '填充背景色遮盖…', shortcut: 'Shift+F5', keywords: 'fill cover background mask', run: () => openSelectionFillBar() },
    { category: '编辑', label: '删除图层 / 擦除选区', shortcut: 'Delete', keywords: 'delete erase', run: () => void deleteSelectionOrLayerAction() },
    { category: '图像', label: '色彩平衡…', shortcut: 'Ctrl+B', keywords: 'color balance rgb', run: () => openColorBalanceDialog() },
    { category: '图像', label: '颜色匹配…', keywords: 'color match lab', run: () => openColorMatchDialog() },
    { category: '图像', label: '裁到非透明内容', keywords: 'crop trim opaque', run: () => void transformActions.cropToContent() },
    { category: '图像', label: '水平镜像', keywords: 'flip horizontal', run: () => void flipLayerQuickAction('x') },
    { category: '图像', label: '垂直镜像', keywords: 'flip vertical', run: () => void flipLayerQuickAction('y') },
    { category: '图像', label: '顺时针旋转 90°', keywords: 'rotate cw 90', run: () => void rotateLayerQuickAction(90) },
    { category: '图像', label: '逆时针旋转 90°', keywords: 'rotate ccw -90', run: () => void rotateLayerQuickAction(-90) },
    { category: '图层', label: '合并选中图层', shortcut: 'Ctrl+E', keywords: 'merge layers', run: () => void mergeSelectedLayersAction() },
    { category: '图层', label: '置为主图', keywords: 'main star', run: () => void setMainLayerAction() },
    { category: '图层', label: '显示 / 隐藏当前图层', keywords: 'visible eye', run: () => void toggleLayerVisibilityAction() },
    { category: '图层', label: '锁定 / 解锁当前图层', keywords: 'lock unlock', run: () => void toggleLayerLockAction() },
    { category: '图层', label: '导出标注层为独立图层', keywords: 'export annotation', run: () => void exportAnnotationLayerAsRaster() },
    { category: '选择', label: '全选', shortcut: 'Ctrl+A', keywords: 'select all', run: () => void selectAllCommand() },
    { category: '选择', label: '取消选区', shortcut: 'Ctrl+D', keywords: 'deselect clear', run: () => void clearSelectionCommand() },
    { category: '选择', label: '反选', shortcut: 'Ctrl+Shift+I', keywords: 'invert selection', run: () => void invertSelectionCommand() },
    { category: '选择', label: '自动识别文字颜色并建选区', keywords: 'auto color text', run: () => void autoDetectColorSelection() },
    { category: '选择', label: '羽化选区…', keywords: 'feather', run: () => void promptFeatherSelection() },
    { category: '选择', label: '扩展选区…', keywords: 'expand', run: () => void promptExpandContractSelection(1) },
    { category: '选择', label: '收缩选区…', keywords: 'contract', run: () => void promptExpandContractSelection(-1) },
    { category: '选择', label: '从图层透明度建立选区', keywords: 'alpha selection', run: () => void selectionFromActiveLayerAlphaCommand() },
    { category: 'AI', label: 'AI 局部修改', shortcut: 'Ctrl+Enter', keywords: 'ai local edit', run: () => void jobService.submit('local') },
    { category: 'AI', label: 'AI 全图替换', keywords: 'ai full replace', run: () => void jobService.submit('full') },
    { category: 'AI', label: '生成补丁（置信度融回）', keywords: 'patch confidence fuse', run: () => void generatePatchFromActiveLayer() },
    { category: 'AI', label: '从图层取图', keywords: 'crop layer mask', run: () => void cropFromLayerWithSelection() },
    { category: 'AI', label: '模型与生成方式管理…', keywords: 'model api webridge', run: () => void openModelDialog() },
    { category: '视图', label: '适应屏幕', shortcut: 'Ctrl+0', keywords: 'fit zoom', run: () => viewport.fitToScreen() },
    { category: '视图', label: '实际像素 100%', shortcut: 'Ctrl+1', keywords: 'actual 100 zoom', run: () => viewport.reset100() },
    { category: '视图', label: '显示 / 隐藏右侧面板', shortcut: 'Tab', keywords: 'panels sidebar', run: () => hooks.togglePanels() },
    { category: '视图', label: '显示 / 隐藏选区情境栏', keywords: 'context bar', run: () => appStore.setState({ showContextBar: !appStore.getState().showContextBar }) },
    { category: '视图', label: '显示 / 隐藏图层轮廓', keywords: 'outline contour', run: () => toggleLayerOutlineAction() },
    { category: '视图', label: '切换深浅主题', keywords: 'theme dark light', run: () => toggleTheme() },
    { category: '帮助', label: '打开快捷键速查', shortcut: '?', keywords: 'shortcuts help', run: () => openShortcutsDialog() }
  );

  return list;
}

export function closeCommandPalette() {
  if (backdropEl) {
    backdropEl.remove();
    backdropEl = null;
  }
}

/**
 * Open searchable Command Palette (Ctrl+K).
 * @param {{togglePanels: () => void}} hooks
 */
export function openCommandPalette(hooks) {
  closeCommandPalette();

  const commands = buildCommands(hooks);
  let filtered = commands.slice();
  let activeIndex = 0;

  const backdrop = document.createElement('div');
  backdrop.className = 'dialog-backdrop palette-backdrop';
  backdrop.innerHTML = `
    <div class="palette-card" role="dialog" aria-modal="true" aria-label="命令面板">
      <input type="text" class="palette-input" id="palette-search" placeholder="输入功能名称或快捷键搜索（如：色彩平衡、透视、合并、Ctrl+J）…" />
      <div class="palette-list" id="palette-list"></div>
    </div>
  `;

  const input = /** @type {HTMLInputElement} */ (backdrop.querySelector('#palette-search'));
  const listEl = /** @type {HTMLElement} */ (backdrop.querySelector('#palette-list'));

  const runItem = (/** @type {PaletteCommand|undefined} */ cmd) => {
    if (!cmd) return;
    closeCommandPalette();
    cmd.run();
  };

  const renderList = () => {
    listEl.innerHTML = '';
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'palette-empty';
      empty.textContent = '未找到匹配的命令';
      listEl.appendChild(empty);
      return;
    }
    activeIndex = Math.max(0, Math.min(filtered.length - 1, activeIndex));
    filtered.slice(0, 14).forEach((cmd, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `palette-item ${idx === activeIndex ? 'active' : ''}`;
      btn.innerHTML = `
        <span class="palette-item-left">
          <span class="palette-cat">${cmd.category}</span>
          <span>${cmd.label}</span>
        </span>
        ${cmd.shortcut ? `<kbd class="kbd-tag">${cmd.shortcut}</kbd>` : ''}
      `;
      btn.addEventListener('mouseenter', () => {
        activeIndex = idx;
        listEl.querySelectorAll('.palette-item').forEach((el, i) => {
          el.classList.toggle('active', i === activeIndex);
        });
      });
      btn.addEventListener('click', () => runItem(cmd));
      listEl.appendChild(btn);
    });
  };

  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    filtered = q
      ? commands.filter((c) => {
          const hay = `${c.category} ${c.label} ${c.shortcut || ''} ${c.keywords || ''}`.toLowerCase();
          return hay.includes(q);
        })
      : commands.slice();
    activeIndex = 0;
    renderList();
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeCommandPalette();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = Math.min(Math.min(filtered.length, 14) - 1, activeIndex + 1);
      renderList();
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = Math.max(0, activeIndex - 1);
      renderList();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      runItem(filtered[activeIndex]);
    }
  });

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeCommandPalette();
  });

  renderList();
  document.body.appendChild(backdrop);
  backdropEl = backdrop;
  input.focus();
}

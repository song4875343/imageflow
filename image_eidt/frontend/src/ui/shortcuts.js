// @ts-check

import { jobService } from '../ai/jobService.js';
import {
  clearSelectionCommand,
  invertSelectionCommand,
  selectAllCommand,
} from '../commands/selectionCommands.js';
import { selection } from '../core/selection.js';
import { viewport } from '../render/viewport.js';
import { appStore } from '../state/store.js';
import { toolManager } from '../tools/toolManager.js';
import {
  deleteSelectionOrLayerAction,
  duplicateOrCopySelectionAction,
  loadOtherImage,
  mergeSelectedLayersAction,
  openMainImage,
  performRedo,
  performUndo,
  saveImage,
} from './actions.js';
import {
  closeCommandPalette,
  openCommandPalette,
} from './commandPalette.js';
import {
  closeColorBalanceDialog,
  openColorBalanceDialog,
} from './dialogs/colorBalanceDialog.js';
import { closeColorMatchDialog } from './dialogs/colorMatchDialog.js';
import { closeModelDialog } from './dialogs/modelDialog.js';
import { closeSaveDialog } from './dialogs/saveDialog.js';
import {
  closeShortcutsDialog,
  openShortcutsDialog,
} from './dialogs/shortcutsDialog.js';
import { showToast } from './toast.js';

/**
 * Single source of truth for tool definitions & keyboard shortcuts (§6.2).
 * @typedef {{id: string, group: string, label: string, key: string, icon: string, hint: string}} ToolMeta
 */

/** @type {ToolMeta[]} */
export const TOOL_LIST = [
  { id: 'move', group: 'move', label: '移动', key: 'V', icon: 'move', hint: '拖动移动 · 方向键 1px · Shift+方向键 10px' },
  { id: 'transform', group: 'move', label: '自由变换', key: 'Ctrl+T', icon: 'transform', hint: '拖角缩放 · Shift 等比 · 顶部手柄旋转 · Enter 确认 · Esc 取消' },
  { id: 'marquee', group: 'select', label: '矩形选框', key: 'M', icon: 'marquee', hint: '拖动框选 · Shift 加选 · Alt 减选' },
  { id: 'lasso', group: 'select', label: '套索 / 多边形套索', key: 'L', icon: 'lasso', hint: '套索：按住拖动；多边形：左击加点 · 双击或 Ctrl+左击闭合 · 右击结束' },
  { id: 'selectBrush', group: 'select', label: '选区画笔', key: 'Shift+M', icon: 'selectBrush', hint: '涂抹加入选区 · Alt 擦除' },
  { id: 'colorSelect', group: 'select', label: '按颜色选区', key: 'W', icon: 'colorSelect', hint: '点击取色建立选区 · Shift 加选' },
  { id: 'eraser', group: 'retouch', label: '橡皮擦', key: 'E', icon: 'eraser', hint: '直接删除像素（只能撤销找回）· 有选区时只在选区内' },
  { id: 'layerMaskBrush', group: 'retouch', label: '图层蒙版画笔', key: 'Q', icon: 'layerMaskBrush', hint: '只隐藏不删除，红色为已隐藏、可用白色涂回 · X 切换黑白' },
  { id: 'perspectiveCrop', group: 'retouch', label: '透视裁剪', key: 'C', icon: 'perspectiveCrop', hint: '拖动四角 · Enter 拉正为新图层 · Esc 取消' },
  { id: 'annotateBrush', group: 'annotate', label: '标注画笔', key: 'B', icon: 'annotateBrush', hint: '涂鸦 / 折线 / 矩形 / 箭头标注' },
  { id: 'text', group: 'annotate', label: '文字', key: 'T', icon: 'text', hint: '点击放置文字 · 双击编辑' },
  { id: 'marker', group: 'annotate', label: '标记点', key: 'P', icon: 'marker', hint: '点击放置编号标记' },
  { id: 'hand', group: 'view', label: '抓手', key: 'H', icon: 'hand', hint: '拖动平移' },
  { id: 'zoom', group: 'view', label: '缩放', key: 'Z', icon: 'zoom', hint: '点击放大 · Alt 缩小 · 滚轮缩放' },
];

/** @type {Array<{label: string, key: string}>} */
export const GLOBAL_SHORTCUTS = [
  { label: '打开主图', key: 'Ctrl+O' },
  { label: '加载其他图层', key: 'Ctrl+Shift+O' },
  { label: '保存选中图层', key: 'Ctrl+S' },
  { label: '保存可见融合图', key: 'Ctrl+Shift+S' },
  { label: '撤销 / 重做', key: 'Ctrl+Z / Ctrl+Shift+Z' },
  { label: '复制选区 / 复制图层', key: 'Ctrl+J' },
  { label: '合并选中图层', key: 'Ctrl+E' },
  { label: '自由变换', key: 'Ctrl+T' },
  { label: '色彩平衡', key: 'Ctrl+B' },
  { label: '全选 / 取消选区 / 反选', key: 'Ctrl+A / Ctrl+D / Ctrl+Shift+I' },
  { label: '擦除选区 / 删除图层', key: 'Delete' },
  { label: '提交 AI 生成', key: 'Ctrl+Enter' },
  { label: '适应屏幕 / 100%', key: 'Ctrl+0 / Ctrl+1' },
  { label: '调小 / 调大画笔笔宽', key: '[ / ]' },
  { label: '套索 ↔ 多边形套索', key: 'Shift+L' },
  { label: '蒙版画笔切换黑/白', key: 'X' },
  { label: '隐藏 / 显示右侧面板', key: 'Tab' },
  { label: '命令面板', key: 'Ctrl+K' },
  { label: '快捷键速查', key: '?' },
];

/**
 * @param {string} id
 * @returns {ToolMeta|undefined}
 */
export function getToolMeta(id) {
  return TOOL_LIST.find((t) => t.id === id);
}

/**
 * @param {EventTarget|null} target
 * @returns {boolean}
 */
function isEditableTarget(target) {
  const el = /** @type {HTMLElement|null} */ (target);
  if (!el) return false;
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable
  );
}

/**
 * Adjust active brush size via '[' and ']' keys.
 * @param {number} delta
 */
function adjustActiveBrushSize(delta) {
  const s = appStore.getState();
  const id = s.activeToolId;
  if (id === 'selectBrush') {
    appStore.setState({
      selectBrushSize: Math.max(4, Math.min(200, s.selectBrushSize + delta)),
    });
  } else if (id === 'eraser') {
    appStore.setState({
      eraserBrush: {
        ...s.eraserBrush,
        size: Math.max(4, Math.min(240, s.eraserBrush.size + delta)),
      },
    });
  } else if (id === 'layerMaskBrush') {
    appStore.setState({
      maskBrush: {
        ...s.maskBrush,
        size: Math.max(4, Math.min(240, s.maskBrush.size + delta)),
      },
    });
  }
}

/**
 * Install global keyboard shortcuts (§6.2 & §6.3).
 * @param {{togglePanels: () => void}} hooks
 */
export function initShortcuts(hooks) {
  let spaceHeld = false;

  window.addEventListener('keydown', (e) => {
    if (appStore.getState().workspace !== 'editor') return;

    const editing = isEditableTarget(e.target);
    const ctrl = e.ctrlKey || e.metaKey;
    const keyLower = e.key.toLowerCase();

    if (e.key === 'Escape') {
      closeSaveDialog();
      closeModelDialog();
      closeColorBalanceDialog();
      closeColorMatchDialog();
      closeShortcutsDialog();
      closeCommandPalette();
      if (!editing) {
        toolManager.handleEscape();
      }
      return;
    }

    if (ctrl && keyLower === 'k') {
      e.preventDefault();
      openCommandPalette(hooks);
      return;
    }

    if (ctrl && e.key === 'Enter') {
      e.preventDefault();
      void jobService.submit(selection.hasSelection() ? 'local' : 'full');
      return;
    }

    if (editing) return;

    // Ctrl / Meta combos
    if (ctrl) {
      if (keyLower === 'o') {
        e.preventDefault();
        if (e.shiftKey) void loadOtherImage();
        else void openMainImage();
        return;
      }
      if (keyLower === 's') {
        e.preventDefault();
        if (e.shiftKey) void saveImage('composite');
        else void saveImage('selected');
        return;
      }
      if (keyLower === 'z') {
        e.preventDefault();
        if (e.shiftKey) void performRedo();
        else void performUndo();
        return;
      }
      if (keyLower === 'y') {
        e.preventDefault();
        void performRedo();
        return;
      }
      if (keyLower === 't') {
        e.preventDefault();
        toolManager.activate('transform');
        return;
      }
      if (keyLower === 'b') {
        e.preventDefault();
        openColorBalanceDialog();
        return;
      }
      if (keyLower === 'j') {
        e.preventDefault();
        void duplicateOrCopySelectionAction();
        return;
      }
      if (keyLower === 'e') {
        e.preventDefault();
        void mergeSelectedLayersAction();
        return;
      }
      if (keyLower === 'a') {
        e.preventDefault();
        void selectAllCommand();
        return;
      }
      if (keyLower === 'd') {
        e.preventDefault();
        void clearSelectionCommand();
        return;
      }
      if (keyLower === 'i' && e.shiftKey) {
        e.preventDefault();
        void invertSelectionCommand();
        return;
      }
      if (e.key === '0') {
        e.preventDefault();
        viewport.fitToScreen();
        return;
      }
      if (e.key === '1') {
        e.preventDefault();
        viewport.reset100();
        return;
      }
      return;
    }

    if (e.key === 'Tab' && !e.altKey) {
      e.preventDefault();
      hooks.togglePanels();
      return;
    }

    if (e.code === 'Space' && !e.altKey) {
      e.preventDefault();
      if (!spaceHeld) {
        spaceHeld = true;
        toolManager.pushTemporary('hand');
      }
      return;
    }

    if (e.key === 'Enter') {
      toolManager.handleEnter();
      return;
    }

    // Forward to active tool first (e.g. polygon Backspace, arrow nudge, X mask toggle)
    if (toolManager.handleKeyDown(e)) {
      return;
    }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      void deleteSelectionOrLayerAction();
      return;
    }

    if (e.key === '[') {
      adjustActiveBrushSize(-4);
      return;
    }
    if (e.key === ']') {
      adjustActiveBrushSize(4);
      return;
    }

    if (e.key === '?') {
      e.preventDefault();
      openShortcutsDialog();
      return;
    }

    // Single-key tool switches
    if (!e.altKey) {
      if (keyLower === 'v') toolManager.activate('move');
      else if (keyLower === 'm') toolManager.activate(e.shiftKey ? 'selectBrush' : 'marquee');
      else if (keyLower === 'l') {
        if (e.shiftKey) {
          const nextMode = appStore.getState().lassoMode === 'freehand' ? 'polygon' : 'freehand';
          appStore.setState({ lassoMode: nextMode });
          toolManager.activate('lasso');
          toolManager.refreshHint();
          showToast(nextMode === 'polygon' ? '已切换为多边形套索' : '已切换为自由套索', 'info');
        } else {
          toolManager.activate('lasso');
        }
      } else if (keyLower === 'w') toolManager.activate('colorSelect');
      else if (keyLower === 'e') toolManager.activate('eraser');
      else if (keyLower === 'q') toolManager.activate('layerMaskBrush');
      else if (keyLower === 'c') toolManager.activate('perspectiveCrop');
      else if (keyLower === 'b') toolManager.activate('annotateBrush');
      else if (keyLower === 't') toolManager.activate('text');
      else if (keyLower === 'p') toolManager.activate('marker');
      else if (keyLower === 'h') toolManager.activate('hand');
      else if (keyLower === 'z') toolManager.activate('zoom');
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && spaceHeld) {
      spaceHeld = false;
      toolManager.popTemporary();
    }
  });

  window.addEventListener('blur', () => {
    if (spaceHeld) {
      spaceHeld = false;
      toolManager.popTemporary();
    }
  });
}

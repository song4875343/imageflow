// @ts-check

import { getToolMeta, TOOL_LIST } from '../tools/toolMeta.js';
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
  closeContextBarSubmode,
  openSelectionFillBar,
} from './contextBar.js';
import { closeCanvasContextMenu } from './contextMenu.js';
import {
  closeColorBalanceDialog,
  openColorBalanceDialog,
} from './dialogs/colorBalanceDialog.js';
import { closeColorMatchDialog } from './dialogs/colorMatchDialog.js';
import { closeModelDialog } from './dialogs/modelDialog.js';
import { closeNumberDialog } from './dialogs/numberDialog.js';
import {
  closeShortcutsDialog,
  openShortcutsDialog,
} from './dialogs/shortcutsDialog.js';
import { showToast } from './toast.js';

export { getToolMeta, TOOL_LIST };

/** @type {Array<{label: string, key: string}>} */
export const GLOBAL_SHORTCUTS = [
  { label: '打开主图', key: 'Ctrl+O' },
  { label: '加载其他图层', key: 'Ctrl+Shift+O' },
  { label: '保存选中图层', key: 'Ctrl+S' },
  { label: '保存可见融合图', key: 'Ctrl+Shift+S' },
  { label: '撤销 / 重做', key: 'Ctrl+Z / Ctrl+Shift+Z' },
  { label: '复制选区 / 复制图层', key: 'Ctrl+J' },
  { label: '填充背景色遮盖', key: 'Shift+F5' },
  { label: '合并选中图层', key: 'Ctrl+E' },
  { label: '自由变换', key: 'Ctrl+T' },
  { label: '色彩平衡', key: 'Ctrl+B' },
  { label: '全选', key: 'Ctrl+A' },
  { label: '取消选区', key: 'Ctrl+D' },
  { label: '反选', key: 'Ctrl+Shift+I' },
  { label: '擦除选区 / 删除图层', key: 'Delete' },
  { label: '提交 AI 生成', key: 'Ctrl+Enter' },
  { label: '适应屏幕 / 100%', key: 'Ctrl+0 / Ctrl+1' },
  { label: '调小 / 调大画笔笔宽', key: '[ / ]' },
  { label: '套索 ↔ 多边形套索', key: 'Shift+L' },
  { label: '蒙版画笔切换黑/白', key: 'X' },
  { label: '蒙版切换常显红色覆盖', key: '\\' },
  { label: '移动/自由变换微调', key: '方向键 / Shift+方向键' },
  { label: '隐藏 / 显示右侧面板', key: 'Tab' },
  { label: '命令面板', key: 'Ctrl+K' },
  { label: '快捷键速查', key: '?' },
];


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
      closeNumberDialog();
      closeModelDialog();
      closeColorBalanceDialog();
      closeColorMatchDialog();
      closeShortcutsDialog();
      closeCommandPalette();
      closeCanvasContextMenu();
      if (closeContextBarSubmode()) {
        return;
      }
      if (!editing) {
        toolManager.handleEscape();
      }
      return;
    }

    if (e.shiftKey && e.key === 'F5' && !ctrl && !e.altKey) {
      e.preventDefault();
      openSelectionFillBar();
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

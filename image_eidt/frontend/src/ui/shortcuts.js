// @ts-check

import { viewport } from '../render/viewport.js';
import { appStore } from '../state/store.js';
import { toolManager } from '../tools/toolManager.js';
import {
  deleteLayerAction,
  loadOtherImage,
  openMainImage,
  performRedo,
  performUndo,
  saveImage,
} from './actions.js';
import { closeSaveDialog } from './dialogs/saveDialog.js';
import { showToast } from './toast.js';

/**
 * Single source of truth for tool definitions & keyboard shortcuts (§6.2).
 * @typedef {{id: string, group: string, label: string, key: string, icon: string, hint: string}} ToolMeta
 */

/** @type {ToolMeta[]} */
export const TOOL_LIST = [
  { id: 'move', group: 'move', label: '移动', key: 'V', icon: 'move', hint: '拖动移动 · 方向键 1px · Shift+方向键 10px' },
  { id: 'transform', group: 'move', label: '自由变换', key: 'Ctrl+T', icon: 'transform', hint: '拖角缩放 · Shift 等比 · 外侧旋转 · Enter 确认 · Esc 取消' },
  { id: 'marquee', group: 'select', label: '矩形选框', key: 'M', icon: 'marquee', hint: '拖动框选 · Shift 加选 · Alt 减选' },
  { id: 'lasso', group: 'select', label: '套索 / 多边形套索', key: 'L', icon: 'lasso', hint: '套索：按住拖动；多边形：左击加点 · 双击或 Ctrl+左击闭合 · 右击结束' },
  { id: 'selectBrush', group: 'select', label: '选区画笔', key: 'Shift+M', icon: 'selectBrush', hint: '涂抹加入选区 · Alt 擦除' },
  { id: 'colorSelect', group: 'select', label: '按颜色选区', key: 'W', icon: 'colorSelect', hint: '点击取色建立选区 · Shift 加选' },
  { id: 'eraser', group: 'retouch', label: '橡皮擦', key: 'E', icon: 'eraser', hint: '涂抹擦成透明 · 有选区时只在选区内' },
  { id: 'layerMaskBrush', group: 'retouch', label: '图层蒙版画笔', key: 'Q', icon: 'layerMaskBrush', hint: '涂抹控制图层显隐 · X 切换黑白' },
  { id: 'perspectiveCrop', group: 'retouch', label: '透视裁剪', key: 'C', icon: 'perspectiveCrop', hint: '拖动四角 · Enter 拉正为新图层 · Esc 取消' },
  { id: 'annotateBrush', group: 'annotate', label: '标注画笔', key: 'B', icon: 'annotateBrush', hint: '涂鸦 / 折线 / 矩形 / 箭头标注' },
  { id: 'text', group: 'annotate', label: '文字', key: 'T', icon: 'text', hint: '点击放置文字 · 双击编辑' },
  { id: 'marker', group: 'annotate', label: '标记点', key: 'P', icon: 'marker', hint: '点击放置编号标记' },
  { id: 'hand', group: 'view', label: '抓手', key: 'H', icon: 'hand', hint: '拖动平移' },
  { id: 'zoom', group: 'view', label: '缩放', key: 'Z', icon: 'zoom', hint: '点击放大 · Alt 缩小 · 滚轮缩放' },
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
      if (!editing) {
        toolManager.handleEscape();
      }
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

    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      void deleteLayerAction();
      return;
    }

    if (e.key === '?') {
      showToast('V 移动 · H 抓手 · Z 缩放 · 空格平移 · Ctrl+O 打开 · Ctrl+S 保存 · Ctrl+Z 撤销', 'info');
      return;
    }

    // Forward to active tool first (e.g. arrow key nudges in MoveTool)
    if (toolManager.handleKeyDown(e)) {
      return;
    }

    // Single-key tool switches
    if (!e.altKey) {
      if (keyLower === 'v') toolManager.activate('move');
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

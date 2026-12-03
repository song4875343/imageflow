// @ts-check

import { executeSelectionMutation } from '../commands/selectionCommands.js';
import { doc } from '../core/document.js';
import { renderLayerToDocCanvas } from '../core/export.js';
import { selection } from '../core/selection.js';
import {
  buildColorMask,
  countSelected,
  detectTextColor,
  dilateMask,
} from '../lib/colorSelection.js';
import { appStore } from '../state/store.js';
import { showToast } from '../ui/toast.js';
import { BaseTool } from './Tool.js';

/**
 * Read active layer rendered in document space as ImageData.
 * @returns {{imageData: ImageData, width: number, height: number}|null}
 */
function readActiveLayerImageData() {
  const layer = doc.getActiveLayer();
  if (!layer || !layer.assetId) return null;
  const rendered = renderLayerToDocCanvas(layer);
  if (!rendered) return null;
  const ctx = rendered.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const imageData = ctx.getImageData(0, 0, rendered.width, rendered.height);
  return { imageData, width: rendered.width, height: rendered.height };
}

/**
 * Build & commit a color selection on the active layer.
 * @param {{r: number, g: number, b: number}} color
 * @param {'replace'|'add'|'subtract'} [op]
 */
export async function applyColorSelection(color, op = 'replace') {
  const sample = readActiveLayerImageData();
  if (!sample) {
    showToast('请先选中一个图片图层', 'info');
    return;
  }
  const { colorSelectTolerance, colorSelectExpand, selectionFeather } =
    appStore.getState();
  const raw = buildColorMask(sample.imageData, color, colorSelectTolerance);
  if (!raw) return;
  const mask =
    colorSelectExpand > 0
      ? dilateMask(raw, sample.width, sample.height, colorSelectExpand)
      : raw;
  const count = countSelected(mask);
  if (count === 0 && op === 'replace') {
    showToast('未匹配到符合容差的像素', 'info');
    return;
  }
  await executeSelectionMutation('按颜色选区', () => {
    selection.applyUint8Mask(mask, sample.width, sample.height, op, selectionFeather, 0, 0);
  });
}

/**
 * Auto-detect dominant text color on the active layer and select it.
 */
export async function autoDetectColorSelection() {
  const sample = readActiveLayerImageData();
  if (!sample) {
    showToast('请先选中一个图片图层', 'info');
    return;
  }
  const detected = detectTextColor(sample.imageData);
  if (!detected) {
    showToast('无法识别当前图层的文字颜色', 'info');
    return;
  }
  appStore.setState({ colorSelectColor: detected });
  await applyColorSelection(detected, 'replace');
  showToast(
    `已按自动识别文字颜色 rgb(${detected.r}, ${detected.g}, ${detected.b}) 建立选区`,
    'success'
  );
}

export class ColorSelectTool extends BaseTool {
  constructor() {
    super({
      id: 'colorSelect',
      label: '按颜色选区',
      key: 'W',
      icon: 'colorSelect',
      cursor: 'crosshair',
      hintText: '点击图层取色建立选区 · Shift 加选 · Alt 减选 · 可点击「自动选文字色」',
    });
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerDown(e) {
    if (e.button !== 0 || !doc.hasDocument()) return;
    const sample = readActiveLayerImageData();
    if (!sample) {
      showToast('请先选中一个图片图层', 'info');
      return;
    }
    const px = Math.floor(e.x);
    const py = Math.floor(e.y);
    if (px < 0 || py < 0 || px >= sample.width || py >= sample.height) return;

    const offset = (py * sample.width + px) * 4;
    const data = sample.imageData.data;
    if (data[offset + 3] < 16) {
      showToast('点击处为透明像素，请点击有颜色的区域', 'info');
      return;
    }
    const picked = { r: data[offset], g: data[offset + 1], b: data[offset + 2] };
    appStore.setState({ colorSelectColor: picked });
    const op = e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'replace';
    void applyColorSelection(picked, op);
  }
}

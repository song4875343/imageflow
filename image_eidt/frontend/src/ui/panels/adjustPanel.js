// @ts-check

import { applyLayerMaskCommand, replaceLayerMaskCommand } from '../../commands/layerCommands.js';
import { cropFromLayerWithSelection, generatePatchFromActiveLayer } from '../../commands/patchCommands.js';
import { doc, documentStore } from '../../core/document.js';
import { history } from '../../core/history.js';
import { selection, selectionStore } from '../../core/selection.js';
import { busy, busyStore } from '../../state/busy.js';
import { toolManager } from '../../tools/toolManager.js';
import { openSelectionFillBar } from '../contextBar.js';
import { openColorBalanceDialog } from '../dialogs/colorBalanceDialog.js';
import { openColorMatchDialog } from '../dialogs/colorMatchDialog.js';
import { showToast } from '../toast.js';

/**
 * @typedef AdjustButton
 * @property {string} label
 * @property {string} [key]
 * @property {string} title
 * @property {() => boolean} enabled
 * @property {() => void} run
 * @property {boolean} [primary]
 */

/**
 * @param {string} title
 * @param {AdjustButton[]} buttons
 * @returns {HTMLDivElement}
 */
function group(title, buttons) {
  const wrap = document.createElement('div');
  wrap.className = 'adjust-group';
  const head = document.createElement('div');
  head.className = 'form-row';
  head.innerHTML = `<span>${title}</span>`;
  wrap.appendChild(head);
  const grid = document.createElement('div');
  grid.className = 'ai-btn-grid';
  for (const b of buttons) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn btn-sm${b.primary ? ' btn-primary' : ''}`;
    btn.textContent = b.key ? `${b.label}（${b.key}）` : b.label;
    const ok = b.enabled();
    btn.disabled = !ok;
    btn.title = b.title;
    btn.addEventListener('click', () => b.run());
    grid.appendChild(btn);
  }
  wrap.appendChild(grid);
  return wrap;
}

export function initAdjustPanel() {
  const container = document.getElementById('panel-adjust');
  if (!container) return;

  const render = () => {
    const state = doc.getState();
    const active = doc.getActiveLayer();
    const hasImage = Boolean(active && active.assetId);
    const notMain = hasImage && active?.id !== state.mainLayerId;
    const hasMask = Boolean(active && active.maskAssetId);
    const hasSel = selection.hasSelection();
    container.innerHTML = '';

    container.appendChild(
      group('调色', [
        { label: '色彩平衡', key: 'Ctrl+B', title: '调整当前图层（有选区时只调选区内）的青-红 / 洋红-绿 / 黄-蓝', enabled: () => hasImage, run: () => openColorBalanceDialog() },
        { label: '颜色匹配', title: '把当前图层的颜色匹配到另一图层（复刻 PS 匹配颜色）', enabled: () => hasImage, run: () => openColorMatchDialog() },
      ])
    );
    container.appendChild(
      group('变换', [
        { label: '自由变换', key: 'Ctrl+T', title: '缩放 / 旋转 / 镜像当前图层', enabled: () => hasImage, run: () => toolManager.activate('transform') },
        { label: '透视裁剪', key: 'C', title: '拖动四角，把四边形拉正为新图层', enabled: () => hasImage, run: () => toolManager.activate('perspectiveCrop') },
      ])
    );
    const patchBusy = busy.isBusy('patch-prepare');
    container.appendChild(
      group('遮盖与补丁', [
        { label: '填色遮盖', title: '用自动采样的背景色或自定义颜色填充选区以遮盖前景 (Shift+F5)', enabled: () => hasSel, run: () => openSelectionFillBar() },
        { label: '从图层取图', title: '按当前选区从选中图层截取像素为新图层（附带可编辑的图层蒙版）', enabled: () => hasImage && hasSel, run: () => void cropFromLayerWithSelection() },
        { label: patchBusy ? '准备补丁中…' : '生成补丁', title: '把选中的非主图图层按选区（无选区按其轮廓）用置信度算法融回底图，生成可再调参的补丁图层', enabled: () => Boolean(notMain) && !patchBusy, run: () => void generatePatchFromActiveLayer() },
      ])
    );
    container.appendChild(
      group('图层蒙版', [
        { label: '编辑蒙版', key: 'Q', title: '黑色隐藏、白色恢复，不删除像素', enabled: () => hasImage, run: () => toolManager.activate('layerMaskBrush') },
        {
          label: '应用蒙版',
          title: '把蒙版隐藏的部分真正删除（变透明），并移除蒙版',
          enabled: () => hasMask,
          run: () => {
            if (!active) return;
            const cmd = applyLayerMaskCommand(active.id);
            if (cmd) void history.execute(cmd).then(() => showToast('已应用图层蒙版', 'success'));
          },
        },
        {
          label: '删除蒙版',
          title: '丢弃蒙版，图层恢复完整显示',
          enabled: () => hasMask,
          run: () => {
            if (!active) return;
            const cmd = replaceLayerMaskCommand(active.id, active.maskAssetId, null, `删除图层蒙版「${active.name}」`);
            if (cmd) void history.execute(cmd).then(() => showToast('已删除图层蒙版', 'success'));
          },
        },
      ])
    );

    const hint = document.createElement('p');
    hint.className = 'adjust-hint';
    hint.textContent = hasImage
      ? `当前图层：${active?.name}${hasSel ? ' · 有选区，调色只作用于选区内' : ''}`
      : '先在图层面板选中一个图片图层';
    container.appendChild(hint);
  };

  render();
  documentStore.subscribe((s) => `${s.revision}:${s.activeLayerId}:${s.mainLayerId}`, render);
  selectionStore.subscribe((s) => s.hasSelection, render);
  busyStore.subscribe(() => busy.isBusy('patch-prepare'), render);
}

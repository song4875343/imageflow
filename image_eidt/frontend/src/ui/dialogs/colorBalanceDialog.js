// @ts-check

import { createColorBalanceSession } from '../../adjust/colorBalance.js';
import { replaceLayerAssetCommand } from '../../commands/layerCommands.js';
import { assets } from '../../core/assets.js';
import { doc } from '../../core/document.js';
import { history } from '../../core/history.js';
import { renderer } from '../../render/renderer.js';
import { showToast } from '../toast.js';

/** @type {HTMLDivElement|null} */
let panelEl = null;
/** @type {(() => void)|null} */
let activeCleanup = null;

export function closeColorBalanceDialog() {
  if (activeCleanup) {
    const fn = activeCleanup;
    activeCleanup = null;
    fn();
  }
  if (panelEl) {
    panelEl.remove();
    panelEl = null;
  }
}

export function openColorBalanceDialog() {
  closeColorBalanceDialog();

  const layer = doc.getActiveLayer();
  if (!layer || !layer.assetId) {
    showToast('请先选中一个图片图层再调整色彩平衡', 'info');
    return;
  }
  if (layer.locked) {
    showToast('当前图层已锁定，请解锁 🔒 后再调整色彩平衡', 'info');
    return;
  }

  const session = createColorBalanceSession(layer);
  if (!session) {
    showToast('无法读取当前图层像素', 'error');
    return;
  }

  const values = { cr: 0, mg: 0, yb: 0 };
  let rafId = 0;

  renderer.setLayerPreviewCanvas(session.layerId, session.previewCanvas);
  session.render(values);
  renderer.requestRender();

  const schedulePreview = () => {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      session.render(values);
      renderer.requestRender();
    });
  };

  const panel = document.createElement('div');
  panel.className = 'floating-adjust-dialog';
  panel.innerHTML = `
    <div class="dialog-header">
      <span>色彩平衡${session.hasSelection ? '（仅选区内）' : '（整层）'}</span>
      <button type="button" class="icon-btn" data-cancel aria-label="取消">✕</button>
    </div>
    <div class="dialog-body">
      <label class="adjust-row">
        <div class="adjust-labels"><span>青</span><strong id="cb-cr-val">0</strong><span>红</span></div>
        <input type="range" id="cb-cr" min="-100" max="100" value="0" />
      </label>
      <label class="adjust-row">
        <div class="adjust-labels"><span>洋红</span><strong id="cb-mg-val">0</strong><span>绿</span></div>
        <input type="range" id="cb-mg" min="-100" max="100" value="0" />
      </label>
      <label class="adjust-row">
        <div class="adjust-labels"><span>黄</span><strong id="cb-yb-val">0</strong><span>蓝</span></div>
        <input type="range" id="cb-yb" min="-100" max="100" value="0" />
      </label>
    </div>
    <div class="dialog-footer">
      <button type="button" class="btn btn-sm" id="cb-reset">重置</button>
      <button type="button" class="btn btn-sm" data-cancel>取消</button>
      <button type="button" class="btn btn-sm btn-primary" id="cb-apply">应用</button>
    </div>
  `;

  const crIn = /** @type {HTMLInputElement} */ (panel.querySelector('#cb-cr'));
  const mgIn = /** @type {HTMLInputElement} */ (panel.querySelector('#cb-mg'));
  const ybIn = /** @type {HTMLInputElement} */ (panel.querySelector('#cb-yb'));
  const crOut = /** @type {HTMLElement} */ (panel.querySelector('#cb-cr-val'));
  const mgOut = /** @type {HTMLElement} */ (panel.querySelector('#cb-mg-val'));
  const ybOut = /** @type {HTMLElement} */ (panel.querySelector('#cb-yb-val'));

  const syncLabels = () => {
    crOut.textContent = String(values.cr);
    mgOut.textContent = String(values.mg);
    ybOut.textContent = String(values.yb);
  };

  crIn.addEventListener('input', () => {
    values.cr = Number(crIn.value);
    syncLabels();
    schedulePreview();
  });
  mgIn.addEventListener('input', () => {
    values.mg = Number(mgIn.value);
    syncLabels();
    schedulePreview();
  });
  ybIn.addEventListener('input', () => {
    values.yb = Number(ybIn.value);
    syncLabels();
    schedulePreview();
  });

  panel.querySelector('#cb-reset')?.addEventListener('click', () => {
    values.cr = 0;
    values.mg = 0;
    values.yb = 0;
    crIn.value = '0';
    mgIn.value = '0';
    ybIn.value = '0';
    syncLabels();
    schedulePreview();
  });

  const apply = async () => {
    if (!values.cr && !values.mg && !values.yb) {
      closeColorBalanceDialog();
      return;
    }
    session.render(values);
    const dataUrl = session.exportResultDataUrl();
    const layerId = session.layerId;
    const beforeAssetId = session.beforeAssetId;
    closeColorBalanceDialog();

    const nextAsset = await assets.loadFromDataUrl(dataUrl);
    const cmd = replaceLayerAssetCommand(layerId, beforeAssetId, nextAsset.id, '色彩平衡');
    if (cmd) {
      await history.execute(cmd);
      showToast('已应用色彩平衡', 'success');
    }
  };

  panel.querySelector('#cb-apply')?.addEventListener('click', () => void apply());
  panel.querySelectorAll('[data-cancel]').forEach((btn) => {
    btn.addEventListener('click', () => closeColorBalanceDialog());
  });

  /** @param {KeyboardEvent} e */
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeColorBalanceDialog();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void apply();
    }
  };
  window.addEventListener('keydown', onKey);

  activeCleanup = () => {
    window.removeEventListener('keydown', onKey);
    if (rafId) cancelAnimationFrame(rafId);
    renderer.setLayerPreviewCanvas(session.layerId, null);
  };

  document.body.appendChild(panel);
  panelEl = panel;
}

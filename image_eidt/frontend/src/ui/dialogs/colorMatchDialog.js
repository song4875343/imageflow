// @ts-check

import { createColorMatchSession } from '../../adjust/colorMatch.js';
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

export function closeColorMatchDialog() {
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

export function openColorMatchDialog() {
  closeColorMatchDialog();

  const state = doc.getState();
  const layer = doc.getActiveLayer();
  if (!layer || !layer.assetId) {
    showToast('请先选中一个图片图层再进行颜色匹配', 'info');
    return;
  }
  if (layer.locked) {
    showToast('当前图层已锁定，请解锁 🔒 后再匹配颜色', 'info');
    return;
  }

  const refCandidates = state.layers.filter((l) => Boolean(l.assetId));
  if (refCandidates.length < 1) {
    showToast('没有可用的参考图片图层', 'info');
    return;
  }

  const session = createColorMatchSession(layer);
  if (!session) {
    showToast('无法读取当前图层像素', 'error');
    return;
  }

  // Default reference: main layer if active isn't main, else another layer, else self (for neutralize)
  const defaultRef =
    refCandidates.find((l) => l.id === state.mainLayerId && l.id !== layer.id) ||
    refCandidates.find((l) => l.id !== layer.id) ||
    layer;

  let refLayerId = defaultRef.id;
  const opts = { luminance: 1, colorIntensity: 1, fade: 0, neutralize: false };
  let rafId = 0;

  renderer.setLayerPreviewCanvas(session.layerId, session.previewCanvas);
  session.render(refLayerId, opts);
  renderer.requestRender();

  const schedulePreview = () => {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      session.render(refLayerId, opts);
      renderer.requestRender();
    });
  };

  const panel = document.createElement('div');
  panel.className = 'floating-adjust-dialog';
  panel.innerHTML = `
    <div class="dialog-header">
      <span>颜色匹配${session.hasSelection ? '（仅选区内）' : '（整层）'}</span>
      <button type="button" class="icon-btn" data-cancel aria-label="取消">✕</button>
    </div>
    <div class="dialog-body">
      <div class="form-row">
        <span>参考图层</span>
        <select class="text-input" id="cm-ref" style="width: 190px;"></select>
      </div>
      <label class="adjust-row">
        <div class="adjust-labels"><span>亮度</span><strong id="cm-lum-val">100%</strong></div>
        <input type="range" id="cm-lum" min="0" max="200" value="100" />
      </label>
      <label class="adjust-row">
        <div class="adjust-labels"><span>色彩强度</span><strong id="cm-int-val">100%</strong></div>
        <input type="range" id="cm-int" min="0" max="200" value="100" />
      </label>
      <label class="adjust-row">
        <div class="adjust-labels"><span>渐隐</span><strong id="cm-fade-val">0%</strong></div>
        <input type="range" id="cm-fade" min="0" max="100" value="0" />
      </label>
      <label class="opt-check">
        <input type="checkbox" id="cm-neutral" />
        <span>中和参考色偏</span>
      </label>
    </div>
    <div class="dialog-footer">
      <button type="button" class="btn btn-sm" id="cm-reset">重置</button>
      <button type="button" class="btn btn-sm" data-cancel>取消</button>
      <button type="button" class="btn btn-sm btn-primary" id="cm-apply">应用</button>
    </div>
  `;

  const refSel = /** @type {HTMLSelectElement} */ (panel.querySelector('#cm-ref'));
  for (const cand of refCandidates) {
    const o = document.createElement('option');
    o.value = cand.id;
    o.textContent = cand.id === state.mainLayerId ? `★ ${cand.name}` : cand.name;
    if (cand.id === refLayerId) o.selected = true;
    refSel.appendChild(o);
  }

  const lumIn = /** @type {HTMLInputElement} */ (panel.querySelector('#cm-lum'));
  const intIn = /** @type {HTMLInputElement} */ (panel.querySelector('#cm-int'));
  const fadeIn = /** @type {HTMLInputElement} */ (panel.querySelector('#cm-fade'));
  const neuIn = /** @type {HTMLInputElement} */ (panel.querySelector('#cm-neutral'));
  const lumOut = /** @type {HTMLElement} */ (panel.querySelector('#cm-lum-val'));
  const intOut = /** @type {HTMLElement} */ (panel.querySelector('#cm-int-val'));
  const fadeOut = /** @type {HTMLElement} */ (panel.querySelector('#cm-fade-val'));

  refSel.addEventListener('change', () => {
    refLayerId = refSel.value;
    schedulePreview();
  });
  lumIn.addEventListener('input', () => {
    opts.luminance = Number(lumIn.value) / 100;
    lumOut.textContent = `${lumIn.value}%`;
    schedulePreview();
  });
  intIn.addEventListener('input', () => {
    opts.colorIntensity = Number(intIn.value) / 100;
    intOut.textContent = `${intIn.value}%`;
    schedulePreview();
  });
  fadeIn.addEventListener('input', () => {
    opts.fade = Number(fadeIn.value) / 100;
    fadeOut.textContent = `${fadeIn.value}%`;
    schedulePreview();
  });
  neuIn.addEventListener('change', () => {
    opts.neutralize = neuIn.checked;
    schedulePreview();
  });

  panel.querySelector('#cm-reset')?.addEventListener('click', () => {
    opts.luminance = 1;
    opts.colorIntensity = 1;
    opts.fade = 0;
    opts.neutralize = false;
    lumIn.value = '100';
    intIn.value = '100';
    fadeIn.value = '0';
    neuIn.checked = false;
    lumOut.textContent = '100%';
    intOut.textContent = '100%';
    fadeOut.textContent = '0%';
    schedulePreview();
  });

  const apply = async () => {
    session.render(refLayerId, opts);
    const dataUrl = session.exportResultDataUrl();
    const layerId = session.layerId;
    const beforeAssetId = session.beforeAssetId;
    closeColorMatchDialog();

    const nextAsset = await assets.loadFromDataUrl(dataUrl);
    const cmd = replaceLayerAssetCommand(layerId, beforeAssetId, nextAsset.id, '颜色匹配');
    if (cmd) {
      await history.execute(cmd);
      showToast('已应用颜色匹配', 'success');
    }
  };

  panel.querySelector('#cm-apply')?.addEventListener('click', () => void apply());
  panel.querySelectorAll('[data-cancel]').forEach((btn) => {
    btn.addEventListener('click', () => closeColorMatchDialog());
  });

  /** @param {KeyboardEvent} e */
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeColorMatchDialog();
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

// @ts-check

import {
  applyCandidateAsFusedLayer,
  applyFullCandidate,
  refreshCandidatePreview,
  retuneFusedLayer,
  scheduleCandidateFuseRefresh,
} from '../../ai/fuse.js';
import { variants, variantsStore } from '../../ai/variants.js';
import { generatePatchFromActiveLayer } from '../../commands/patchCommands.js';
import { doc, documentStore } from '../../core/document.js';

/**
 * Render reusable fusion parameter controls (used both for candidate preview and existing fused layers).
 * @param {{
 *   params: import('../../types.js').FuseParams,
 *   mode: 'local'|'full'|'patch',
 *   alignment?: {moved: boolean, dx: number, dy: number}|null,
 *   onChange: (patch: Partial<import('../../types.js').FuseParams>, immediate: boolean) => void
 * }} opts
 * @returns {HTMLDivElement}
 */
function buildFuseControls({ params, mode, alignment, onChange }) {
  const box = document.createElement('div');
  box.className = 'fuse-box';

  // Method select
  const mRow = document.createElement('div');
  mRow.className = 'form-row';
  mRow.innerHTML = '<span>融回算法</span>';
  const mSel = document.createElement('select');
  mSel.className = 'text-input';
  mSel.style.width = '145px';
  const methods =
    mode === 'full'
      ? [
          ['confidence', '置信度自适应'],
          ['color_light', '色光优先'],
          ['original', '原始多频段'],
          ['multiband', 'Lab 多频段'],
          ['full_original', '对位后整图'],
          ['pre_alignment', '未对齐生成图'],
        ]
      : [
          ['confidence', '置信度自适应'],
          ['color_light', '色光优先'],
          ['original', '原始多频段'],
          ['multiband', 'Lab 多频段'],
        ];
  for (const [val, lbl] of methods) {
    const o = document.createElement('option');
    o.value = val;
    o.textContent = lbl;
    if (val === params.method) o.selected = true;
    mSel.appendChild(o);
  }
  mSel.addEventListener('change', () => {
    onChange({ method: /** @type {import('../../types.js').FuseMethod} */ (mSel.value) }, true);
  });
  mRow.appendChild(mSel);
  box.appendChild(mRow);

  // Feather slider
  const fRow = document.createElement('label');
  fRow.className = 'fuse-slider-row';
  const fLbl = document.createElement('span');
  fLbl.textContent = '羽化';
  const fIn = document.createElement('input');
  fIn.type = 'range';
  fIn.min = '1';
  fIn.max = '32';
  fIn.value = String(params.feather);
  const fVal = document.createElement('span');
  fVal.textContent = `${params.feather}px`;
  fIn.addEventListener('input', () => {
    const v = Number(fIn.value);
    fVal.textContent = `${v}px`;
    onChange({ feather: v }, false);
  });
  fRow.append(fLbl, fIn, fVal);
  box.appendChild(fRow);

  // Tone strength slider
  const tRow = document.createElement('label');
  tRow.className = 'fuse-slider-row';
  const tLbl = document.createElement('span');
  tLbl.textContent = '色调协调';
  const tIn = document.createElement('input');
  tIn.type = 'range';
  tIn.min = '0';
  tIn.max = '100';
  tIn.value = String(Math.round(params.toneStrength * 100));
  const tVal = document.createElement('span');
  tVal.textContent = `${Math.round(params.toneStrength * 100)}%`;
  tIn.addEventListener('input', () => {
    const v = Number(tIn.value);
    tVal.textContent = `${v}%`;
    onChange({ toneStrength: v / 100 }, false);
  });
  tRow.append(tLbl, tIn, tVal);
  box.appendChild(tRow);

  // Align checkbox + alignment status
  const aRow = document.createElement('div');
  aRow.className = 'form-row';
  const aCheck = document.createElement('label');
  aCheck.className = 'opt-check';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = params.align;
  cb.addEventListener('change', () => onChange({ align: cb.checked }, true));
  aCheck.append(cb, document.createTextNode('自动对位'));
  aRow.appendChild(aCheck);

  if (alignment) {
    const status = document.createElement('span');
    status.textContent = alignment.moved
      ? `已对位 (${alignment.dx}, ${alignment.dy})`
      : '未偏移';
    aRow.appendChild(status);
  }
  box.appendChild(aRow);

  return box;
}

export function initVariantsPanel() {
  const container = document.getElementById('panel-variants');
  if (!container) return;

  let sliderDragging = false;
  let pendingRender = false;

  container.addEventListener('pointerdown', (e) => {
    const target = /** @type {HTMLElement|null} */ (e.target);
    if (target instanceof HTMLInputElement && target.type === 'range') {
      sliderDragging = true;
    }
  });
  const endSliderDrag = () => {
    if (!sliderDragging) return;
    sliderDragging = false;
    if (pendingRender) {
      pendingRender = false;
      render();
    }
  };
  window.addEventListener('pointerup', endSliderDrag);
  window.addEventListener('pointercancel', endSliderDrag);

  const scheduleRender = () => {
    if (sliderDragging) {
      pendingRender = true;
      return;
    }
    render();
  };

  const render = () => {
    const vState = variantsStore.getState();
    const activeLayer = doc.getActiveLayer();
    container.innerHTML = '';

    // Case A: Pending AI candidates waiting to be previewed, tuned, and applied
    if (vState.candidates.length > 0) {
      const grid = document.createElement('div');
      grid.className = 'variants-grid';
      for (const cand of vState.candidates) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `variant-card ${cand.id === vState.selectedId ? 'active' : ''}`;
        card.innerHTML = `
          <img src="${cand.imageData}" alt="候选 #${cand.sourceIndex}" />
          <span class="variant-tag">#${cand.sourceIndex} · ${cand.width}×${cand.height}</span>
        `;
        card.addEventListener('click', () => {
          variants.selectCandidate(cand.id);
          void refreshCandidatePreview();
        });
        grid.appendChild(card);
      }
      container.appendChild(grid);

      // Hold to compare original button
      const cmpBtn = document.createElement('button');
      cmpBtn.type = 'button';
      cmpBtn.className = 'btn btn-sm';
      cmpBtn.textContent = vState.comparingOriginal ? '正在显示原图…' : '按住对比原图';
      cmpBtn.addEventListener('pointerdown', () => variants.setComparingOriginal(true));
      cmpBtn.addEventListener('pointerup', () => variants.setComparingOriginal(false));
      cmpBtn.addEventListener('pointerleave', () => {
        if (variantsStore.getState().comparingOriginal) {
          variants.setComparingOriginal(false);
        }
      });
      container.appendChild(cmpBtn);

      const needsFuse =
        vState.mode === 'local' || Boolean(vState.selectionBackendAssetId);

      if (needsFuse) {
        const controls = buildFuseControls({
          params: vState.fuseParams,
          mode: vState.mode,
          alignment: vState.preview?.alignment ?? null,
          onChange(patch, immediate) {
            variants.updateFuseParams(patch);
            if (immediate) void refreshCandidatePreview();
            else scheduleCandidateFuseRefresh();
          },
        });
        container.appendChild(controls);

        const actions = document.createElement('div');
        actions.className = 'ai-btn-grid';
        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'btn btn-sm btn-primary';
        applyBtn.disabled = vState.fusing || !vState.preview;
        applyBtn.textContent = vState.fusing ? '融回计算中…' : '应用为融合图层';
        applyBtn.addEventListener('click', () => void applyCandidateAsFusedLayer());

        const discardBtn = document.createElement('button');
        discardBtn.type = 'button';
        discardBtn.className = 'btn btn-sm';
        discardBtn.textContent = '放弃候选';
        discardBtn.addEventListener('click', () => variants.clear());

        actions.append(applyBtn, discardBtn);
        container.appendChild(actions);
      } else {
        const actions = document.createElement('div');
        actions.className = 'ai-btn-grid';
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'btn btn-sm btn-primary';
        addBtn.textContent = '作为新图层';
        addBtn.addEventListener('click', () => void applyFullCandidate(false));

        const repBtn = document.createElement('button');
        repBtn.type = 'button';
        repBtn.className = 'btn btn-sm';
        repBtn.textContent = '替换主图';
        repBtn.addEventListener('click', () => void applyFullCandidate(true));

        actions.append(addBtn, repBtn);
        container.appendChild(actions);

        const discardBtn = document.createElement('button');
        discardBtn.type = 'button';
        discardBtn.className = 'btn btn-sm';
        discardBtn.textContent = '关闭候选';
        discardBtn.addEventListener('click', () => variants.clear());
        container.appendChild(discardBtn);
      }
      return;
    }

    // Case B: Selected layer is a fused layer with stored FuseInfo -> live re-tuning!
    if (activeLayer && activeLayer.kind === 'fused' && activeLayer.fuse) {
      const title = document.createElement('div');
      title.className = 'panel-placeholder';
      title.style.color = 'var(--text-primary)';
      title.textContent = `再调融回参数：${activeLayer.name}`;
      container.appendChild(title);

      const controls = buildFuseControls({
        params: activeLayer.fuse.params,
        mode: activeLayer.fuse.mode,
        onChange(patch, immediate) {
          retuneFusedLayer(activeLayer.id, patch, immediate);
        },
      });
      container.appendChild(controls);
      return;
    }

    const steps = document.createElement('ol');
    steps.className = 'panel-steps';
    steps.innerHTML = `
      <li><b>AI 局部修改</b>：建选区（M / L / W）→ 选区下方输入描述 → 生成，候选出现在这里，挑一张调融回后「应用」</li>
      <li><b>补丁</b>：把参考图层摆到位 → 选中它 → 「生成补丁」，生成后选中补丁图层即可在这里再调</li>
      <li>选中任意融合图层 / 补丁图层，这里都会显示它的融回参数</li>`;
    container.appendChild(steps);

    const state = doc.getState();
    const canPatch = Boolean(activeLayer && activeLayer.assetId && activeLayer.id !== state.mainLayerId);
    const actions = document.createElement('div');
    actions.className = 'ai-btn-grid';
    const patchBtn = document.createElement('button');
    patchBtn.type = 'button';
    patchBtn.className = 'btn btn-sm btn-primary';
    patchBtn.textContent = '以当前图层生成补丁';
    patchBtn.disabled = !canPatch;
    patchBtn.title = canPatch
      ? `把「${activeLayer?.name}」按选区（无选区按其轮廓）融回底图`
      : '请先在图层面板选中一个非主图的图片图层';
    patchBtn.addEventListener('click', () => void generatePatchFromActiveLayer());
    actions.appendChild(patchBtn);
    container.appendChild(actions);
  };

  render();
  variantsStore.subscribe(
    (s) =>
      `${s.candidates.length}:${s.selectedId}:${s.fusing}:${s.comparingOriginal}:${s.preview?.backendAssetId || ''}:${s.fuseParams.method}:${s.fuseParams.align}`,
    scheduleRender
  );
  documentStore.subscribe((s) => `${s.revision}:${s.activeLayerId}:${s.mainLayerId}`, scheduleRender);
}

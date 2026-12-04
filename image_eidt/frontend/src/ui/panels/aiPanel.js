// @ts-check

import { composer, composerStore } from '../../ai/composer.js';
import {
  ASPECT_RATIOS,
  generationOptionsStore,
} from '../../ai/generationOptions.js';
import { jobService, jobStore } from '../../ai/jobService.js';
import { modelSettings, modelStore } from '../../ai/modelSettings.js';
import { hasPyApi, pyapi } from '../../bridge/pyapi.js';
import { doc } from '../../core/document.js';
import { selection, selectionStore } from '../../core/selection.js';
import { openModelDialog } from '../dialogs/modelDialog.js';
import { showToast } from '../toast.js';

async function pickReferenceFile() {
  if (!hasPyApi()) {
    showToast('当前非 pywebview 环境，无法选择本地参考图', 'error');
    return;
  }
  try {
    const res = await pyapi.loadOtherImage();
    if (res?.cancelled) return;
    if (res?.error) throw new Error(res.error);
    if (!res?.data_url) return;
    composer.addReference({
      name: res.name || '参考图',
      dataUrl: res.data_url,
      backendAssetId: res.assetId ?? null,
    });
  } catch (err) {
    showToast(`加载参考图失败：${err instanceof Error ? err.message : String(err)}`, 'error');
  }
}

export function initAiPanel() {
  const container = document.getElementById('panel-ai');
  if (!container) return;

  const render = () => {
    const comp = composer.getState();
    const opts = generationOptionsStore.getState();
    const job = jobStore.getState();
    const hasSel = selection.hasSelection();

    const prevFocusId = document.activeElement?.id;
    const prevSelStart =
      document.activeElement instanceof HTMLTextAreaElement
        ? document.activeElement.selectionStart
        : null;

    container.innerHTML = '';

    // 1. Model summary + settings button
    const modelBar = document.createElement('div');
    modelBar.className = 'model-bar';
    const modelName = document.createElement('span');
    modelName.className = 'model-bar-name';
    modelName.textContent = modelSettings.getDisplaySummary();
    modelName.title = modelName.textContent;
    const cfgBtn = document.createElement('button');
    cfgBtn.type = 'button';
    cfgBtn.className = 'btn btn-sm';
    cfgBtn.textContent = '模型设置';
    cfgBtn.addEventListener('click', () => void openModelDialog());
    modelBar.append(modelName, cfgBtn);
    container.appendChild(modelBar);

    // 2. Prompt textarea
    const promptArea = document.createElement('textarea');
    promptArea.id = 'ai-prompt-input';
    promptArea.className = 'text-area';
    promptArea.placeholder = '输入修改描述（主图=图1，参考图从图2起编号；Ctrl+Enter 提交）';
    promptArea.value = comp.prompt;
    promptArea.addEventListener('input', () => composer.setPrompt(promptArea.value));
    container.appendChild(promptArea);

    // 3. Reference image strip (supports drag-drop from Layers panel)
    const refBox = document.createElement('div');
    refBox.className = 'ref-dropzone';
    const refHead = document.createElement('div');
    refHead.className = 'form-row';
    refHead.innerHTML = `<span title="可从图层面板拖入图层，或点右侧按钮添加；主图为图1，参考图从图2起编号">参考图（主图=图1）</span>`;
    const refBtns = document.createElement('div');
    refBtns.className = 'form-actions';
    const addFileRef = document.createElement('button');
    addFileRef.type = 'button';
    addFileRef.className = 'btn btn-sm';
    addFileRef.textContent = '＋文件';
    addFileRef.addEventListener('click', () => void pickReferenceFile());
    const addLayerRef = document.createElement('button');
    addLayerRef.type = 'button';
    addLayerRef.className = 'btn btn-sm';
    addLayerRef.textContent = '＋当前层';
    addLayerRef.addEventListener('click', () => {
      const active = doc.getActiveLayer();
      if (!active || !composer.addLayerAsReference(active.id)) {
        showToast('请先选中一个图片图层', 'info');
      }
    });
    refBtns.append(addFileRef, addLayerRef);
    refHead.appendChild(refBtns);
    refBox.appendChild(refHead);

    if (comp.references.length > 0) {
      const grid = document.createElement('div');
      grid.className = 'ref-grid';
      comp.references.forEach((ref, idx) => {
        const card = document.createElement('div');
        card.className = 'ref-card';
        card.title = `图${idx + 2}：${ref.name}`;
        card.innerHTML = `
          <img src="${ref.dataUrl}" alt="${ref.name}" />
          <span class="ref-badge">图${idx + 2}</span>
          <button type="button" class="ref-remove" title="移除">×</button>
        `;
        card.querySelector('.ref-remove')?.addEventListener('click', () => {
          composer.removeReference(ref.id);
        });
        grid.appendChild(card);
      });
      refBox.appendChild(grid);
    }

    refBox.addEventListener('dragover', (e) => {
      e.preventDefault();
      refBox.classList.add('drag-over');
    });
    refBox.addEventListener('dragleave', () => refBox.classList.remove('drag-over'));
    refBox.addEventListener('drop', (e) => {
      e.preventDefault();
      refBox.classList.remove('drag-over');
      const layerId = e.dataTransfer?.getData('text/plain');
      if (layerId && composer.addLayerAsReference(layerId)) {
        showToast('已将图层加入参考图列表', 'success');
      }
    });
    container.appendChild(refBox);

    // 4. Count + Full-image output size options
    const countRow = document.createElement('div');
    countRow.className = 'form-row';
    countRow.innerHTML = `<span>生成张数</span>`;
    const countSel = document.createElement('select');
    countSel.className = 'text-input';
    countSel.style.width = '88px';
    for (let i = 1; i <= 4; i++) {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = `${i} 张`;
      if (i === comp.count) o.selected = true;
      countSel.appendChild(o);
    }
    countSel.addEventListener('change', () => composer.setCount(Number(countSel.value)));
    countRow.appendChild(countSel);
    container.appendChild(countRow);

    const sizeRow = document.createElement('div');
    sizeRow.className = 'form-row';
    sizeRow.innerHTML = `<span>全图尺寸</span>`;
    const sizeModeSel = document.createElement('select');
    sizeModeSel.className = 'text-input';
    sizeModeSel.style.width = '120px';
    [
      ['source', '跟随原图'],
      ['preset', '档位 + 比例'],
      ['custom', '自定义像素'],
    ].forEach(([val, lbl]) => {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = lbl;
      if (val === opts.sizeMode) o.selected = true;
      sizeModeSel.appendChild(o);
    });
    sizeModeSel.addEventListener('change', () => {
      const v = sizeModeSel.value;
      if (v === 'source' || v === 'preset' || v === 'custom') {
        generationOptionsStore.setState({ sizeMode: v });
      }
    });
    sizeRow.appendChild(sizeModeSel);
    container.appendChild(sizeRow);

    if (opts.sizeMode === 'preset') {
      const presetGrid = document.createElement('div');
      presetGrid.className = 'form-grid-2';
      const pSel = document.createElement('select');
      pSel.className = 'text-input';
      ['1K', '2K', '4K'].forEach((p) => {
        const o = document.createElement('option');
        o.value = p;
        o.textContent = p;
        if (p === opts.preset) o.selected = true;
        pSel.appendChild(o);
      });
      pSel.addEventListener('change', () => {
        const v = pSel.value;
        if (v === '1K' || v === '2K' || v === '4K') {
          generationOptionsStore.setState({ preset: v });
        }
      });
      const rSel = document.createElement('select');
      rSel.className = 'text-input';
      ASPECT_RATIOS.forEach((r) => {
        const o = document.createElement('option');
        o.value = r;
        o.textContent = r;
        if (r === opts.aspectRatio) o.selected = true;
        rSel.appendChild(o);
      });
      rSel.addEventListener('change', () =>
        generationOptionsStore.setState({ aspectRatio: rSel.value })
      );
      presetGrid.append(pSel, rSel);
      container.appendChild(presetGrid);
    } else if (opts.sizeMode === 'custom') {
      const dimGrid = document.createElement('div');
      dimGrid.className = 'form-grid-2';
      const wIn = document.createElement('input');
      wIn.type = 'number';
      wIn.className = 'text-input';
      wIn.min = '64';
      wIn.value = String(opts.customWidth);
      wIn.placeholder = '宽';
      wIn.addEventListener('change', () =>
        generationOptionsStore.setState({ customWidth: Number(wIn.value) || 1024 })
      );
      const hIn = document.createElement('input');
      hIn.type = 'number';
      hIn.className = 'text-input';
      hIn.min = '64';
      hIn.value = String(opts.customHeight);
      hIn.placeholder = '高';
      hIn.addEventListener('change', () =>
        generationOptionsStore.setState({ customHeight: Number(hIn.value) || 1024 })
      );
      dimGrid.append(wIn, hIn);
      container.appendChild(dimGrid);
    }

    if (hasSel) {
      const maskOnly = document.createElement('label');
      maskOnly.className = 'opt-check';
      maskOnly.style.fontSize = '11px';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = opts.fuseSelectionOnly;
      cb.addEventListener('change', () =>
        generationOptionsStore.setState({ fuseSelectionOnly: cb.checked })
      );
      maskOnly.append(cb, document.createTextNode('全图替换时仅融回选区内'));
      container.appendChild(maskOnly);
    }

    // 5. Submit / Cancel / Patch buttons
    const btnGrid = document.createElement('div');
    btnGrid.className = 'ai-btn-grid';
    if (job.running) {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-sm';
      cancelBtn.style.gridColumn = '1 / -1';
      cancelBtn.textContent = `取消当前任务（${job.status}）`;
      cancelBtn.addEventListener('click', () => void jobService.cancel());
      btnGrid.appendChild(cancelBtn);
    } else {
      const localBtn = document.createElement('button');
      localBtn.type = 'button';
      localBtn.className = 'btn btn-sm btn-primary';
      localBtn.textContent = '局部修改';
      localBtn.disabled = !hasSel;
      localBtn.title = hasSel ? '基于当前选区生成并融回（Ctrl+Enter）' : '请先建立选区';
      localBtn.addEventListener('click', () => void jobService.submit('local'));

      const fullBtn = document.createElement('button');
      fullBtn.type = 'button';
      fullBtn.className = 'btn btn-sm';
      fullBtn.textContent = '全图替换';
      fullBtn.addEventListener('click', () => void jobService.submit('full'));

      btnGrid.append(localBtn, fullBtn);
    }
    container.appendChild(btnGrid);

    if (prevFocusId === 'ai-prompt-input') {
      promptArea.focus();
      if (prevSelStart !== null) {
        promptArea.setSelectionRange(prevSelStart, prevSelStart);
      }
    }
  };

  render();
  modelStore.subscribe((s) => `${s.currentModelId}:${s.generationMode}:${s.webridgeSite}:${s.models.length}`, render);
  composerStore.subscribe((s) => `${s.references.length}:${s.count}`, render);
  composerStore.subscribe(
    (s) => s.prompt,
    (prompt) => {
      const area = /** @type {HTMLTextAreaElement|null} */ (
        document.getElementById('ai-prompt-input')
      );
      if (area && area.value !== prompt) area.value = prompt;
    }
  );
  generationOptionsStore.subscribe(
    (s) => `${s.sizeMode}:${s.preset}:${s.aspectRatio}:${s.fuseSelectionOnly}`,
    render
  );
  jobStore.subscribe((s) => `${s.running}:${s.status}`, render);
  selectionStore.subscribe((s) => s.hasSelection, render);
}

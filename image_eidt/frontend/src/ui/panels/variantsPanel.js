// @ts-check

import {
  applyCandidateAsFusedLayer,
  applyFullCandidate,
  cancelCandidateMethodPreview,
  cancelFusedLayerMethodPreview,
  previewCandidateMethod,
  previewFusedLayerMethod,
  refreshCandidatePreview,
  retuneFusedLayer,
  scheduleCandidateFuseRefresh,
} from '../../ai/fuse.js';
import { variants, variantsStore } from '../../ai/variants.js';
import { generatePatchFromActiveLayer } from '../../commands/patchCommands.js';
import { doc, documentStore } from '../../core/document.js';
import { busy, busyStore } from '../../state/busy.js';

/** @type {((revert: boolean) => void)|null} */
let activeCloseMenuFn = null;

/**
 * Close any currently open fusion-method dropdown menu.
 * @param {boolean} revert
 */
function closeActiveMethodMenu(revert) {
  const fn = activeCloseMenuFn;
  if (fn) fn(revert);
}

/**
 * Build a custom dropdown for fusion method selection that live-previews on hover / arrow navigation.
 * @param {{
 *   methods: Array<[import('../../types.js').FuseMethod, string]>,
 *   value: import('../../types.js').FuseMethod,
 *   onPreview: (method: import('../../types.js').FuseMethod, setLoading: (busy: boolean) => void) => void,
 *   onCancelPreview: () => void,
 *   onSelect: (method: import('../../types.js').FuseMethod) => void,
 *   onOpenChange: (open: boolean) => void,
 * }} opts
 * @returns {HTMLDivElement}
 */
function buildMethodDropdown({ methods, value, onPreview, onCancelPreview, onSelect, onOpenChange }) {
  const wrap = document.createElement('div');
  wrap.className = 'fuse-select';

  const currentLabel = methods.find(([v]) => v === value)?.[1] ?? value;
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'fuse-select-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.title = '点击展开菜单，悬停选项即可在画布实时预览';

  const labelSpan = document.createElement('span');
  labelSpan.className = 'fuse-select-label';
  labelSpan.textContent = currentLabel;
  const caret = document.createElement('span');
  caret.className = 'fuse-select-caret';
  caret.textContent = '▾';
  trigger.append(labelSpan, caret);
  wrap.appendChild(trigger);

  /** @type {HTMLDivElement|null} */
  let menuEl = null;
  /** @type {HTMLButtonElement[]} */
  let optionEls = [];
  let highlightIdx = Math.max(
    0,
    methods.findIndex(([v]) => v === value)
  );
  /** @type {(() => void)|null} */
  let detachListeners = null;

  const setHighlight = (/** @type {number} */ idx) => {
    highlightIdx = idx;
    optionEls.forEach((el, i) => {
      el.classList.toggle('active', i === idx);
    });
  };

  const close = (/** @type {boolean} */ revert) => {
    if (!menuEl) return;
    detachListeners?.();
    detachListeners = null;
    menuEl.remove();
    menuEl = null;
    optionEls = [];
    trigger.classList.remove('open');
    trigger.setAttribute('aria-expanded', 'false');
    if (activeCloseMenuFn === close) activeCloseMenuFn = null;
    if (revert) onCancelPreview();
    onOpenChange(false);
  };

  const positionMenu = () => {
    if (!menuEl) return;
    const rect = trigger.getBoundingClientRect();
    const menuW = Math.max(rect.width, 176);
    const estH = methods.length * 28 + 10;
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const top = spaceBelow >= estH ? rect.bottom + 3 : Math.max(8, rect.top - estH - 3);
    const left = Math.max(8, Math.min(window.innerWidth - menuW - 8, rect.right - menuW));
    menuEl.style.width = `${Math.round(menuW)}px`;
    menuEl.style.left = `${Math.round(left)}px`;
    menuEl.style.top = `${Math.round(top)}px`;
  };

  const triggerPreview = (/** @type {number} */ idx) => {
    const [method] = methods[idx];
    const optEl = optionEls[idx];
    const statusEl = optEl?.querySelector('.fuse-select-status');
    setHighlight(idx);
    onPreview(method, (isBusy) => {
      if (!menuEl) return;
      // Clear status badges from other items so only the active hover shows loading
      for (const el of optionEls) {
        const s = el.querySelector('.fuse-select-status');
        if (s && s !== statusEl) s.textContent = '';
      }
      if (statusEl) statusEl.textContent = isBusy ? '预览中…' : '';
    });
  };

  const open = () => {
    if (menuEl) {
      close(true);
      return;
    }
    closeActiveMethodMenu(true);

    const menu = document.createElement('div');
    menu.className = 'fuse-select-menu';
    menu.setAttribute('role', 'listbox');
    menuEl = menu;
    optionEls = [];

    methods.forEach(([val, lbl], idx) => {
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = 'fuse-select-option';
      opt.setAttribute('role', 'option');
      opt.setAttribute('aria-selected', val === value ? 'true' : 'false');
      if (val === value) opt.classList.add('selected');

      const check = document.createElement('span');
      check.className = 'fuse-select-check';
      check.textContent = val === value ? '✓' : '';

      const text = document.createElement('span');
      text.className = 'fuse-select-opt-label';
      text.textContent = lbl;

      const status = document.createElement('span');
      status.className = 'fuse-select-status';

      opt.append(check, text, status);
      opt.addEventListener('pointerenter', () => {
        triggerPreview(idx);
      });
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        close(false);
        if (val === value) {
          onCancelPreview();
          return;
        }
        onSelect(val);
      });
      optionEls.push(opt);
      menu.appendChild(opt);
    });

    menu.addEventListener('pointerleave', () => {
      const curIdx = methods.findIndex(([v]) => v === value);
      setHighlight(curIdx);
      for (const el of optionEls) {
        const s = el.querySelector('.fuse-select-status');
        if (s) s.textContent = '';
      }
      onCancelPreview();
    });

    document.body.appendChild(menu);
    setHighlight(
      Math.max(
        0,
        methods.findIndex(([v]) => v === value)
      )
    );
    positionMenu();
    trigger.classList.add('open');
    trigger.setAttribute('aria-expanded', 'true');
    activeCloseMenuFn = close;
    onOpenChange(true);

    const onOutsidePointer = (/** @type {PointerEvent} */ e) => {
      const t = /** @type {Node|null} */ (e.target);
      if (t && (trigger.contains(t) || menu.contains(t))) return;
      close(true);
    };
    const onKey = (/** @type {KeyboardEvent} */ e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(true);
        trigger.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        const next = (highlightIdx + 1) % methods.length;
        triggerPreview(next);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        const next = (highlightIdx - 1 + methods.length) % methods.length;
        triggerPreview(next);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const [chosen] = methods[highlightIdx];
        close(false);
        if (chosen === value) onCancelPreview();
        else onSelect(chosen);
      }
    };
    const onDismiss = () => close(true);

    window.addEventListener('pointerdown', onOutsidePointer, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onDismiss);
    const sidebar = trigger.closest('#right-sidebar');
    sidebar?.addEventListener('scroll', onDismiss);

    detachListeners = () => {
      window.removeEventListener('pointerdown', onOutsidePointer, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onDismiss);
      sidebar?.removeEventListener('scroll', onDismiss);
    };
  };

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    open();
  });
  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!menuEl) open();
    }
  });

  return wrap;
}

/**
 * Render reusable fusion parameter controls (used both for candidate preview and existing fused layers).
 * @param {{
 *   params: import('../../types.js').FuseParams,
 *   mode: 'local'|'full'|'patch',
 *   alignment?: {moved: boolean, dx: number, dy: number}|null,
 *   onPreviewMethod?: (method: import('../../types.js').FuseMethod, setLoading: (busy: boolean) => void) => void,
 *   onCancelMethodPreview?: () => void,
 *   onMenuOpenChange?: (open: boolean) => void,
 *   onChange: (patch: Partial<import('../../types.js').FuseParams>, immediate: boolean) => void
 * }} opts
 * @returns {HTMLDivElement}
 */
function buildFuseControls({
  params,
  mode,
  alignment,
  onPreviewMethod,
  onCancelMethodPreview,
  onMenuOpenChange,
  onChange,
}) {
  const box = document.createElement('div');
  box.className = 'fuse-box';

  // Method dropdown with hover preview
  const mRow = document.createElement('div');
  mRow.className = 'form-row';
  mRow.innerHTML = '<span>融回算法</span>';
  /** @type {Array<[import('../../types.js').FuseMethod, string]>} */
  const methods =
    mode === 'full'
      ? [
          ['confidence', '置信度自适应'],
          ['color_light', '色光优先'],
          ['original', '原始多频段'],
          ['multiband', 'Lab 多频段'],
          ['raw', '原始未调节'],
          ['full_original', '对位后整图'],
          ['pre_alignment', '未对齐生成图'],
        ]
      : [
          ['confidence', '置信度自适应'],
          ['color_light', '色光优先'],
          ['original', '原始多频段'],
          ['multiband', 'Lab 多频段'],
          ['raw', '原始未调节'],
        ];
  const isRaw = params.method === 'raw';
  const dropdown = buildMethodDropdown({
    methods,
    value: params.method,
    onPreview: (method, setLoading) => onPreviewMethod?.(method, setLoading),
    onCancelPreview: () => onCancelMethodPreview?.(),
    onOpenChange: (open) => onMenuOpenChange?.(open),
    onSelect: (method) => onChange({ method }, true),
  });
  mRow.appendChild(dropdown);
  box.appendChild(mRow);

  // Feather slider (0..32; 0px gives hard unfeathered cutout in 'raw' mode)
  const fRow = document.createElement('label');
  fRow.className = 'fuse-slider-row';
  const fLbl = document.createElement('span');
  fLbl.textContent = '羽化';
  const fIn = document.createElement('input');
  fIn.type = 'range';
  fIn.min = isRaw ? '0' : '1';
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

  // Tone strength slider (disabled in 'raw' mode because raw skips all color/tone adjustment)
  const tRow = document.createElement('label');
  tRow.className = 'fuse-slider-row';
  const tLbl = document.createElement('span');
  tLbl.textContent = '色调协调';
  const tIn = document.createElement('input');
  tIn.type = 'range';
  tIn.min = '0';
  tIn.max = '100';
  tIn.value = String(Math.round(params.toneStrength * 100));
  tIn.disabled = isRaw;
  if (isRaw) {
    tRow.title = '「原始未调节」不做色调/光照调整';
  }
  const tVal = document.createElement('span');
  tVal.textContent = isRaw ? '关闭' : `${Math.round(params.toneStrength * 100)}%`;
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
  let menuOpen = false;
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
    if (pendingRender && !menuOpen) {
      pendingRender = false;
      render();
    }
  };
  window.addEventListener('pointerup', endSliderDrag);
  window.addEventListener('pointercancel', endSliderDrag);

  const handleMenuOpenChange = (/** @type {boolean} */ open) => {
    menuOpen = open;
    if (!open && pendingRender && !sliderDragging) {
      pendingRender = false;
      render();
    }
  };

  const scheduleRender = () => {
    if (sliderDragging || menuOpen) {
      pendingRender = true;
      return;
    }
    render();
  };

  const render = () => {
    const vState = variantsStore.getState();
    const activeLayer = doc.getActiveLayer();
    container.innerHTML = '';

    // Case A: Pending AI candidates or live Patch preview waiting to be tuned and applied
    if (vState.candidates.length > 0) {
      const isPatch = vState.mode === 'patch';
      if (isPatch) {
        const heading = document.createElement('div');
        heading.className = 'panel-placeholder';
        heading.style.color = 'var(--text-primary)';
        heading.textContent = `补丁融回预览：${vState.sourceLayerName || '当前图层'}`;
        container.appendChild(heading);
      } else {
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
      }

      // Hold to compare original/base button
      const cmpBtn = document.createElement('button');
      cmpBtn.type = 'button';
      cmpBtn.className = 'btn btn-sm';
      cmpBtn.textContent = vState.comparingOriginal
        ? isPatch
          ? '正在显示底图…'
          : '正在显示原图…'
        : isPatch
          ? '按住对比底图'
          : '按住对比原图';
      cmpBtn.addEventListener('pointerdown', () => variants.setComparingOriginal(true));
      cmpBtn.addEventListener('pointerup', () => variants.setComparingOriginal(false));
      cmpBtn.addEventListener('pointerleave', () => {
        if (variantsStore.getState().comparingOriginal) {
          variants.setComparingOriginal(false);
        }
      });
      container.appendChild(cmpBtn);

      const needsFuse =
        isPatch || vState.mode === 'local' || Boolean(vState.selectionBackendAssetId);

      if (needsFuse) {
        const controls = buildFuseControls({
          params: vState.fuseParams,
          mode: vState.mode,
          alignment: vState.preview?.alignment ?? null,
          onPreviewMethod: (method, setLoading) => previewCandidateMethod(method, setLoading),
          onCancelMethodPreview: () => cancelCandidateMethodPreview(),
          onMenuOpenChange: handleMenuOpenChange,
          onChange(patch, immediate) {
            variants.updateFuseParams(patch);
            if (immediate) void refreshCandidatePreview();
            else scheduleCandidateFuseRefresh();
          },
        });
        container.appendChild(controls);

        if (isPatch) {
          const hideRow = document.createElement('label');
          hideRow.className = 'opt-check';
          hideRow.style.fontSize = '11px';
          const hideCb = document.createElement('input');
          hideCb.type = 'checkbox';
          hideCb.checked = vState.hideSourceOnApply;
          hideCb.addEventListener('change', () =>
            variants.setHideSourceOnApply(hideCb.checked)
          );
          hideRow.append(hideCb, document.createTextNode('应用后隐藏源图层'));
          container.appendChild(hideRow);
        }

        const actions = document.createElement('div');
        actions.className = 'ai-btn-grid';
        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'btn btn-sm btn-primary';
        applyBtn.disabled = vState.fusing || !vState.preview;
        applyBtn.textContent = vState.fusing
          ? '融回计算中…'
          : isPatch
            ? '应用为补丁图层'
            : '应用为融合图层';
        applyBtn.addEventListener('click', () => void applyCandidateAsFusedLayer());

        const discardBtn = document.createElement('button');
        discardBtn.type = 'button';
        discardBtn.className = 'btn btn-sm';
        discardBtn.textContent = isPatch ? '取消预览' : '放弃候选';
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
        onPreviewMethod: (method, setLoading) =>
          previewFusedLayerMethod(activeLayer.id, method, setLoading),
        onCancelMethodPreview: () => cancelFusedLayerMethodPreview(activeLayer.id),
        onMenuOpenChange: handleMenuOpenChange,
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
      <li><b>AI 局部修改</b>：建选区（M / L / W）→ 点选区栏「局部AI」输入描述 → 生成，候选出现在这里，挑一张调融回后「应用」</li>
      <li><b>补丁预览</b>：选中非主图图层 → 点「生成补丁」进入实时预览，可切换算法（含「原始未调节」）、调羽化/色调/对位，满意后再点「应用」</li>
      <li>选中任意融合图层 / 补丁图层，这里都会显示它的融回参数</li>`;
    container.appendChild(steps);

    const state = doc.getState();
    const patchBusy = busy.isBusy('patch-prepare');
    const canPatch = Boolean(activeLayer && activeLayer.assetId && activeLayer.id !== state.mainLayerId);
    const actions = document.createElement('div');
    actions.className = 'ai-btn-grid';
    const patchBtn = document.createElement('button');
    patchBtn.type = 'button';
    patchBtn.className = 'btn btn-sm';
    patchBtn.textContent = patchBusy ? '准备补丁中…' : '以当前图层生成补丁';
    patchBtn.disabled = !canPatch || patchBusy;
    patchBtn.title = canPatch
      ? `把「${activeLayer?.name}」按选区（无选区按其轮廓）融回底图并实时预览`
      : '请先在图层面板选中一个非主图的图片图层';
    patchBtn.addEventListener('click', () => void generatePatchFromActiveLayer());
    actions.appendChild(patchBtn);
    container.appendChild(actions);
  };

  render();
  let prevCandCount = variantsStore.getState().candidates.length;
  let prevSelId = variantsStore.getState().selectedId;
  variantsStore.subscribe(
    (s) =>
      `${s.mode}:${s.candidates.length}:${s.selectedId}:${s.sourceLayerId || ''}:${s.hideSourceOnApply}:${s.fusing}:${s.comparingOriginal}:${s.preview?.backendAssetId || ''}:${s.fuseParams.method}:${s.fuseParams.align}`,
    () => {
      const cur = variantsStore.getState();
      const nextCount = cur.candidates.length;
      if (nextCount !== prevCandCount || cur.selectedId !== prevSelId) {
        closeActiveMethodMenu(true);
      }
      prevSelId = cur.selectedId;
      if (prevCandCount === 0 && nextCount > 0) {
        const section = container.closest('.panel-section');
        if (section) {
          section.classList.remove('collapsed');
          const chevron = section.querySelector('.panel-chevron');
          if (chevron) chevron.textContent = '▾';
          section.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
      prevCandCount = nextCount;
      scheduleRender();
    }
  );
  documentStore.subscribe(
    (s) => `${s.revision}:${s.activeLayerId}:${s.mainLayerId}`,
    () => {
      closeActiveMethodMenu(true);
      scheduleRender();
    }
  );
  busyStore.subscribe(() => busy.isBusy('patch-prepare'), scheduleRender);
}

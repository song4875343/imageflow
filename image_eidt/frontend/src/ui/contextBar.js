// @ts-check

import { composer, composerStore } from '../ai/composer.js';
import { jobService, jobStore } from '../ai/jobService.js';
import { cropFromLayerWithSelection } from '../commands/patchCommands.js';
import {
  clearSelectionCommand,
  copySelectionToNewLayer,
  fillSelectionWithColor,
  invertSelectionCommand,
  sampleSelectionBackgroundColor,
  sampleVisibleColorAt,
} from '../commands/selectionCommands.js';
import { doc, documentStore } from '../core/document.js';
import { selection, selectionStore } from '../core/selection.js';
import { setBrushCursor } from '../render/overlays/brushCursor.js';
import { renderer } from '../render/renderer.js';
import { viewport } from '../render/viewport.js';
import { appStore } from '../state/store.js';
import { toolManager } from '../tools/toolManager.js';
import { promptFeatherSelection } from './actions.js';
import { showToast } from './toast.js';

const CONTEXT_BAR_TOOLS = new Set([
  'move',
  'marquee',
  'lasso',
  'selectBrush',
  'colorSelect',
]);

/** @typedef {'actions'|'ai'|'fill'} BarMode */

/** @type {BarMode} */
let barMode = 'actions';
let fillColor = '#ffffff';
let fillFeather = 0;
/** @type {'layer'|'inplace'} */
let fillTarget = 'layer';
let eyedropperActive = false;

/** @type {(() => void)|null} */
let refreshBarFn = null;
/** @type {(() => void)|null} */
let focusAiInputFn = null;
/** @type {(() => void)|null} */
let stopEyedropperFn = null;

/**
 * Open the contextual task bar directly in background-fill mode (e.g. Shift+F5 or Edit menu).
 */
export function openSelectionFillBar() {
  if (!selection.hasSelection()) {
    showToast('请先建立选区后再填色遮盖', 'info');
    return;
  }
  if (!appStore.getState().showContextBar) {
    appStore.setState({ showContextBar: true });
  }
  fillColor = sampleSelectionBackgroundColor();
  barMode = 'fill';
  refreshBarFn?.();
}

/**
 * Open the contextual task bar directly in AI local edit mode.
 */
export function openSelectionAiBar() {
  if (!selection.hasSelection()) {
    showToast('请先建立选区后再进行局部 AI 生成', 'info');
    return;
  }
  if (!appStore.getState().showContextBar) {
    appStore.setState({ showContextBar: true });
  }
  stopEyedropperFn?.();
  barMode = 'ai';
  refreshBarFn?.();
  focusAiInputFn?.();
}

/**
 * Close active eyedropper or collapse expanded context bar sub-mode back to neutral actions.
 * @returns {boolean} true if something was closed/collapsed
 */
export function closeContextBarSubmode() {
  if (eyedropperActive) {
    stopEyedropperFn?.();
    return true;
  }
  if (barMode !== 'actions') {
    barMode = 'actions';
    refreshBarFn?.();
    return true;
  }
  return false;
}

/**
 * Initialize PS-style neutral multi-action Contextual Task Bar beneath the active selection.
 * Default state shows peer selection actions (AI / Fill Cover / Copy / Crop / Transform / Invert / Feather / Deselect);
 * AI prompt input or Fill controls only expand when explicitly chosen.
 */
export function initContextBar() {
  const stage = document.getElementById('canvas-stage');
  if (!stage) return;

  const bar = document.createElement('div');
  bar.id = 'context-bar';
  bar.hidden = true;
  bar.innerHTML = `
    <span class="context-grip" title="拖动任务栏">⋮⋮</span>
    <div class="ctx-group" data-ctx-group="actions">
      <button type="button" class="btn btn-sm" id="ctx-open-ai" title="展开 AI 局部生成输入框">局部AI</button>
      <button type="button" class="btn btn-sm" id="ctx-open-fill" title="用背景色/自定义色填充选区遮盖前景 (Shift+F5)">填色遮盖</button>
      <button type="button" class="btn btn-sm" id="ctx-copy" title="复制选区为新图层 (Ctrl+J)">复制选区</button>
      <button type="button" class="btn btn-sm" id="ctx-crop" title="从当前图层按选区取图（附可编辑蒙版）">取图</button>
      <button type="button" class="btn btn-sm" id="ctx-transform" title="提取选区内容并自由变换 (Ctrl+T)">变形</button>
      <span class="ctx-sep"></span>
      <button type="button" class="btn btn-sm" id="ctx-invert" title="反向选择 (Ctrl+Shift+I)">反选</button>
      <button type="button" class="btn btn-sm" id="ctx-feather" title="羽化选区边界">羽化</button>
      <button type="button" class="btn btn-sm ctx-icon-close" id="ctx-clear" title="取消选区 (Ctrl+D)">×</button>
    </div>
    <div class="ctx-group" data-ctx-group="ai" hidden>
      <button type="button" class="btn btn-sm" id="ctx-ai-back" title="返回选区操作栏">←</button>
      <input type="text" id="ctx-prompt" placeholder="描述选区修改内容…" />
      <select id="ctx-count" title="生成张数">
        <option value="1">1张</option>
        <option value="2">2张</option>
        <option value="3">3张</option>
        <option value="4">4张</option>
      </select>
      <button type="button" class="btn btn-sm btn-primary" id="ctx-submit">生成</button>
      <button type="button" class="btn btn-sm" id="ctx-cancel" hidden>取消</button>
    </div>
    <div class="ctx-group" data-ctx-group="fill" hidden>
      <button type="button" class="btn btn-sm" id="ctx-fill-back" title="返回选区操作栏">←</button>
      <input type="color" id="ctx-fill-color" class="ctx-color-input" title="选择填充颜色" value="#ffffff" />
      <button type="button" class="btn btn-sm" id="ctx-fill-eyedropper" title="在画布上吸取颜色">吸管</button>
      <button type="button" class="btn btn-sm" id="ctx-fill-auto" title="自动采样选区外围背景色">自动底色</button>
      <label class="ctx-inline-field" title="填充边缘羽化像素">
        <span>羽化</span>
        <input type="number" id="ctx-fill-feather" min="0" max="32" step="1" value="0" />
      </label>
      <select id="ctx-fill-target" title="填充目标">
        <option value="layer">遮盖层</option>
        <option value="inplace">当前层</option>
      </select>
      <button type="button" class="btn btn-sm btn-primary" id="ctx-fill-apply">填充</button>
    </div>
  `;
  stage.appendChild(bar);

  const grip = /** @type {HTMLElement} */ (bar.querySelector('.context-grip'));
  const actionsGroup = /** @type {HTMLElement} */ (bar.querySelector('[data-ctx-group="actions"]'));
  const aiGroup = /** @type {HTMLElement} */ (bar.querySelector('[data-ctx-group="ai"]'));
  const fillGroup = /** @type {HTMLElement} */ (bar.querySelector('[data-ctx-group="fill"]'));

  const openAiBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-open-ai'));
  const openFillBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-open-fill'));
  const copyBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-copy'));
  const cropBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-crop'));
  const transformBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-transform'));
  const invertBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-invert'));
  const featherBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-feather'));
  const clearBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-clear'));

  const aiBackBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-ai-back'));
  const promptInput = /** @type {HTMLInputElement} */ (bar.querySelector('#ctx-prompt'));
  const countSelect = /** @type {HTMLSelectElement} */ (bar.querySelector('#ctx-count'));
  const submitBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-submit'));
  const cancelBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-cancel'));

  const fillBackBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-fill-back'));
  const fillColorInput = /** @type {HTMLInputElement} */ (bar.querySelector('#ctx-fill-color'));
  const eyedropperBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-fill-eyedropper'));
  const autoBgBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-fill-auto'));
  const fillFeatherInput = /** @type {HTMLInputElement} */ (bar.querySelector('#ctx-fill-feather'));
  const fillTargetSelect = /** @type {HTMLSelectElement} */ (bar.querySelector('#ctx-fill-target'));
  const fillApplyBtn = /** @type {HTMLButtonElement} */ (bar.querySelector('#ctx-fill-apply'));

  /** @type {{dx: number, dy: number}} */
  let userOffset = { dx: 0, dy: 0 };
  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let startOffX = 0;
  let startOffY = 0;

  const stopEyedropper = () => {
    if (!eyedropperActive) return;
    eyedropperActive = false;
    eyedropperBtn.classList.remove('active');
    const activeTool = toolManager.getActive();
    renderer.setCursor(activeTool?.cursor || 'default');
  };
  stopEyedropperFn = stopEyedropper;

  // Capture-phase eyedropper click on canvas stage when active
  stage.addEventListener(
    'pointerdown',
    (e) => {
      if (!eyedropperActive) return;
      if (bar.contains(/** @type {Node} */ (e.target))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.button === 2) {
        stopEyedropper();
        return;
      }
      if (e.button !== 0) return;
      const rect = stage.getBoundingClientRect();
      const docPt = viewport.screenToDoc(e.clientX - rect.left, e.clientY - rect.top);
      const picked = sampleVisibleColorAt(docPt.x, docPt.y);
      if (picked) {
        fillColor = picked;
        fillColorInput.value = picked;
        showToast(`已吸取颜色 ${picked.toUpperCase()}`, 'success');
      } else {
        showToast('此处为透明区域，未吸取到颜色', 'info');
      }
      stopEyedropper();
    },
    true
  );

  // Draggable grip
  grip.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    dragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    startOffX = userOffset.dx;
    startOffY = userOffset.dy;
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    userOffset = {
      dx: startOffX + (e.clientX - dragStartX),
      dy: startOffY + (e.clientY - dragStartY),
    };
    updatePosition();
  });
  grip.addEventListener('pointerup', (e) => {
    dragging = false;
    if (grip.hasPointerCapture(e.pointerId)) grip.releasePointerCapture(e.pointerId);
  });

  // Prevent canvas stage pointer handlers from stealing clicks or drawing brush cursor over context bar
  bar.addEventListener('pointerdown', (e) => e.stopPropagation());
  bar.addEventListener('pointermove', (e) => e.stopPropagation());
  bar.addEventListener('pointerenter', () => setBrushCursor(null));

  // Neutral action bar handlers
  openAiBtn.addEventListener('click', () => {
    stopEyedropper();
    barMode = 'ai';
    renderMode();
    promptInput.focus();
  });
  openFillBtn.addEventListener('click', () => {
    fillColor = sampleSelectionBackgroundColor();
    barMode = 'fill';
    renderMode();
  });
  copyBtn.addEventListener('click', () => {
    void copySelectionToNewLayer();
  });
  cropBtn.addEventListener('click', () => {
    void cropFromLayerWithSelection();
  });
  transformBtn.addEventListener('click', () => {
    stopEyedropper();
    toolManager.activate('transform');
  });
  invertBtn.addEventListener('click', () => {
    void invertSelectionCommand();
  });
  featherBtn.addEventListener('click', () => {
    void promptFeatherSelection();
  });
  clearBtn.addEventListener('click', () => {
    stopEyedropper();
    void clearSelectionCommand();
  });

  // AI sub-bar handlers
  aiBackBtn.addEventListener('click', () => {
    barMode = 'actions';
    renderMode();
  });
  promptInput.addEventListener('input', () => {
    composer.setPrompt(promptInput.value);
  });
  promptInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || !e.shiftKey)) {
      e.preventDefault();
      void jobService.submit('local');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      barMode = 'actions';
      renderMode();
    }
  });
  countSelect.addEventListener('change', () => {
    composer.setCount(Number(countSelect.value));
  });
  submitBtn.addEventListener('click', () => {
    void jobService.submit('local');
  });
  cancelBtn.addEventListener('click', () => {
    void jobService.cancel();
  });

  // Fill-cover sub-bar handlers
  fillBackBtn.addEventListener('click', () => {
    stopEyedropper();
    barMode = 'actions';
    renderMode();
  });
  fillColorInput.addEventListener('input', () => {
    fillColor = fillColorInput.value;
  });
  eyedropperBtn.addEventListener('click', () => {
    if (eyedropperActive) {
      stopEyedropper();
      return;
    }
    eyedropperActive = true;
    eyedropperBtn.classList.add('active');
    renderer.setCursor('crosshair');
    showToast('吸管已开启：在画布上点击吸取背景色（右击或 Esc 取消）', 'info');
  });
  autoBgBtn.addEventListener('click', () => {
    stopEyedropper();
    fillColor = sampleSelectionBackgroundColor();
    fillColorInput.value = fillColor;
    showToast(`已自动采样外围背景色 ${fillColor.toUpperCase()}`, 'info');
  });
  fillFeatherInput.addEventListener('change', () => {
    fillFeather = Math.max(0, Math.min(32, Math.round(Number(fillFeatherInput.value) || 0)));
    fillFeatherInput.value = String(fillFeather);
  });
  fillTargetSelect.addEventListener('change', () => {
    fillTarget = fillTargetSelect.value === 'inplace' ? 'inplace' : 'layer';
  });
  fillApplyBtn.addEventListener('click', async () => {
    stopEyedropper();
    const ok = await fillSelectionWithColor({
      color: fillColor,
      feather: fillFeather,
      target: fillTarget,
    });
    if (ok) {
      barMode = 'actions';
      renderMode();
    }
  });

  const renderMode = () => {
    const running = jobStore.getState().running;
    const effectiveMode = running ? 'ai' : barMode;
    actionsGroup.hidden = effectiveMode !== 'actions';
    aiGroup.hidden = effectiveMode !== 'ai';
    fillGroup.hidden = effectiveMode !== 'fill';

    if (effectiveMode === 'fill') {
      fillColorInput.value = fillColor;
      fillFeatherInput.value = String(fillFeather);
      fillTargetSelect.value = fillTarget;
    }
    if (effectiveMode !== 'fill') {
      stopEyedropper();
    }

    const activeLayer = doc.getActiveLayer();
    const hasImgLayer = Boolean(activeLayer && activeLayer.assetId);
    copyBtn.disabled = !hasImgLayer;
    cropBtn.disabled = !hasImgLayer;
    transformBtn.disabled = !hasImgLayer;

    updatePosition();
  };

  const updatePosition = () => {
    const app = appStore.getState();
    const sel = selectionStore.getState();
    const visible =
      app.showContextBar &&
      sel.hasSelection &&
      Boolean(sel.bounds) &&
      (CONTEXT_BAR_TOOLS.has(app.activeToolId) || barMode !== 'actions');

    bar.hidden = !visible;
    if (!visible || !sel.bounds) {
      if (!sel.hasSelection) {
        userOffset = { dx: 0, dy: 0 };
        barMode = 'actions';
        stopEyedropper();
      }
      return;
    }

    const stageRect = stage.getBoundingClientRect();
    const bottomCenter = viewport.docToScreen(
      sel.bounds.x + sel.bounds.w / 2,
      sel.bounds.y + sel.bounds.h
    );
    const barW = bar.offsetWidth || 420;
    const barH = bar.offsetHeight || 38;
    const left = Math.max(
      12,
      Math.min(stageRect.width - barW - 12, bottomCenter.x - barW / 2 + userOffset.dx)
    );
    const top = Math.max(
      12,
      Math.min(stageRect.height - barH - 12, bottomCenter.y + 12 + userOffset.dy)
    );
    bar.style.left = `${Math.round(left)}px`;
    bar.style.top = `${Math.round(top)}px`;
  };

  let wasJobRunning = jobStore.getState().running;
  const syncAiFields = () => {
    const comp = composer.getState();
    if (promptInput.value !== comp.prompt) promptInput.value = comp.prompt;
    countSelect.value = String(comp.count);
    const running = jobStore.getState().running;
    if (wasJobRunning && !running) {
      barMode = 'actions';
      stopEyedropper();
    }
    wasJobRunning = running;
    submitBtn.hidden = running;
    cancelBtn.hidden = !running;
    renderMode();
  };

  refreshBarFn = renderMode;
  focusAiInputFn = () => promptInput.focus();

  syncAiFields();
  renderMode();
  composerStore.subscribe((s) => `${s.prompt}:${s.count}`, syncAiFields);
  jobStore.subscribe((s) => s.running, syncAiFields);
  selectionStore.subscribe((s) => s.revision, () => {
    // Any new/updated selection from any of the 4 selection tools always starts in neutral actions mode
    barMode = 'actions';
    stopEyedropper();
    renderMode();
  });
  appStore.subscribe(
    (s) => s.activeToolId,
    () => {
      barMode = 'actions';
      stopEyedropper();
      renderMode();
    }
  );
  appStore.subscribe((s) => s.showContextBar, renderMode);
  documentStore.subscribe((s) => `${s.activeLayerId}:${s.revision}`, renderMode);
  viewport.subscribe(updatePosition);
}

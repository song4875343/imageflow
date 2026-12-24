// @ts-check

import { ICONS } from '../../icons/icons.js';
import { renderer } from '../render/renderer.js';
import { viewport } from '../render/viewport.js';
import { appStore } from '../state/store.js';
import {
  ANNOTATION_COLORS,
  exportAnnotationLayerAsRaster,
} from '../tools/annotateBrush.js';
import {
  applyColorSelection,
  autoDetectColorSelection,
} from '../tools/colorSelect.js';
import { alignActiveLayer } from '../tools/move.js';
import { perspectiveCropActions } from '../tools/perspectiveCrop.js';
import { toolManager } from '../tools/toolManager.js';
import { transformActions } from '../tools/transform.js';
import { getToolMeta } from './shortcuts.js';

/**
 * Create a segmented button group.
 * @template {string} T
 * @param {Array<{value: T, label: string}>} items
 * @param {T} current
 * @param {(val: T) => void} onSelect
 * @returns {HTMLDivElement}
 */
function makeSegmented(items, current, onSelect) {
  const wrap = document.createElement('div');
  wrap.className = 'opt-seg';
  /** @type {HTMLButtonElement[]} */
  const btns = [];
  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `opt-seg-btn ${item.value === current ? 'active' : ''}`;
    btn.textContent = item.label;
    btn.addEventListener('click', () => {
      btns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      onSelect(item.value);
    });
    btns.push(btn);
    wrap.appendChild(btn);
  }
  return wrap;
}

/**
 * Create a compact slider field.
 * @param {string} label
 * @param {number} min
 * @param {number} max
 * @param {number} value
 * @param {string} suffix
 * @param {(val: number) => void} onChange
 * @returns {{wrap: HTMLLabelElement, input: HTMLInputElement, setValue: (v: number) => void}}
 */
function makeSlider(label, min, max, value, suffix, onChange) {
  const wrap = document.createElement('label');
  wrap.className = 'opt-field';
  const lbl = document.createElement('span');
  lbl.textContent = label;
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.value = String(Math.round(value));
  const out = document.createElement('span');
  out.textContent = `${Math.round(value)}${suffix}`;
  input.addEventListener('input', () => {
    const v = Number(input.value);
    out.textContent = `${v}${suffix}`;
    onChange(v);
  });
  wrap.append(lbl, input, out);
  return {
    wrap,
    input,
    setValue(v) {
      const r = Math.round(v);
      input.value = String(r);
      out.textContent = `${r}${suffix}`;
    },
  };
}

/**
 * Create a compact numeric input field.
 * @param {string} label
 * @param {number} value
 * @param {(val: number) => void} onCommit
 * @param {{min?: number, max?: number, step?: number}} [opts]
 * @returns {{wrap: HTMLLabelElement, input: HTMLInputElement}}
 */
function makeNumberInput(label, value, onCommit, opts = {}) {
  const wrap = document.createElement('label');
  wrap.className = 'opt-field';
  const lbl = document.createElement('span');
  lbl.textContent = label;
  const input = document.createElement('input');
  input.type = 'number';
  if (opts.min !== undefined) input.min = String(opts.min);
  if (opts.max !== undefined) input.max = String(opts.max);
  if (opts.step !== undefined) input.step = String(opts.step);
  input.value = String(Math.round(value * 10) / 10);
  input.addEventListener('change', () => {
    const v = Number(input.value);
    if (!Number.isNaN(v)) onCommit(v);
  });
  wrap.append(lbl, input);
  return { wrap, input };
}

/** @param {HTMLElement} container */
function renderMoveOptions(container) {
  const checkLabel = document.createElement('label');
  checkLabel.className = 'opt-check';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = appStore.getState().autoSelectLayer;
  checkbox.addEventListener('change', () => {
    appStore.setState({ autoSelectLayer: checkbox.checked });
  });
  checkLabel.append(checkbox, document.createTextNode('自动选择图层'));

  const sep = document.createElement('div');
  sep.className = 'opt-sep';

  const alignGroup = document.createElement('div');
  alignGroup.className = 'opt-group';
  /** @type {Array<{edge: 'left'|'centerX'|'right'|'top'|'centerY'|'bottom', icon: string, title: string}>} */
  const aligns = [
    { edge: 'left', icon: 'alignLeft', title: '左对齐画布' },
    { edge: 'centerX', icon: 'alignCenterH', title: '水平居中' },
    { edge: 'right', icon: 'alignRight', title: '右对齐画布' },
    { edge: 'top', icon: 'alignTop', title: '顶对齐画布' },
    { edge: 'centerY', icon: 'alignCenterV', title: '垂直居中' },
    { edge: 'bottom', icon: 'alignBottom', title: '底对齐画布' },
  ];
  for (const item of aligns) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'icon-btn';
    btn.title = item.title;
    btn.innerHTML = ICONS[item.icon] || '';
    btn.addEventListener('click', () => alignActiveLayer(item.edge));
    alignGroup.appendChild(btn);
  }

  container.append(checkLabel, sep, alignGroup);
}

/** @param {HTMLElement} container */
function renderSelectionOpControls(container) {
  const s = appStore.getState();
  const seg = makeSegmented(
    [
      { value: 'replace', label: '新建' },
      { value: 'add', label: '加选' },
      { value: 'subtract', label: '减选' },
    ],
    s.selectionOp,
    (val) => appStore.setState({ selectionOp: val })
  );
  const feather = makeNumberInput(
    '羽化',
    s.selectionFeather,
    (v) => appStore.setState({ selectionFeather: Math.max(0, Math.min(64, Math.round(v))) }),
    { min: 0, max: 64, step: 1 }
  );
  container.append(seg, feather.wrap);
}

/** @param {HTMLElement} container */
function renderLassoOptions(container) {
  const s = appStore.getState();
  const modeSeg = makeSegmented(
    [
      { value: 'freehand', label: '自由套索' },
      { value: 'polygon', label: '多边形套索' },
    ],
    s.lassoMode,
    (val) => {
      appStore.setState({ lassoMode: val });
      toolManager.refreshHint();
    }
  );
  const sep = document.createElement('div');
  sep.className = 'opt-sep';
  container.append(modeSeg, sep);
  renderSelectionOpControls(container);
}

/** @param {HTMLElement} container */
function renderSelectBrushOptions(container) {
  const s = appStore.getState();
  const modeSeg = makeSegmented(
    [
      { value: 'add', label: '加选' },
      { value: 'subtract', label: '擦除' },
    ],
    s.selectBrushMode,
    (val) => appStore.setState({ selectBrushMode: val })
  );
  const sizeSlider = makeSlider('笔宽', 4, 200, s.selectBrushSize, 'px', (v) =>
    appStore.setState({ selectBrushSize: v })
  );
  const feather = makeNumberInput(
    '羽化',
    s.selectionFeather,
    (v) => appStore.setState({ selectionFeather: Math.max(0, Math.min(64, Math.round(v))) }),
    { min: 0, max: 64, step: 1 }
  );
  container.append(modeSeg, sizeSlider.wrap, feather.wrap);
  return appStore.subscribe(
    (st) => st.selectBrushSize,
    (v) => {
      if (document.activeElement !== sizeSlider.input) sizeSlider.setValue(v);
    }
  );
}

/** @param {HTMLElement} container */
function renderColorSelectOptions(container) {
  const s = appStore.getState();
  /** @type {ReturnType<typeof setTimeout>|null} */
  let reapplyTimer = null;
  const scheduleReapply = () => {
    if (reapplyTimer) clearTimeout(reapplyTimer);
    reapplyTimer = setTimeout(() => {
      reapplyTimer = null;
      const c = appStore.getState().colorSelectColor;
      if (c) void applyColorSelection(c, 'replace');
    }, 100);
  };

  const tolSlider = makeSlider('容差', 0, 255, s.colorSelectTolerance, '', (v) => {
    appStore.setState({ colorSelectTolerance: v });
    scheduleReapply();
  });
  const expSlider = makeSlider('外扩', 0, 8, s.colorSelectExpand, 'px', (v) => {
    appStore.setState({ colorSelectExpand: v });
    scheduleReapply();
  });

  const swatch = document.createElement('span');
  swatch.className = 'opt-swatch';
  const updateSwatch = (/** @type {{r:number,g:number,b:number}|null} */ c) => {
    swatch.style.background = c ? `rgb(${c.r},${c.g},${c.b})` : 'transparent';
    swatch.title = c ? `当前目标色 rgb(${c.r}, ${c.g}, ${c.b})` : '未取色（点击画布取色）';
  };
  updateSwatch(s.colorSelectColor);

  const autoBtn = document.createElement('button');
  autoBtn.type = 'button';
  autoBtn.className = 'btn btn-sm';
  autoBtn.textContent = '自动选文字色';
  autoBtn.addEventListener('click', () => {
    void autoDetectColorSelection();
  });

  container.append(tolSlider.wrap, expSlider.wrap, swatch, autoBtn);
  const unsub = appStore.subscribe((st) => st.colorSelectColor, updateSwatch);
  return () => {
    unsub();
    if (reapplyTimer) clearTimeout(reapplyTimer);
  };
}

/**
 * @param {HTMLElement} container
 * @param {'eraser'|'mask'} kind
 */
function renderSoftBrushOptions(container, kind) {
  const s = appStore.getState();
  const brush = kind === 'eraser' ? s.eraserBrush : s.maskBrush;
  const update = (/** @type {Partial<import('../types.js').BrushSettings>} */ patch) => {
    const cur = kind === 'eraser' ? appStore.getState().eraserBrush : appStore.getState().maskBrush;
    const next = { ...cur, ...patch };
    if (kind === 'eraser') appStore.setState({ eraserBrush: next });
    else appStore.setState({ maskBrush: next });
  };

  if (kind === 'mask') {
    const modeSeg = makeSegmented(
      [
        { value: 'hide', label: '隐藏(黑)' },
        { value: 'reveal', label: '恢复(白)' },
      ],
      s.maskBrushMode,
      (val) => {
        appStore.setState({ maskBrushMode: val });
        toolManager.refreshHint();
      }
    );
    const overlaySeg = makeSegmented(
      [
        { value: 'stroke', label: '绘制显红' },
        { value: 'always', label: '常显红' },
        { value: 'off', label: '无红' },
      ],
      s.maskOverlayMode,
      (val) => {
        appStore.setState({ maskOverlayMode: val });
        toolManager.refreshHint();
      }
    );
    overlaySeg.title = '蒙版红色覆盖显示（快捷键 \\ 切换常显红）';
    container.append(modeSeg, overlaySeg);
  }

  const sizeSlider = makeSlider('笔宽', 4, 240, brush.size, 'px', (v) => update({ size: v }));
  const opSlider = makeSlider('不透明度', 1, 100, brush.opacity * 100, '%', (v) => update({ opacity: v / 100 }));
  const flowSlider = makeSlider('流量', 1, 100, brush.flow * 100, '%', (v) => update({ flow: v / 100 }));
  const hardSlider = makeSlider('硬度', 0, 100, brush.hardness * 100, '%', (v) => update({ hardness: v / 100 }));

  container.append(sizeSlider.wrap, opSlider.wrap, flowSlider.wrap, hardSlider.wrap);

  // Sync brush size in-place when changed externally via '[' / ']' keys without rebuilding DOM!
  return appStore.subscribe(
    (st) => (kind === 'eraser' ? st.eraserBrush.size : st.maskBrush.size),
    (v) => {
      if (document.activeElement !== sizeSlider.input) sizeSlider.setValue(v);
    }
  );
}

/** @param {HTMLElement} container */
function renderTransformOptions(container) {
  const info = transformActions.getInfo();
  const t = info?.transform || { x: 0, y: 0, scaleX: 1, scaleY: 1, angle: 0, flipX: false, flipY: false };
  const wPx = info ? info.assetW * t.scaleX : 0;
  const hPx = info ? info.assetH * t.scaleY : 0;

  const xField = makeNumberInput('X', t.x, (v) => transformActions.updateNumeric({ x: v }));
  const yField = makeNumberInput('Y', t.y, (v) => transformActions.updateNumeric({ y: v }));
  const wField = makeNumberInput('W', wPx, (v) => transformActions.updateNumeric({ w: v }), { min: 4 });
  const hField = makeNumberInput('H', hPx, (v) => transformActions.updateNumeric({ h: v }), { min: 4 });
  const aField = makeNumberInput('角度', t.angle, (v) => transformActions.updateNumeric({ angle: v }));
  const syncCanvasLabel = document.createElement('label');
  syncCanvasLabel.className = 'opt-check';
  syncCanvasLabel.title = '确认变换时将画布调整为图层旋转后的边界';
  const syncCanvasInput = document.createElement('input');
  syncCanvasInput.type = 'checkbox';
  syncCanvasInput.addEventListener('change', () => {
    transformActions.setSyncCanvas(syncCanvasInput.checked);
  });
  syncCanvasLabel.append(syncCanvasInput, document.createTextNode('画布同步调整'));

  const mkBtn = (/** @type {string} */ text, /** @type {string} */ title, /** @type {() => void} */ fn, /** @type {boolean} */ primary = false) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = primary ? 'btn btn-sm btn-primary' : 'btn btn-sm';
    b.textContent = text;
    b.title = title;
    b.addEventListener('click', fn);
    return b;
  };

  container.append(
    xField.wrap,
    yField.wrap,
    wField.wrap,
    hField.wrap,
    aField.wrap,
    syncCanvasLabel,
    mkBtn('⇄', '水平镜像', () => transformActions.flip('x')),
    mkBtn('⇅', '垂直镜像', () => transformActions.flip('y')),
    mkBtn('↺90°', '逆时针旋转 90°', () => transformActions.rotateBy(-90)),
    mkBtn('↻90°', '顺时针旋转 90°', () => transformActions.rotateBy(90)),
    mkBtn('裁到内容', '裁掉透明边距', () => void transformActions.cropToContent()),
    mkBtn('确认', 'Enter 确认变换', () => transformActions.commit(), true),
    mkBtn('取消', 'Esc 取消变换', () => transformActions.cancel())
  );

  return transformActions.subscribe(() => {
    const latest = transformActions.getInfo();
    if (!latest) return;
    xField.input.value = String(Math.round(latest.transform.x));
    yField.input.value = String(Math.round(latest.transform.y));
    wField.input.value = String(Math.round(latest.assetW * latest.transform.scaleX));
    hField.input.value = String(Math.round(latest.assetH * latest.transform.scaleY));
    aField.input.value = String(Math.round(latest.transform.angle * 10) / 10);
  });
}

/** @param {HTMLElement} container */
function renderPerspectiveCropOptions(container) {
  const s = appStore.getState();
  const gridSlider = makeSlider(
    '预估网格',
    1,
    12,
    s.perspectiveGridDivisions,
    '格',
    (v) => {
      appStore.setState({ perspectiveGridDivisions: v });
      renderer.requestRender();
    }
  );
  const applyBtn = document.createElement('button');
  applyBtn.type = 'button';
  applyBtn.className = 'btn btn-sm btn-primary';
  applyBtn.textContent = '应用拉正（Enter）';
  applyBtn.addEventListener('click', () => perspectiveCropActions.apply());

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-sm';
  cancelBtn.textContent = '取消';
  cancelBtn.addEventListener('click', () => perspectiveCropActions.cancel());

  container.append(gridSlider.wrap, applyBtn, cancelBtn);
}

/** @returns {HTMLDivElement} */
function makeColorDots() {
  const wrap = document.createElement('div');
  wrap.className = 'color-dot-group';
  const cur = appStore.getState().annotateColor;
  /** @type {HTMLButtonElement[]} */
  const btns = [];
  for (const hex of ANNOTATION_COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `color-dot ${hex === cur ? 'active' : ''}`;
    b.style.background = hex;
    b.title = hex;
    b.addEventListener('click', () => {
      btns.forEach((el) => el.classList.remove('active'));
      b.classList.add('active');
      appStore.setState({ annotateColor: hex });
    });
    btns.push(b);
    wrap.appendChild(b);
  }
  return wrap;
}

/** @param {HTMLElement} container */
function renderAnnotateBrushOptions(container) {
  const s = appStore.getState();
  const modeSeg = makeSegmented(
    [
      { value: 'freehand', label: '涂鸦' },
      { value: 'polyline', label: '折线' },
      { value: 'rect', label: '矩形' },
      { value: 'arrow', label: '箭头' },
    ],
    s.annotateMode,
    (val) => {
      appStore.setState({ annotateMode: val });
      toolManager.refreshHint();
    }
  );
  const lwSlider = makeSlider('线宽', 1, 32, s.annotateLineWidth, 'px', (v) =>
    appStore.setState({ annotateLineWidth: v })
  );
  const expBtn = document.createElement('button');
  expBtn.type = 'button';
  expBtn.className = 'btn btn-sm';
  expBtn.textContent = '导出标注层';
  expBtn.addEventListener('click', () => void exportAnnotationLayerAsRaster());

  container.append(modeSeg, makeColorDots(), lwSlider.wrap, expBtn);
}

/** @param {HTMLElement} container */
function renderTextOptions(container) {
  const s = appStore.getState();
  const sizeInput = makeNumberInput(
    '字号',
    s.textFontSize,
    (v) => appStore.setState({ textFontSize: Math.max(12, Math.min(144, Math.round(v))) }),
    { min: 12, max: 144, step: 2 }
  );
  const expBtn = document.createElement('button');
  expBtn.type = 'button';
  expBtn.className = 'btn btn-sm';
  expBtn.textContent = '导出标注层';
  expBtn.addEventListener('click', () => void exportAnnotationLayerAsRaster());

  container.append(makeColorDots(), sizeInput.wrap, expBtn);
}

/** @param {HTMLElement} container */
function renderMarkerOptions(container) {
  const nextBadge = document.createElement('span');
  nextBadge.className = 'opt-field';
  const syncNum = (/** @type {number} */ n) => {
    nextBadge.textContent = `下一编号：#${n}`;
  };
  syncNum(appStore.getState().markerNextNumber);

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'btn btn-sm';
  resetBtn.textContent = '重置编号';
  resetBtn.addEventListener('click', () => appStore.setState({ markerNextNumber: 1 }));

  const expBtn = document.createElement('button');
  expBtn.type = 'button';
  expBtn.className = 'btn btn-sm';
  expBtn.textContent = '导出标注层';
  expBtn.addEventListener('click', () => void exportAnnotationLayerAsRaster());

  container.append(makeColorDots(), nextBadge, resetBtn, expBtn);
  return appStore.subscribe((st) => st.markerNextNumber, syncNum);
}

/** @param {HTMLElement} container */
function renderViewOptions(container) {
  const fitBtn = document.createElement('button');
  fitBtn.type = 'button';
  fitBtn.className = 'btn btn-sm';
  fitBtn.textContent = '适应屏幕';
  fitBtn.title = '适应屏幕（Ctrl+0）';
  fitBtn.addEventListener('click', () => viewport.fitToScreen());

  const actualBtn = document.createElement('button');
  actualBtn.type = 'button';
  actualBtn.className = 'btn btn-sm';
  actualBtn.textContent = '100%';
  actualBtn.title = '实际像素（Ctrl+1）';
  actualBtn.addEventListener('click', () => viewport.reset100());

  container.append(fitBtn, actualBtn);
}

export function initOptionsBar() {
  const titleEl = document.getElementById('options-tool-title');
  const contentEl = document.getElementById('options-content');

  /** @type {(() => void)|null} */
  let cleanupSub = null;

  /** @param {string} toolId */
  const sync = (toolId) => {
    if (cleanupSub) {
      cleanupSub();
      cleanupSub = null;
    }
    const meta = getToolMeta(toolId);
    if (titleEl) {
      titleEl.textContent = meta ? `${meta.label}（${meta.key}）` : toolId;
    }
    if (!contentEl) return;
    contentEl.innerHTML = '';

    if (toolId === 'move') renderMoveOptions(contentEl);
    else if (toolId === 'marquee') renderSelectionOpControls(contentEl);
    else if (toolId === 'lasso') renderLassoOptions(contentEl);
    else if (toolId === 'selectBrush') cleanupSub = renderSelectBrushOptions(contentEl);
    else if (toolId === 'colorSelect') cleanupSub = renderColorSelectOptions(contentEl);
    else if (toolId === 'eraser') cleanupSub = renderSoftBrushOptions(contentEl, 'eraser');
    else if (toolId === 'layerMaskBrush') cleanupSub = renderSoftBrushOptions(contentEl, 'mask');
    else if (toolId === 'transform') cleanupSub = renderTransformOptions(contentEl);
    else if (toolId === 'perspectiveCrop') renderPerspectiveCropOptions(contentEl);
    else if (toolId === 'annotateBrush') renderAnnotateBrushOptions(contentEl);
    else if (toolId === 'text') renderTextOptions(contentEl);
    else if (toolId === 'marker') cleanupSub = renderMarkerOptions(contentEl);
    else if (toolId === 'zoom' || toolId === 'hand') renderViewOptions(contentEl);
    else contentEl.textContent = toolManager.get(toolId)?.hint() ?? '';
  };

  sync(appStore.getState().activeToolId);
  appStore.subscribe((s) => s.activeToolId, sync);
  appStore.subscribe(
    (s) => `${s.lassoMode}:${s.maskBrushMode}:${s.maskOverlayMode}`,
    () => sync(appStore.getState().activeToolId)
  );
}

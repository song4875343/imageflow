// @ts-check

import { ICONS } from '../../../icons/icons.js';
import {
  reorderLayerCommand,
  setLayerOpacityCommand,
} from '../../commands/layerCommands.js';
import { assets } from '../../core/assets.js';
import { doc, documentStore } from '../../core/document.js';
import { history } from '../../core/history.js';
import { composeImageWithMask } from '../../core/raster.js';
import { renderer } from '../../render/renderer.js';
import { toolManager } from '../../tools/toolManager.js';
import {
  deleteLayerAction,
  duplicateOrCopySelectionAction,
  loadOtherImage,
  mergeSelectedLayersAction,
  setMainLayerAction,
  toggleLayerLockAction,
  toggleLayerVisibilityAction,
} from '../actions.js';

/** @type {string|null} */
let draggingLayerId = null;

/** @type {Map<string, string>} */
const maskThumbCache = new Map();

/** @type {Map<string, {key: string, url: string}>} */
const layerThumbCache = new Map();

/**
 * Render a compact layer thumbnail using its current transform.
 * @param {import('../../types.js').Layer} layer
 * @param {number} [maxDim]
 * @returns {string}
 */
function layerThumbnail(layer, maxDim = 72) {
  const asset = assets.get(layer.assetId);
  if (!asset) return '';
  const t = layer.transform;
  const key = [
    layer.assetId,
    layer.maskAssetId || '',
    layer.opacity,
    t.scaleX,
    t.scaleY,
    t.angle,
    t.flipX ? 1 : 0,
    t.flipY ? 1 : 0,
  ].join(':');
  const cached = layerThumbCache.get(layer.id);
  if (cached?.key === key) return cached.url;

  const scaledWidth = asset.width * Math.abs(t.scaleX);
  const scaledHeight = asset.height * Math.abs(t.scaleY);
  const radians = (t.angle * Math.PI) / 180;
  const boundsWidth = Math.abs(scaledWidth * Math.cos(radians)) + Math.abs(scaledHeight * Math.sin(radians));
  const boundsHeight = Math.abs(scaledWidth * Math.sin(radians)) + Math.abs(scaledHeight * Math.cos(radians));
  const ratio = Math.min(1, maxDim / Math.max(1, boundsWidth, boundsHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(boundsWidth * ratio - 1e-9));
  canvas.height = Math.max(1, Math.ceil(boundsHeight * ratio - 1e-9));
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.globalAlpha = layer.opacity;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(radians);
  ctx.scale(
    ratio * Math.abs(t.scaleX) * (t.flipX ? -1 : 1),
    ratio * Math.abs(t.scaleY) * (t.flipY ? -1 : 1)
  );
  const mask = layer.maskAssetId ? assets.get(layer.maskAssetId) : null;
  const drawable = mask ? composeImageWithMask(asset.image, mask.image) : asset.image;
  ctx.drawImage(drawable, -asset.width / 2, -asset.height / 2);
  const url = canvas.toDataURL('image/png');
  layerThumbCache.set(layer.id, { key, url });
  return url;
}

/**
 * Black/white thumbnail of a layer mask (white = visible, black = hidden).
 * @param {string} maskAssetId
 * @returns {string}
 */
function maskThumbnail(maskAssetId) {
  const cached = maskThumbCache.get(maskAssetId);
  if (cached) return cached;
  const mask = assets.get(maskAssetId);
  if (!mask) return '';
  const ratio = Math.min(1, 34 / Math.max(mask.width, mask.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(mask.width * ratio));
  c.height = Math.max(1, Math.round(mask.height * ratio));
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(mask.image, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/png');
  maskThumbCache.set(maskAssetId, url);
  return url;
}

/** @type {{layerId: string, startOpacity: number}|null} */
let opacityDrag = null;

/**
 * @param {import('../../types.js').LayerKind} kind
 * @returns {string}
 */
function kindLabel(kind) {
  if (kind === 'reference') return '参考图';
  if (kind === 'generated') return '生成图';
  if (kind === 'fused') return '融合图层';
  if (kind === 'annotation') return '标注';
  if (kind === 'text') return '文字';
  return '位图';
}

export function initLayersPanel() {
  const container = document.getElementById('panel-layers');
  if (!container) return;

  const render = () => {
    const state = documentStore.getState();
    container.innerHTML = '';

    if (state.layers.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'panel-placeholder';
      empty.textContent = '尚未打开图片，按 Ctrl+O 打开主图。';
      container.appendChild(empty);
      return;
    }

    const active = doc.getActiveLayer();

    // Opacity control for active layer
    const controls = document.createElement('div');
    controls.className = 'layers-controls';
    const opLabel = document.createElement('span');
    opLabel.textContent = '不透明度';
    const opSlider = document.createElement('input');
    opSlider.type = 'range';
    opSlider.min = '0';
    opSlider.max = '100';
    opSlider.value = String(Math.round((active ? active.opacity : 1) * 100));
    opSlider.disabled = !active;
    const opValue = document.createElement('span');
    opValue.textContent = `${opSlider.value}%`;

    opSlider.addEventListener('pointerdown', () => {
      if (!active) return;
      opacityDrag = { layerId: active.id, startOpacity: active.opacity };
    });
    opSlider.addEventListener('input', () => {
      if (!active) return;
      const pct = Number(opSlider.value);
      opValue.textContent = `${pct}%`;
      // Preview opacity directly on the canvas without mutating documentStore mid-drag
      // (mutating documentStore would rebuild the panel DOM and cancel the slider drag).
      renderer.setLayerPreviewOpacity(active.id, pct / 100);
    });
    opSlider.addEventListener('change', () => {
      if (!active) return;
      const next = Number(opSlider.value) / 100;
      const start =
        opacityDrag && opacityDrag.layerId === active.id
          ? opacityDrag.startOpacity
          : active.opacity;
      opacityDrag = null;
      if (start !== next) {
        const cmd = setLayerOpacityCommand(active.id, start, next);
        if (cmd) void history.execute(cmd);
      } else {
        renderer.clearLayerPreview(active.id);
      }
    });

    controls.append(opLabel, opSlider, opValue);
    container.appendChild(controls);

    // Layer rows displayed top-to-bottom (reverse of z-order array)
    const list = document.createElement('div');
    list.className = 'layers-list';

    const reversed = state.layers.slice().reverse();
    for (const layer of reversed) {
      const isMain = layer.id === state.mainLayerId;
      const isActive = layer.id === state.activeLayerId;
      const isSelected = state.selectedLayerIds.includes(layer.id);

      const row = document.createElement('div');
      row.className = 'layer-row';
      if (isActive) row.classList.add('active');
      else if (isSelected) row.classList.add('selected');
      if (!layer.visible) row.classList.add('hidden-layer');
      row.draggable = true;
      row.dataset.layerId = layer.id;

      // Thumbnail
      const thumb = document.createElement('div');
      thumb.className = 'layer-thumb';
      const thumbUrl = layerThumbnail(layer, 72);
      if (thumbUrl) {
        const img = document.createElement('img');
        img.src = thumbUrl;
        img.alt = layer.name;
        img.draggable = false;
        thumb.appendChild(img);
      }

      /** @type {HTMLElement|null} */
      let maskThumb = null;
      if (layer.maskAssetId) {
        maskThumb = document.createElement('div');
        maskThumb.className = 'layer-thumb layer-mask-thumb';
        maskThumb.title = '图层蒙版（白=显示，黑=隐藏）· 点击用图层蒙版画笔 Q 编辑';
        const murl = maskThumbnail(layer.maskAssetId);
        if (murl) {
          const mimg = document.createElement('img');
          mimg.src = murl;
          mimg.alt = '图层蒙版';
          mimg.draggable = false;
          maskThumb.appendChild(mimg);
        }
        maskThumb.addEventListener('click', (e) => {
          e.stopPropagation();
          doc.selectLayer(layer.id);
          toolManager.activate('layerMaskBrush');
        });
      }

      // Meta
      const meta = document.createElement('div');
      meta.className = 'layer-meta';
      const nameEl = document.createElement('div');
      nameEl.className = 'layer-name';
      nameEl.textContent = layer.name;
      nameEl.title = layer.name;

      const subEl = document.createElement('div');
      subEl.className = 'layer-sub';
      if (isMain) {
        const badge = document.createElement('span');
        badge.className = 'layer-main-badge';
        badge.textContent = '★ 主图';
        subEl.appendChild(badge);
      }
      const asset = assets.get(layer.assetId);
      const infoSpan = document.createElement('span');
      const maskTag = layer.maskAssetId ? ' · 蒙版' : '';
      infoSpan.textContent = asset
        ? `${kindLabel(layer.kind)} · ${asset.width}×${asset.height}${maskTag}`
        : `${kindLabel(layer.kind)}${maskTag}`;
      subEl.appendChild(infoSpan);
      meta.append(nameEl, subEl);

      // Quick action buttons
      const actions = document.createElement('div');
      actions.className = 'layer-actions';

      const eyeBtn = document.createElement('button');
      eyeBtn.type = 'button';
      eyeBtn.className = `layer-icon-btn ${layer.visible ? 'is-on' : ''}`;
      eyeBtn.title = layer.visible ? '隐藏图层' : '显示图层';
      eyeBtn.innerHTML = layer.visible ? ICONS.eye : ICONS.eyeOff;
      eyeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        void toggleLayerVisibilityAction(layer.id);
      });

      const lockBtn = document.createElement('button');
      lockBtn.type = 'button';
      lockBtn.className = `layer-icon-btn ${layer.locked ? 'is-on' : ''}`;
      lockBtn.title = layer.locked ? '已锁定（点击解锁）' : '未锁定（点击锁定）';
      lockBtn.innerHTML = layer.locked ? ICONS.lock : ICONS.unlock;
      lockBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        void toggleLayerLockAction(layer.id);
      });

      const starBtn = document.createElement('button');
      starBtn.type = 'button';
      starBtn.className = `layer-icon-btn ${isMain ? 'is-star' : ''}`;
      starBtn.title = isMain ? '当前为主图' : '置为主图';
      starBtn.innerHTML = ICONS.star;
      starBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        void setMainLayerAction(layer.id);
      });

      actions.append(eyeBtn, lockBtn, starBtn);
      row.append(thumb);
      if (maskThumb) row.append(maskThumb);
      row.append(meta, actions);

      row.addEventListener('click', (e) => {
        if (e.shiftKey) doc.selectLayer(layer.id, 'range');
        else if (e.ctrlKey || e.metaKey) doc.selectLayer(layer.id, 'toggle');
        else doc.selectLayer(layer.id, 'replace');
      });

      // Drag-and-drop reorder
      row.addEventListener('dragstart', (e) => {
        draggingLayerId = layer.id;
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', layer.id);
        }
      });

      row.addEventListener('dragover', (e) => {
        if (!draggingLayerId || draggingLayerId === layer.id) return;
        e.preventDefault();
        row.classList.add('drag-over');
      });

      row.addEventListener('dragleave', () => {
        row.classList.remove('drag-over');
      });

      row.addEventListener('drop', (e) => {
        e.preventDefault();
        row.classList.remove('drag-over');
        if (!draggingLayerId || draggingLayerId === layer.id) return;
        const targetIndex = doc.getLayerIndex(layer.id);
        const cmd = reorderLayerCommand(draggingLayerId, targetIndex);
        draggingLayerId = null;
        if (cmd) void history.execute(cmd);
      });

      row.addEventListener('dragend', () => {
        draggingLayerId = null;
        list.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
      });

      list.appendChild(row);
    }

    container.appendChild(list);

    // Footer action bar
    const footer = document.createElement('div');
    footer.className = 'layers-footer';

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-sm';
    addBtn.textContent = '＋ 加载';
    addBtn.title = '加载其他图片作为新图层（Ctrl+Shift+O）';
    addBtn.addEventListener('click', () => {
      void loadOtherImage();
    });

    const dupBtn = document.createElement('button');
    dupBtn.type = 'button';
    dupBtn.className = 'btn btn-sm';
    dupBtn.textContent = '复制';
    dupBtn.disabled = !active;
    dupBtn.title = '复制当前图层或选区（Ctrl+J）';
    dupBtn.addEventListener('click', () => {
      void duplicateOrCopySelectionAction();
    });

    const mergeableCount = state.selectedLayerIds.filter((id) => {
      if (id === state.mainLayerId) return false;
      const l = state.layers.find((item) => item.id === id);
      return Boolean(l && l.assetId);
    }).length;
    const mergeBtn = document.createElement('button');
    mergeBtn.type = 'button';
    mergeBtn.className = 'btn btn-sm';
    mergeBtn.textContent = '合并';
    mergeBtn.disabled = mergeableCount < 2;
    mergeBtn.title = 'Shift/Ctrl 多选 2 个以上非主图图层后合并（Ctrl+E）';
    mergeBtn.addEventListener('click', () => {
      void mergeSelectedLayersAction();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-sm';
    delBtn.textContent = '删除';
    delBtn.disabled = state.layers.length <= 1 || !active;
    delBtn.title = '删除选中图层（Delete）';
    delBtn.addEventListener('click', () => {
      void deleteLayerAction();
    });

    footer.append(addBtn, dupBtn, mergeBtn, delBtn);
    container.appendChild(footer);
  };

  render();
  documentStore.subscribe(
    (s) => `${s.revision}:${s.activeLayerId}:${s.selectedLayerIds.join(',')}`,
    render
  );
}

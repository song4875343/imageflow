// @ts-check

import { pyapi } from '../bridge/pyapi.js';
import { addLayerCommand } from '../commands/layerCommands.js';
import { assets } from '../core/assets.js';
import { doc } from '../core/document.js';
import { history } from '../core/history.js';
import { createLayer } from '../core/layer.js';
import { viewport } from '../render/viewport.js';
import { busy } from '../state/busy.js';
import { showToast } from '../ui/toast.js';
import { variants } from './variants.js';

/** @type {Record<string, string>} */
const METHOD_LABELS = {
  confidence: '置信度自适应',
  color_light: '色光优先',
  original: '原始多频段',
  multiband: 'Lab 多频段',
  raw: '原始未调节',
  full_original: '对位后整图',
  pre_alignment: '未对齐生成图',
};

/** @param {string} dataUrl @returns {Promise<HTMLImageElement>} */
function decodeImg(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('预览图像解码失败'));
    img.src = dataUrl;
  });
}

let previewReqSeq = 0;
/** @type {ReturnType<typeof setTimeout>|null} */
let debounceTimer = null;

/**
 * Run `ai_fuse` for the currently selected candidate and show live preview on canvas.
 */
export async function refreshCandidatePreview() {
  const state = variants.getState();
  const cand = variants.getSelectedCandidate();
  if (!cand || !state.baseBackendAssetId) return;

  const seq = ++previewReqSeq;
  variants.setFusing(true);
  const methodLabel = METHOD_LABELS[state.fuseParams.method] || state.fuseParams.method;
  busy.begin('fuse-preview', {
    label: `正在计算「${methodLabel}」融回预览…`,
    kind: 'fuse',
    delayMs: 150,
  });

  try {
    // Full-image mode without selection doesn't need fusion; preview raw candidate directly
    if (state.mode === 'full' && !state.selectionBackendAssetId) {
      const img = await decodeImg(cand.imageData);
      if (seq !== previewReqSeq) return;
      variants.setPreview({
        backendAssetId: cand.backendAssetId,
        imageData: cand.imageData,
        image: img,
        overlay: { x: 0, y: 0, w: cand.width, h: cand.height },
        alignment: { moved: false, dx: 0, dy: 0 },
        label: '整图生成',
      });
      return;
    }

    const res = await pyapi.aiFuse({
      baseAssetId: state.baseBackendAssetId,
      rawAssetId: cand.backendAssetId,
      contextBox: cand.contextBox,
      box: state.box,
      selectionAssetId: state.selectionBackendAssetId,
      mode: state.mode,
      params: state.fuseParams,
    });
    if (seq !== previewReqSeq) return;
    if (res?.error) throw new Error(res.error);
    const img = await decodeImg(res.imageData);
    if (seq !== previewReqSeq) return;
    variants.setPreview({
      backendAssetId: res.assetId,
      imageData: res.imageData,
      image: img,
      overlay: res.overlay,
      alignment: res.alignment || { moved: false, dx: 0, dy: 0 },
      label: res.label || state.fuseParams.method,
    });
  } catch (err) {
    if (seq !== previewReqSeq) return;
    variants.setFusing(false);
    showToast(`融回预览失败：${err instanceof Error ? err.message : String(err)}`, 'error');
  } finally {
    if (seq === previewReqSeq) {
      busy.end('fuse-preview');
    }
  }
}

/**
 * Schedule a debounced (300ms) fuse preview refresh when user drags sliders.
 */
export function scheduleCandidateFuseRefresh() {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void refreshCandidatePreview();
  }, 300);
}

/**
 * Commit the current fused preview as an editable `kind: 'fused'` layer (preserving FuseInfo for later re-tuning!).
 */
export async function applyCandidateAsFusedLayer() {
  const state = variants.getState();
  const cand = variants.getSelectedCandidate();
  const preview = state.preview;
  if (!cand || !preview || !state.baseBackendAssetId) {
    showToast('请先等待融回预览完成', 'info');
    return;
  }

  const asset = await assets.loadFromDataUrl(preview.imageData, {
    backendAssetId: preview.backendAssetId,
  });

  /** @type {import('../types.js').FuseInfo} */
  const fuseInfo = {
    rawAssetId: cand.backendAssetId,
    baseAssetId: state.baseBackendAssetId,
    box: state.box || { x: 0, y: 0, w: preview.overlay.w, h: preview.overlay.h },
    contextBox: cand.contextBox,
    selectionAssetId: state.selectionBackendAssetId,
    mode: state.mode,
    params: { ...state.fuseParams },
  };

  const isPatch = state.mode === 'patch';
  const layer = createLayer({
    kind: 'fused',
    name: isPatch
      ? `补丁 · ${preview.label}`
      : `AI 融合 · ${preview.label}`,
    assetId: asset.id,
    transform: { x: preview.overlay.x, y: preview.overlay.y },
    locked: false,
    fuse: fuseInfo,
  });

  const sourceLayerId = isPatch ? state.sourceLayerId : null;
  const hideSource = isPatch && Boolean(sourceLayerId) && state.hideSourceOnApply;
  const sourceLayer = sourceLayerId ? doc.getLayer(sourceLayerId) : null;
  const prevSourceVisible = sourceLayer ? sourceLayer.visible : true;
  const insertAt = sourceLayerId
    ? doc.getLayerIndex(sourceLayerId) + 1
    : undefined;

  variants.clear();

  if (hideSource && sourceLayerId && sourceLayer) {
    const prevActive = doc.getState().activeLayerId;
    await history.execute({
      label: `应用补丁图层「${layer.name}」`,
      do() {
        doc.updateLayer(sourceLayerId, { visible: false });
        doc.insertLayer(layer, insertAt);
      },
      undo() {
        doc.removeLayer(layer.id);
        doc.updateLayer(sourceLayerId, { visible: prevSourceVisible });
        if (prevActive && doc.getLayer(prevActive)) {
          doc.selectLayer(prevActive);
        }
      },
    });
  } else {
    await history.execute(addLayerCommand(layer, insertAt));
  }
  showToast(
    `已应用${isPatch ? '补丁' : '融合'}图层「${layer.name}」（选中该图层可随时再调融回参数）`,
    'success'
  );
}

/**
 * Apply a full-image candidate either as a new layer or by replacing the main image.
 * @param {boolean} replaceMain
 */
export async function applyFullCandidate(replaceMain) {
  const cand = variants.getSelectedCandidate();
  if (!cand) return;

  const asset = await assets.loadFromDataUrl(cand.imageData, {
    backendAssetId: cand.backendAssetId,
  });

  variants.clear();

  if (replaceMain) {
    const mainLayer = createLayer({
      kind: 'generated',
      name: `AI 全图 #${cand.sourceIndex}`,
      assetId: asset.id,
      locked: true,
    });
    history.clear();
    doc.resetDocument({
      width: asset.width,
      height: asset.height,
      mainLayer,
    });
    viewport.setDocumentSize(asset.width, asset.height);
    viewport.fitToScreen();
    showToast(`已替换为新主图（${asset.width}×${asset.height}）`, 'success');
    return;
  }

  const layer = createLayer({
    kind: 'generated',
    name: `AI 全图 #${cand.sourceIndex}`,
    assetId: asset.id,
    locked: false,
  });
  await history.execute(addLayerCommand(layer));
  showToast(`已将候选 #${cand.sourceIndex} 添加为新图层`, 'success');
}

/** @type {ReturnType<typeof setTimeout>|null} */
let retuneTimer = null;
let retuneSeq = 0;

/**
 * Re-run `ai_fuse` on an existing `kind === 'fused'` layer with updated FuseParams,
 * recording an undoable command so the user can iteratively tune light/tone/feather!
 * @param {string} layerId
 * @param {Partial<import('../types.js').FuseParams>} paramPatch
 * @param {boolean} [immediate]
 */
export function retuneFusedLayer(layerId, paramPatch, immediate = false) {
  const layer = doc.getLayer(layerId);
  if (!layer || !layer.fuse) return;
  const nextParams = { ...layer.fuse.params, ...paramPatch };

  const run = async () => {
    const latest = doc.getLayer(layerId);
    if (!latest || !latest.fuse) return;
    const seq = ++retuneSeq;
    const fuse = latest.fuse;
    const methodLabel = METHOD_LABELS[nextParams.method] || nextParams.method;
    busy.begin('fuse-retune', {
      label: `正在重算「${methodLabel}」融回…`,
      kind: 'fuse',
      delayMs: 150,
    });
    try {
      const res = await pyapi.aiFuse({
        baseAssetId: fuse.baseAssetId,
        rawAssetId: fuse.rawAssetId,
        contextBox: fuse.contextBox,
        box: fuse.box,
        selectionAssetId: fuse.selectionAssetId,
        mode: fuse.mode,
        params: nextParams,
      });
      if (seq !== retuneSeq) return;
      if (res?.error) throw new Error(res.error);

      const newAsset = await assets.loadFromDataUrl(res.imageData, {
        backendAssetId: res.assetId,
      });
      const beforeAssetId = latest.assetId;
      const beforeFuse = { ...fuse, params: { ...fuse.params } };
      const afterFuse = { ...fuse, params: { ...nextParams } };
      const beforeName = latest.name;
      const afterName = `${fuse.mode === 'patch' ? '补丁' : 'AI 融合'} · ${res.label || nextParams.method}`;

      await history.execute({
        label: `调整融回参数「${afterName}」`,
        do() {
          doc.updateLayer(layerId, {
            assetId: newAsset.id,
            fuse: afterFuse,
            name: afterName,
          });
        },
        undo() {
          doc.updateLayer(layerId, {
            assetId: beforeAssetId,
            fuse: beforeFuse,
            name: beforeName,
          });
        },
      });
    } catch (err) {
      showToast(`重新融回失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      if (seq === retuneSeq) {
        busy.end('fuse-retune');
      }
    }
  };

  if (retuneTimer) clearTimeout(retuneTimer);
  if (immediate) {
    void run();
  } else {
    retuneTimer = setTimeout(() => {
      retuneTimer = null;
      void run();
    }, 300);
  }
}

// @ts-check

import { hasPyApi, pyapi } from '../bridge/pyapi.js';
import { doc } from '../core/document.js';
import { exportVisibleCompositeDataUrl } from '../core/export.js';
import { selection } from '../core/selection.js';
import { busy } from '../state/busy.js';
import { appStore, createStore } from '../state/store.js';
import { requestSizeMismatchChoice } from '../ui/dialogs/sizeMismatchDialog.js';
import { showToast } from '../ui/toast.js';
import { composer } from './composer.js';
import { refreshCandidatePreview } from './fuse.js';
import { buildFullOutputPayload, generationOptionsStore } from './generationOptions.js';
import { modelSettings } from './modelSettings.js';
import { variants } from './variants.js';

/**
 * @typedef JobState
 * @property {boolean} running
 * @property {string|null} jobId
 * @property {'local'|'full'|null} mode
 * @property {string} status
 */

/** @type {JobState} */
const initialJobState = {
  running: false,
  jobId: null,
  mode: null,
  status: '就绪',
};

export const jobStore = createStore(initialJobState);

/**
 * Upload a data URL to Python image_store and return its backend assetId.
 * @param {string} dataUrl
 * @returns {Promise<string>}
 */
async function uploadDataUrl(dataUrl) {
  const res = await pyapi.assetPut(dataUrl);
  if (res?.error || !res?.assetId) {
    throw new Error(res?.error || '上传图像缓存失败');
  }
  return res.assetId;
}

/**
 * @param {boolean} running
 * @param {string|null} jobId
 * @param {'local'|'full'|null} mode
 * @param {string} status
 */
function setJobState(running, jobId, mode, status) {
  jobStore.setState({ running, jobId, mode, status });
  appStore.setState({ jobStatus: status });
}

export const jobService = {
  getState() {
    return jobStore.getState();
  },

  /**
   * @template S
   * @param {(s: JobState) => S} selector
   * @param {(val: S, prev: S) => void} cb
   */
  subscribe(selector, cb) {
    return jobStore.subscribe(selector, cb);
  },

  /**
   * Submit a local or full-image AI generation job.
   * @param {'local'|'full'} mode
   */
  async submit(mode) {
    if (!hasPyApi()) {
      showToast('当前非 pywebview 环境，无法调用 AI 接口', 'error');
      return;
    }
    if (jobStore.getState().running) {
      showToast('已有 AI 任务正在进行中，请等待或先取消', 'info');
      return;
    }
    if (!doc.hasDocument()) {
      showToast('请先打开主图', 'info');
      return;
    }

    const comp = composer.getState();
    const prompt = comp.prompt.trim();
    if (!prompt) {
      showToast('请先输入修改描述', 'info');
      return;
    }

    const hasSel = selection.hasSelection();
    if (mode === 'local' && !hasSel) {
      showToast('局部修改需要先用选区工具框选或涂抹区域', 'info');
      return;
    }

    const jobId = `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const modelId = modelSettings.getState().currentModelId || null;
    const summary = modelSettings.getDisplaySummary();
    const baseLabel = mode === 'local' ? 'AI 局部生成中' : 'AI 全图生成中';
    setJobState(true, jobId, mode, `${baseLabel}…`);
    busy.begin('ai-generate', {
      label: `正在准备画布数据…`,
      kind: 'ai',
      cancellable: true,
      onCancel: () => void jobService.cancel(),
      delayMs: 0,
    });
    // Let the pill and breathing glow paint before synchronous canvas export blocks
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));

    try {
      const baseDataUrl = exportVisibleCompositeDataUrl();
      if (!baseDataUrl) throw new Error('无法导出当前画布底图');
      const baseAssetId = await uploadDataUrl(baseDataUrl);

      const genOpts = generationOptionsStore.getState();
      const useSelection =
        mode === 'local' || (mode === 'full' && hasSel && genOpts.fuseSelectionOnly);
      /** @type {string|null} */
      let selectionAssetId = null;
      /** @type {string|null} */
      let maskDataUrl = null;
      if (useSelection) {
        maskDataUrl = selection.exportMaskDataUrl();
        if (maskDataUrl) {
          selectionAssetId = await uploadDataUrl(maskDataUrl);
        }
      }

      /** @type {string[]} */
      const referenceAssetIds = [];
      for (const ref of comp.references) {
        const refAssetId = await uploadDataUrl(ref.dataUrl);
        referenceAssetIds.push(refAssetId);
      }

      const box =
        mode === 'local'
          ? selection.getBounds()
          : { x: 0, y: 0, w: doc.getState().width, h: doc.getState().height };

      const payload = {
        jobId,
        mode,
        sourceAssetId: baseAssetId,
        box,
        selectionAssetId,
        prompt,
        model: modelId,
        referenceAssetIds,
        output: mode === 'full' ? buildFullOutputPayload() : {},
        count: comp.count,
      };

      busy.update('ai-generate', {
        label: summary ? `${baseLabel}（${summary}）…` : `${baseLabel}…`,
      });
      const res = await pyapi.aiGenerate(payload);
      if (res?.error === 'size_mismatch') {
        const choice = await requestSizeMismatchChoice({
          requested: res.requested,
          actual: res.actual,
          hasSelectionMask: Boolean(selectionAssetId),
        });
        if (choice === 'abandon') {
          showToast('已放弃本次尺寸不一致的结果', 'info');
          setJobState(false, null, null, '就绪');
          return;
        }
        busy.update('ai-generate', { label: '正在整理候选尺寸…', cancellable: false });
        /** @type {import('./variants.js').CandidateItem[]} */
        const resolved = [];
        for (const cand of res.candidates || []) {
          if (choice === 'resize') {
            const resized = await pyapi.resizeImageData(
              cand.imageData,
              res.requested.width,
              res.requested.height,
              null,
              null,
              false
            );
            if (resized?.error) throw new Error(resized.error);
            const storedId = await uploadDataUrl(resized.imageData);
            resolved.push({
              id: `cand-${cand.sourceIndex}-${Date.now()}`,
              backendAssetId: storedId,
              contextBox: { x: 0, y: 0, w: resized.width, h: resized.height },
              width: resized.width,
              height: resized.height,
              sourceIndex: cand.sourceIndex,
              imageData: resized.imageData,
            });
          } else {
            resolved.push({
              id: `cand-${cand.sourceIndex}-${Date.now()}`,
              backendAssetId: cand.assetId,
              contextBox: cand.contextBox,
              width: cand.width,
              height: cand.height,
              sourceIndex: cand.sourceIndex,
              imageData: cand.imageData,
            });
          }
        }
        variants.setBatch({
          mode,
          baseBackendAssetId: baseAssetId,
          selectionBackendAssetId: choice === 'actual' ? null : selectionAssetId,
          box,
          modelLabel: res.model ? `${res.model.provider} · ${res.model.model}` : '',
          candidates: resolved,
        });
        setJobState(false, null, null, '就绪');
        await refreshCandidatePreview();
        showToast(`已接收 ${resolved.length} 张候选，可在右侧调节融回参数`, 'success');
        return;
      }

      if (res?.error) throw new Error(res.error);

      /** @type {import('./variants.js').CandidateItem[]} */
      const cands = (res.candidates || []).map((/** @type {any} */ c) => ({
        id: `cand-${c.sourceIndex}-${Date.now()}`,
        backendAssetId: c.assetId,
        contextBox: c.contextBox,
        width: c.width,
        height: c.height,
        sourceIndex: c.sourceIndex,
        imageData: c.imageData,
      }));

      variants.setBatch({
        mode,
        baseBackendAssetId: baseAssetId,
        selectionBackendAssetId: selectionAssetId,
        box,
        modelLabel: res.model ? `${res.model.provider} · ${res.model.model}` : '',
        candidates: cands,
      });

      setJobState(false, null, null, '就绪');
      busy.end('ai-generate');
      await refreshCandidatePreview();
      showToast(`生成完成（${cands.length} 张候选），可在「候选与融回」中对比并应用`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setJobState(false, null, null, '就绪');
      showToast(`生成失败：${msg}`, 'error');
    } finally {
      busy.end('ai-generate');
    }
  },

  async cancel() {
    const { running, jobId } = jobStore.getState();
    if (!running || !jobId) return;
    try {
      busy.update('ai-generate', { label: '正在取消生成…', cancellable: false });
      await pyapi.aiCancel(jobId);
      setJobState(false, null, null, '已请求取消…');
      busy.end('ai-generate');
      showToast('已发送取消请求', 'info');
    } catch (err) {
      showToast(`取消失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  },
};

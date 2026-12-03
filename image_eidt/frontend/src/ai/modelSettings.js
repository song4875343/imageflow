// @ts-check

import { hasPyApi, pyapi } from '../bridge/pyapi.js';
import { createStore } from '../state/store.js';

/**
 * @typedef ImageModelItem
 * @property {string} id
 * @property {string} model
 * @property {string} provider
 * @property {string} baseurl
 * @property {string} [capability]
 */

/**
 * @typedef ModelSettingsState
 * @property {ImageModelItem[]} models
 * @property {string} currentModelId
 * @property {'api'|'webridge'} generationMode
 * @property {'gemini'|'chatgpt'} webridgeSite
 * @property {boolean} loaded
 */

/** @type {ModelSettingsState} */
const initialState = {
  models: [],
  currentModelId: '',
  generationMode: 'api',
  webridgeSite: 'gemini',
  loaded: false,
};

export const modelStore = createStore(initialState);

export const modelSettings = {
  getState() {
    return modelStore.getState();
  },

  /**
   * @template S
   * @param {(s: ModelSettingsState) => S} selector
   * @param {(val: S, prev: S) => void} cb
   */
  subscribe(selector, cb) {
    return modelStore.subscribe(selector, cb);
  },

  async refresh() {
    if (!hasPyApi()) return;
    try {
      const [modelsRes, wbRes] = await Promise.all([
        pyapi.getImageModels(),
        pyapi.getWebridgeSettings(),
      ]);
      modelStore.setState({
        models: Array.isArray(modelsRes?.models) ? modelsRes.models : [],
        currentModelId: modelsRes?.current_model || '',
        generationMode: wbRes?.mode === 'webridge' ? 'webridge' : 'api',
        webridgeSite: wbRes?.site === 'chatgpt' ? 'chatgpt' : 'gemini',
        loaded: true,
      });
    } catch {
      modelStore.setState({ loaded: true });
    }
  },

  /** @param {string} modelId */
  async selectModel(modelId) {
    const res = await pyapi.setCurrentImageModel(modelId);
    if (res?.error) throw new Error(res.error);
    modelStore.setState({ currentModelId: res.current_model || modelId });
  },

  /**
   * @param {{baseurl: string, key: string, model: string, provider: string}} input
   */
  async addModel(input) {
    const res = await pyapi.addImageModel(
      input.baseurl,
      input.key,
      input.model,
      input.provider
    );
    if (res?.error) throw new Error(res.error);
    await this.refresh();
  },

  /**
   * @param {string} originalId
   * @param {{baseurl: string, key: string, model: string, provider: string}} input
   */
  async updateModel(originalId, input) {
    const res = await pyapi.updateImageModel(
      originalId,
      input.baseurl,
      input.key,
      input.model,
      input.provider
    );
    if (res?.error) throw new Error(res.error);
    await this.refresh();
  },

  /** @param {string} modelId */
  async deleteModel(modelId) {
    const res = await pyapi.deleteImageModel(modelId);
    if (res?.error) throw new Error(res.error);
    await this.refresh();
  },

  /** @param {'api'|'webridge'} mode */
  async setGenerationMode(mode) {
    const res = await pyapi.setGenerationMode(mode);
    if (res?.error) throw new Error(res.error);
    modelStore.setState({
      generationMode: res.mode === 'webridge' ? 'webridge' : 'api',
    });
  },

  /** @param {'gemini'|'chatgpt'} site */
  async setWebridgeSite(site) {
    const res = await pyapi.setWebridgeSite(site);
    if (res?.error) throw new Error(res.error);
    modelStore.setState({
      webridgeSite: res.site === 'chatgpt' ? 'chatgpt' : 'gemini',
    });
  },

  /** @returns {string} */
  getDisplaySummary() {
    const s = modelStore.getState();
    if (s.generationMode === 'webridge') {
      return `WebBridge · ${s.webridgeSite === 'chatgpt' ? 'ChatGPT' : 'Gemini'}`;
    }
    const cur = s.models.find((m) => m.id === s.currentModelId);
    return cur ? `${cur.provider} · ${cur.model}` : '未配置模型';
  },
};

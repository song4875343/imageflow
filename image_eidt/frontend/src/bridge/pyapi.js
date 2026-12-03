// @ts-check

/**
 * Wait until pywebview injects window.pywebview.api.
 * Resolves immediately if already ready; resolves false after timeout (e.g. plain browser preview).
 * @param {number} [timeoutMs]
 * @returns {Promise<boolean>}
 */
export function waitForPywebviewReady(timeoutMs = 5000) {
  if (window.pywebview && window.pywebview.api) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let settled = false;
    /** @param {boolean} ready */
    const finish = (ready) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('pywebviewready', onReady);
      clearTimeout(timer);
      resolve(ready);
    };
    const onReady = () => finish(Boolean(window.pywebview && window.pywebview.api));
    window.addEventListener('pywebviewready', onReady);
    const timer = setTimeout(() => {
      finish(Boolean(window.pywebview && window.pywebview.api));
    }, timeoutMs);
  });
}

/**
 * @returns {boolean}
 */
export function hasPyApi() {
  return Boolean(window.pywebview && window.pywebview.api);
}

/**
 * Invoke a Python JS API method and parse JSON string replies automatically.
 * @template [T=any]
 * @param {string} method
 * @param {...any} args
 * @returns {Promise<T>}
 */
export async function callPyApi(method, ...args) {
  if (!window.pywebview || !window.pywebview.api) {
    throw new Error('pywebview API 不可用');
  }
  const fn = window.pywebview.api[method];
  if (typeof fn !== 'function') {
    throw new Error(`未找到后端方法: ${method}`);
  }
  const raw = await fn(...args);
  if (typeof raw === 'string') {
    try {
      return /** @type {T} */ (JSON.parse(raw));
    } catch {
      return /** @type {T} */ (raw);
    }
  }
  return /** @type {T} */ (raw);
}

/** Typed convenience wrappers for Python API endpoints. */
export const pyapi = {
  /** @returns {Promise<{cancelled?: boolean, error?: string, width?: number, height?: number, bg_image?: string, assetId?: string, name?: string, path?: string}>} */
  openImage() {
    return callPyApi('open_image');
  },

  /** @returns {Promise<{cancelled?: boolean, error?: string, data_url?: string, width?: number, height?: number, path?: string, name?: string, assetId?: string}>} */
  loadOtherImage() {
    return callPyApi('load_other_image');
  },

  /**
   * @param {string} imageData
   * @returns {Promise<{error?: string, width?: number, height?: number, bg_image?: string, assetId?: string, name?: string}>}
   */
  openImageData(imageData) {
    return callPyApi('open_image_data', imageData);
  },

  /**
   * @param {string} imageData
   * @returns {Promise<{cancelled?: boolean, error?: string, success?: boolean, path?: string}>}
   */
  saveImage(imageData) {
    return callPyApi('save_image', imageData);
  },

  /**
   * @param {string} imageData
   * @returns {Promise<{assetId?: string, width?: number, height?: number, error?: string}>}
   */
  assetPut(imageData) {
    return callPyApi('asset_put', imageData);
  },

  /**
   * @param {string} assetId
   * @returns {Promise<{imageData?: string, error?: string}>}
   */
  assetGet(assetId) {
    return callPyApi('asset_get', assetId);
  },

  /**
   * @param {string[]} assetIds
   * @returns {Promise<{ok?: boolean, removed?: number, error?: string}>}
   */
  assetDrop(assetIds) {
    return callPyApi('asset_drop', assetIds);
  },

  /** @returns {Promise<{theme?: string}>} */
  getTheme() {
    return callPyApi('get_theme');
  },

  /** @param {'dark'|'light'} theme */
  setTheme(theme) {
    return callPyApi('set_theme', theme);
  },

  /** @returns {Promise<{html?: string, error?: string}>} */
  getRoomspaceHtml() {
    return callPyApi('get_roomspace_html');
  },

  /**
   * @param {string} event
   * @param {object} [details]
   */
  debugLog(event, details) {
    return callPyApi('debug_log', event, details || {});
  },

  /** @returns {Promise<{current_model?: string, models?: Array<{id: string, baseurl: string, model: string, provider: string, capability?: string}>, error?: string}>} */
  getImageModels() {
    return callPyApi('get_image_models');
  },

  /** @param {string} modelId */
  setCurrentImageModel(modelId) {
    return callPyApi('set_current_image_model', modelId);
  },

  /**
   * @param {string} baseurl
   * @param {string} key
   * @param {string} model
   * @param {string} provider
   */
  addImageModel(baseurl, key, model, provider) {
    return callPyApi('add_image_model', baseurl, key, model, provider);
  },

  /**
   * @param {string} originalId
   * @param {string} baseurl
   * @param {string} key
   * @param {string} model
   * @param {string} provider
   */
  updateImageModel(originalId, baseurl, key, model, provider) {
    return callPyApi('update_image_model', originalId, baseurl, key, model, provider);
  },

  /** @param {string} modelId */
  deleteImageModel(modelId) {
    return callPyApi('delete_image_model', modelId);
  },

  /** @returns {Promise<{mode?: 'api'|'webridge', site?: 'gemini'|'chatgpt', error?: string}>} */
  getWebridgeSettings() {
    return callPyApi('get_webridge_settings');
  },

  /** @param {'api'|'webridge'} mode */
  setGenerationMode(mode) {
    return callPyApi('set_generation_mode', mode);
  },

  /** @param {'gemini'|'chatgpt'} site */
  setWebridgeSite(site) {
    return callPyApi('set_webridge_site', site);
  },

  /**
   * @param {object} job
   * @returns {Promise<any>}
   */
  aiGenerate(job) {
    return callPyApi('ai_generate', JSON.stringify(job));
  },

  /**
   * @param {object} req
   * @returns {Promise<any>}
   */
  aiFuse(req) {
    return callPyApi('ai_fuse', JSON.stringify(req));
  },

  /** @param {string} jobId */
  aiCancel(jobId) {
    return callPyApi('ai_cancel', jobId);
  },

  /**
   * @param {string} imageData
   * @param {number} width
   * @param {number} height
   * @param {string|null} [sourceImage]
   * @param {string|null} [selectionMask]
   * @param {boolean} [fitToSource]
   */
  resizeImageData(imageData, width, height, sourceImage = null, selectionMask = null, fitToSource = false) {
    return callPyApi(
      'resize_image_data',
      imageData,
      width,
      height,
      sourceImage,
      selectionMask,
      fitToSource
    );
  },

  /**
   * @param {string} baseImage
   * @param {string} sourceLayerImage
   * @param {string} selectionMask
   */
  createMaskPatchImageData(baseImage, sourceLayerImage, selectionMask) {
    return callPyApi(
      'create_mask_patch_image_data',
      baseImage,
      sourceLayerImage,
      selectionMask
    );
  },

  /**
   * @param {string} imageData
   * @param {Array<{x: number, y: number}>} quad
   * @param {number} outWidth
   * @param {number} outHeight
   * @returns {Promise<{imageData?: string, width?: number, height?: number, error?: string}>}
   */
  perspectiveCorrectImageData(imageData, quad, outWidth, outHeight) {
    return callPyApi(
      'perspective_correct_image_data',
      imageData,
      JSON.stringify(quad),
      Math.round(outWidth),
      Math.round(outHeight)
    );
  },
};

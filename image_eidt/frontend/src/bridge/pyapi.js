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
};

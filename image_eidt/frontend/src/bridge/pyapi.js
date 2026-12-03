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

// @ts-check

import { ICONS } from '../../icons/icons.js';
import { callPyApi, hasPyApi } from '../bridge/pyapi.js';
import { appStore } from '../state/store.js';

const STORAGE_KEY = 'imageflow.theme';

/**
 * @returns {'dark'|'light'}
 */
function readLocalTheme() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === 'light' || value === 'dark') return value;
  } catch {
    // ignore storage errors
  }
  return 'light';
}

/**
 * @param {'dark'|'light'} theme
 * @param {boolean} [persist]
 */
export function applyTheme(theme, persist = true) {
  const normalized = theme === 'dark' ? 'dark' : 'light';
  document.body.dataset.theme = normalized;
  appStore.setState({ theme: normalized });

  const toggleBtn = document.getElementById('theme-toggle-btn');
  if (toggleBtn) {
    toggleBtn.innerHTML = normalized === 'dark' ? ICONS.sun : ICONS.moon;
    toggleBtn.title = normalized === 'dark' ? '切换浅色主题' : '切换深色主题';
  }

  const frame = /** @type {HTMLIFrameElement|null} */ (
    document.getElementById('roomspace-frame')
  );
  if (frame && frame.contentWindow && frame.getAttribute('srcdoc')) {
    frame.contentWindow.postMessage({ type: 'roomspace-theme', theme: normalized }, '*');
  }

  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEY, normalized);
    } catch {
      // ignore storage errors
    }
    if (hasPyApi()) {
      callPyApi('set_theme', normalized).catch(() => {});
    }
  }
}

export function toggleTheme() {
  const current = appStore.getState().theme;
  applyTheme(current === 'dark' ? 'light' : 'dark', true);
}

export async function initTheme() {
  applyTheme(readLocalTheme(), false);
  const toggleBtn = document.getElementById('theme-toggle-btn');
  toggleBtn?.addEventListener('click', toggleTheme);

  if (!hasPyApi()) return;
  try {
    /** @type {{theme?: string}} */
    const res = await callPyApi('get_theme');
    if (res && (res.theme === 'dark' || res.theme === 'light')) {
      applyTheme(res.theme, false);
    }
  } catch {
    // keep local theme
  }
}

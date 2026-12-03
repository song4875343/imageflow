// @ts-check

import { callPyApi, hasPyApi } from '../bridge/pyapi.js';
import { appStore } from '../state/store.js';
import { initMenubar } from './menubar.js';
import { initOptionsBar } from './optionsBar.js';
import { initStatusBar } from './statusBar.js';
import { initTheme } from './theme.js';
import { showToast } from './toast.js';
import { initToolbar } from './toolbar.js';

let roomspaceLoaded = false;
let roomspaceLoading = false;

/**
 * Load EROOM HTML from Python backend into the roomspace iframe on demand.
 */
async function ensureRoomspaceLoaded() {
  if (roomspaceLoaded || roomspaceLoading) return;
  const frame = /** @type {HTMLIFrameElement|null} */ (
    document.getElementById('roomspace-frame')
  );
  if (!frame) return;

  if (!hasPyApi()) {
    showToast('当前非 pywebview 环境，无法加载空间设计页面', 'error');
    return;
  }

  roomspaceLoading = true;
  try {
    /** @type {{html?: string, error?: string}} */
    const res = await callPyApi('get_roomspace_html');
    if (res?.error) throw new Error(res.error);
    if (!res?.html) throw new Error('空间设计页面内容为空');
    frame.srcdoc = res.html;
    roomspaceLoaded = true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`加载空间设计失败：${msg}`, 'error');
  } finally {
    roomspaceLoading = false;
  }
}

/**
 * Switch between 'editor' and 'roomspace' workspaces.
 * @param {'editor'|'roomspace'} mode
 */
export function setWorkspace(mode) {
  appStore.setState({ workspace: mode });
  document.body.classList.toggle('mode-roomspace', mode === 'roomspace');

  const tabs = document.querySelectorAll('.workspace-tab');
  tabs.forEach((tab) => {
    const isActive = tab.getAttribute('data-workspace') === mode;
    tab.classList.toggle('active', isActive);
    tab.setAttribute('aria-selected', String(isActive));
  });

  if (mode === 'roomspace') {
    void ensureRoomspaceLoaded();
  }
}

/**
 * Toggle visibility of the right-hand panel dock and sync to EROOM.
 * @param {boolean} visible
 * @param {boolean} [notifyRoomspace]
 */
export function setPanelsVisible(visible, notifyRoomspace = true) {
  const next = Boolean(visible);
  appStore.setState({ panelsVisible: next });
  document.body.classList.toggle('panels-hidden', !next);

  if (notifyRoomspace) {
    const frame = /** @type {HTMLIFrameElement|null} */ (
      document.getElementById('roomspace-frame')
    );
    if (frame?.contentWindow && roomspaceLoaded) {
      frame.contentWindow.postMessage(
        { type: 'roomspace-panel-visibility', visible: next },
        '*'
      );
    }
  }
}

function bindPanelCollapsibles() {
  document.querySelectorAll('.panel-header').forEach((header) => {
    header.addEventListener('click', () => {
      const section = header.closest('.panel-section');
      if (!section) return;
      const collapsed = section.classList.toggle('collapsed');
      const chevron = header.querySelector('.panel-chevron');
      if (chevron) chevron.textContent = collapsed ? '▸' : '▾';
    });
  });
}

function bindRoomspaceBridge() {
  window.addEventListener('message', async (event) => {
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    const frame = /** @type {HTMLIFrameElement|null} */ (
      document.getElementById('roomspace-frame')
    );

    if (data.type === 'roomspace-ready') {
      if (frame?.contentWindow) {
        const state = appStore.getState();
        frame.contentWindow.postMessage(
          { type: 'roomspace-theme', theme: state.theme },
          '*'
        );
        frame.contentWindow.postMessage(
          { type: 'roomspace-panel-visibility', visible: state.panelsVisible },
          '*'
        );
      }
      return;
    }

    if (data.type === 'roomspace-panel-visibility') {
      setPanelsVisible(Boolean(data.visible), false);
      return;
    }

    if (data.type === 'roomspace-export') {
      setWorkspace('editor');
      const width = Number(data.width) || 0;
      const height = Number(data.height) || 0;
      showToast(
        `已接收空间设计输出（${width}×${height}），画布加载将在 M1 接入`,
        'success'
      );
      return;
    }

    if (data.type === 'roomspace-save-models') {
      let ok = false;
      let error = '';
      try {
        /** @type {{error?: string}} */
        const res = await callPyApi('save_roomspace_models', JSON.stringify(data.models));
        if (res?.error) throw new Error(res.error);
        ok = true;
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      frame?.contentWindow?.postMessage(
        { type: 'roomspace-save-models-result', id: data.id, ok, error },
        '*'
      );
      return;
    }

    if (data.type === 'roomspace-save-json') {
      let ok = false;
      let error = '';
      let path = '';
      try {
        /** @type {{error?: string, cancelled?: boolean, path?: string}} */
        const res = await callPyApi(
          'save_roomspace_json',
          data.content,
          data.suggestedName
        );
        if (res?.error) throw new Error(res.error);
        ok = !res?.cancelled;
        path = res?.path || '';
        if (res?.cancelled) error = '已取消保存';
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      frame?.contentWindow?.postMessage(
        { type: 'roomspace-save-json-result', id: data.id, ok, error, path },
        '*'
      );
    }
  });
}

export async function initShell() {
  initMenubar();
  initToolbar();
  initOptionsBar();
  initStatusBar();
  bindPanelCollapsibles();
  bindRoomspaceBridge();
  await initTheme();

  document.querySelectorAll('.workspace-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.getAttribute('data-workspace');
      if (target === 'editor' || target === 'roomspace') {
        setWorkspace(target);
      }
    });
  });

  window.addEventListener('keydown', (event) => {
    const target = /** @type {HTMLElement|null} */ (event.target);
    const isInput =
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable);
    if (isInput) return;

    if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      setPanelsVisible(!appStore.getState().panelsVisible);
    }
  });

  setWorkspace('editor');
}

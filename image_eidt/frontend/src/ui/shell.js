// @ts-check

import { modelSettings } from '../ai/modelSettings.js';
import { callPyApi, hasPyApi } from '../bridge/pyapi.js';
import { renderer } from '../render/renderer.js';
import { appStore } from '../state/store.js';
import { AnnotateBrushTool } from '../tools/annotateBrush.js';
import { ColorSelectTool } from '../tools/colorSelect.js';
import { EraserTool } from '../tools/eraser.js';
import { HandTool } from '../tools/hand.js';
import { LassoTool } from '../tools/lasso.js';
import { LayerMaskBrushTool } from '../tools/layerMaskBrush.js';
import { MarkerTool } from '../tools/marker.js';
import { MarqueeTool } from '../tools/marquee.js';
import { MoveTool } from '../tools/move.js';
import { PerspectiveCropTool } from '../tools/perspectiveCrop.js';
import { SelectBrushTool } from '../tools/selectBrush.js';
import { TextTool } from '../tools/text.js';
import { toolManager } from '../tools/toolManager.js';
import { TransformTool } from '../tools/transform.js';
import { ZoomTool } from '../tools/zoom.js';
import { openMainImage, openMainImageFromDataUrl } from './actions.js';
import { initBusyIndicator } from './busyIndicator.js';
import { initContextBar } from './contextBar.js';
import { initCanvasContextMenu } from './contextMenu.js';
import { initMenubar } from './menubar.js';
import { initOptionsBar } from './optionsBar.js';
import { initAdjustPanel } from './panels/adjustPanel.js';
import { initAiPanel } from './panels/aiPanel.js';
import { initLayersPanel } from './panels/layersPanel.js';
import { initVariantsPanel } from './panels/variantsPanel.js';
import { initShortcuts } from './shortcuts.js';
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

    if (data.type === 'roomspace-export' && typeof data.imageData === 'string') {
      setWorkspace('editor');
      await openMainImageFromDataUrl(data.imageData, '空间设计输出');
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

function registerCoreTools() {
  toolManager.register(new MoveTool());
  toolManager.register(new TransformTool());
  toolManager.register(new MarqueeTool());
  toolManager.register(new LassoTool());
  toolManager.register(new SelectBrushTool());
  toolManager.register(new ColorSelectTool());
  toolManager.register(new EraserTool());
  toolManager.register(new LayerMaskBrushTool());
  toolManager.register(new PerspectiveCropTool());
  toolManager.register(new AnnotateBrushTool());
  toolManager.register(new TextTool());
  toolManager.register(new MarkerTool());
  toolManager.register(new HandTool());
  toolManager.register(new ZoomTool());
}

export async function initShell() {
  const togglePanels = () => setPanelsVisible(!appStore.getState().panelsVisible);

  registerCoreTools();

  const stage = document.getElementById('canvas-stage');
  const canvasEl = /** @type {HTMLCanvasElement|null} */ (
    document.getElementById('editor-canvas')
  );
  if (stage && canvasEl) {
    renderer.init(stage, canvasEl, {
      onPointerDown: (e) => toolManager.handlePointerDown(e),
      onPointerMove: (e) => toolManager.handlePointerMove(e),
      onPointerUp: (e) => toolManager.handlePointerUp(e),
      onDoubleClick: (e) => toolManager.handleDoubleClick(e),
    });
  }

  initMenubar({ togglePanels });
  initToolbar();
  initOptionsBar();
  initStatusBar();
  initLayersPanel();
  initAdjustPanel();
  initAiPanel();
  initVariantsPanel();
  initContextBar();
  initCanvasContextMenu();
  initBusyIndicator();
  initShortcuts({ togglePanels });
  bindPanelCollapsibles();
  bindRoomspaceBridge();
  await initTheme();
  void modelSettings.refresh();

  toolManager.activate('move');

  document.getElementById('empty-open-btn')?.addEventListener('click', () => {
    void openMainImage();
  });

  document.querySelectorAll('.workspace-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.getAttribute('data-workspace');
      if (target === 'editor' || target === 'roomspace') {
        setWorkspace(target);
      }
    });
  });

  setWorkspace('editor');
}

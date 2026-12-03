// @ts-check

import { assets } from '../core/assets.js';
import { doc, documentStore } from '../core/document.js';
import { appStore } from '../state/store.js';
import { viewport } from './viewport.js';

/** @type {any} */
let fabricCanvas = null;
/** @type {HTMLElement|null} */
let stageEl = null;
/** @type {HTMLCanvasElement|null} */
let canvasEl = null;
/** @type {HTMLElement|null} */
let emptyEl = null;
/** @type {ResizeObserver|null} */
let resizeObserver = null;

/** @type {Map<string, {obj: any, assetId: string|null}>} */
const layerObjects = new Map();

/** @type {CanvasPattern|null} */
let checkerPattern = null;

/**
 * @typedef RendererPointerCallbacks
 * @property {(e: import('../types.js').ToolPointerEvent) => void} onPointerDown
 * @property {(e: import('../types.js').ToolPointerEvent) => void} onPointerMove
 * @property {(e: import('../types.js').ToolPointerEvent) => void} onPointerUp
 */

/** @type {RendererPointerCallbacks|null} */
let callbacks = null;

/** @type {{active: boolean, lastX: number, lastY: number}} */
const middlePan = { active: false, lastX: 0, lastY: 0 };

/**
 * Build a crisp 16x16 checkerboard pattern for transparent canvas backing.
 * @param {CanvasRenderingContext2D} ctx
 * @returns {CanvasPattern|null}
 */
function getCheckerPattern(ctx) {
  if (checkerPattern) return checkerPattern;
  const tile = document.createElement('canvas');
  tile.width = 16;
  tile.height = 16;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;
  tctx.fillStyle = '#d4d4d8';
  tctx.fillRect(0, 0, 16, 16);
  tctx.fillStyle = '#a1a1aa';
  tctx.fillRect(0, 0, 8, 8);
  tctx.fillRect(8, 8, 8, 8);
  checkerPattern = ctx.createPattern(tile, 'repeat');
  return checkerPattern;
}

/**
 * Apply a Layer's transform & display attributes to its Fabric object.
 * @param {any} obj
 * @param {import('../types.js').Layer} layer
 * @param {import('../types.js').LayerTransform} [transformOverride]
 */
function applyLayerProps(obj, layer, transformOverride) {
  const t = transformOverride || layer.transform;
  obj.set({
    left: t.x,
    top: t.y,
    scaleX: t.scaleX,
    scaleY: t.scaleY,
    angle: t.angle,
    flipX: t.flipX,
    flipY: t.flipY,
    visible: layer.visible,
    opacity: layer.opacity,
    originX: 'left',
    originY: 'top',
    selectable: false,
    evented: false,
    hasControls: false,
    hasBorders: false,
    objectCaching: true,
  });
  obj.setCoords();
}

/**
 * Create a Fabric object for a layer.
 * @param {import('../types.js').Layer} layer
 * @returns {any|null}
 */
function createFabricObjectForLayer(layer) {
  if (!layer.assetId) return null;
  const asset = assets.get(layer.assetId);
  if (!asset) return null;
  const imgObj = new fabric.Image(asset.image, {
    left: layer.transform.x,
    top: layer.transform.y,
    originX: 'left',
    originY: 'top',
    selectable: false,
    evented: false,
    hasControls: false,
    hasBorders: false,
    objectCaching: true,
  });
  applyLayerProps(imgObj, layer);
  return imgObj;
}

function getCanvasBgColor() {
  return appStore.getState().theme === 'light' ? '#dfe4df' : '#2b2b2b';
}

function syncDocumentToFabric() {
  if (!fabricCanvas) return;
  const state = documentStore.getState();
  const hasDoc = state.width > 0 && state.height > 0 && state.layers.length > 0;

  if (emptyEl) {
    emptyEl.hidden = hasDoc;
    emptyEl.style.display = hasDoc ? 'none' : 'flex';
  }

  const wrapper = fabricCanvas.wrapperEl;
  if (wrapper) {
    wrapper.style.display = hasDoc ? 'block' : 'none';
  }

  viewport.setDocumentSize(state.width, state.height);

  if (!hasDoc) {
    fabricCanvas.clear();
    layerObjects.clear();
    fabricCanvas.setBackgroundColor(getCanvasBgColor(), () => {
      fabricCanvas.requestRenderAll();
    });
    return;
  }

  const liveIds = new Set(state.layers.map((l) => l.id));
  for (const [id, entry] of layerObjects.entries()) {
    if (!liveIds.has(id)) {
      fabricCanvas.remove(entry.obj);
      layerObjects.delete(id);
    }
  }

  /** @type {any[]} */
  const orderedObjects = [];
  for (const layer of state.layers) {
    let entry = layerObjects.get(layer.id);
    if (!entry || entry.assetId !== layer.assetId) {
      if (entry) fabricCanvas.remove(entry.obj);
      const obj = createFabricObjectForLayer(layer);
      if (obj) {
        entry = { obj, assetId: layer.assetId };
        layerObjects.set(layer.id, entry);
        fabricCanvas.add(obj);
      } else {
        layerObjects.delete(layer.id);
        continue;
      }
    } else {
      applyLayerProps(entry.obj, layer);
    }
    orderedObjects.push(entry.obj);
  }

  orderedObjects.forEach((obj, idx) => {
    fabricCanvas.moveTo(obj, idx);
  });

  fabricCanvas.setViewportTransform(viewport.toFabricTransform());
  fabricCanvas.requestRenderAll();
}

/**
 * Draw document checkerboard backing before objects, and active layer guide after objects.
 */
function attachCanvasOverlays() {
  if (!fabricCanvas) return;

  fabricCanvas.on('before:render', () => {
    // nothing needed here; draw artboard in background via after-clear hook below
  });

  const origRenderAll = fabricCanvas.renderCanvas.bind(fabricCanvas);
  fabricCanvas.renderCanvas = function patchedRenderCanvas(
    /** @type {CanvasRenderingContext2D} */ ctx,
    /** @type {any[]} */ objects
  ) {
    const state = documentStore.getState();
    const hasDoc = state.width > 0 && state.height > 0 && state.layers.length > 0;
    if (!hasDoc) {
      origRenderAll(ctx, objects);
      return;
    }

    // Let Fabric clear & draw background, then draw artboard backdrop & clip objects cleanly
    this.clearContext(ctx);
    ctx.fillStyle = getCanvasBgColor();
    ctx.fillRect(0, 0, this.width, this.height);

    const vpt = this.viewportTransform || [1, 0, 0, 1, 0, 0];
    ctx.save();
    ctx.transform(vpt[0], vpt[1], vpt[2], vpt[3], vpt[4], vpt[5]);

    // Subtle drop shadow + checkerboard backing for document bounds
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = 14 / Math.max(0.1, vpt[0]);
    ctx.shadowOffsetY = 2 / Math.max(0.1, vpt[0]);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, state.width, state.height);
    ctx.restore();

    const pattern = getCheckerPattern(ctx);
    if (pattern) {
      ctx.save();
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, state.width, state.height);
      ctx.restore();
    }

    ctx.restore();

    // Render all Fabric layer objects
    this._renderObjects(ctx, objects);

    // Draw artboard frame & active layer indicator in screen crispness
    ctx.save();
    ctx.transform(vpt[0], vpt[1], vpt[2], vpt[3], vpt[4], vpt[5]);
    const invZoom = 1 / Math.max(0.05, vpt[0]);

    ctx.strokeStyle = 'rgba(128, 128, 128, 0.45)';
    ctx.lineWidth = invZoom;
    ctx.strokeRect(0, 0, state.width, state.height);

    // Subtle active layer guide when move tool is active and layer is unlocked/non-main
    const activeLayer = doc.getActiveLayer();
    if (
      activeLayer &&
      activeLayer.visible &&
      activeLayer.id !== state.mainLayerId &&
      appStore.getState().activeToolId === 'move'
    ) {
      const bounds = renderer.getLayerBounds(activeLayer.id);
      if (bounds) {
        ctx.strokeStyle = '#3b82f6';
        ctx.lineWidth = 1.5 * invZoom;
        ctx.setLineDash([6 * invZoom, 4 * invZoom]);
        ctx.strokeRect(bounds.x, bounds.y, bounds.w, bounds.h);
        ctx.setLineDash([]);
      }
    }

    ctx.restore();
  };
}

/**
 * Convert a DOM Mouse/Pointer event to a ToolPointerEvent in both screen and doc space.
 * @param {MouseEvent|PointerEvent} ev
 * @returns {import('../types.js').ToolPointerEvent}
 */
function toToolPointerEvent(ev) {
  const rect = stageEl ? stageEl.getBoundingClientRect() : { left: 0, top: 0 };
  const screenX = ev.clientX - rect.left;
  const screenY = ev.clientY - rect.top;
  const docPt = viewport.screenToDoc(screenX, screenY);
  return {
    x: docPt.x,
    y: docPt.y,
    screenX,
    screenY,
    button: ev.button,
    shiftKey: ev.shiftKey,
    altKey: ev.altKey,
    ctrlKey: ev.ctrlKey || ev.metaKey,
    originalEvent: ev,
  };
}

function bindStageInteractions() {
  if (!stageEl) return;

  stageEl.addEventListener(
    'wheel',
    (ev) => {
      if (!doc.hasDocument()) return;
      ev.preventDefault();
      const rect = stageEl ? stageEl.getBoundingClientRect() : { left: 0, top: 0 };
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      const factor = ev.deltaY < 0 ? 1.15 : 1 / 1.15;
      viewport.zoomBy(factor, sx, sy);
    },
    { passive: false }
  );

  stageEl.addEventListener('pointerdown', (ev) => {
    if (!doc.hasDocument()) return;
    if (ev.button === 1) {
      ev.preventDefault();
      middlePan.active = true;
      middlePan.lastX = ev.clientX;
      middlePan.lastY = ev.clientY;
      stageEl?.setPointerCapture(ev.pointerId);
      renderer.setCursor('grabbing');
      return;
    }
    if (ev.button !== 0) return;
    stageEl?.setPointerCapture(ev.pointerId);
    callbacks?.onPointerDown(toToolPointerEvent(ev));
  });

  stageEl.addEventListener('pointermove', (ev) => {
    if (!doc.hasDocument()) return;
    if (middlePan.active) {
      const dx = ev.clientX - middlePan.lastX;
      const dy = ev.clientY - middlePan.lastY;
      middlePan.lastX = ev.clientX;
      middlePan.lastY = ev.clientY;
      viewport.panBy(dx, dy);
      return;
    }
    callbacks?.onPointerMove(toToolPointerEvent(ev));
  });

  /** @param {PointerEvent} ev */
  const endPointer = (ev) => {
    if (middlePan.active) {
      middlePan.active = false;
      if (stageEl?.hasPointerCapture(ev.pointerId)) {
        stageEl.releasePointerCapture(ev.pointerId);
      }
      renderer.setCursor('default');
      return;
    }
    if (!doc.hasDocument()) return;
    if (stageEl?.hasPointerCapture(ev.pointerId)) {
      stageEl.releasePointerCapture(ev.pointerId);
    }
    callbacks?.onPointerUp(toToolPointerEvent(ev));
  };

  stageEl.addEventListener('pointerup', endPointer);
  stageEl.addEventListener('pointercancel', endPointer);
}

export const renderer = {
  /**
   * Initialize the Fabric canvas inside the stage element.
   * @param {HTMLElement} stage
   * @param {HTMLCanvasElement} canvas
   * @param {RendererPointerCallbacks} pointerCallbacks
   */
  init(stage, canvas, pointerCallbacks) {
    stageEl = stage;
    canvasEl = canvas;
    emptyEl = document.getElementById('canvas-empty');
    callbacks = pointerCallbacks;

    canvasEl.hidden = false;
    const rect = stageEl.getBoundingClientRect();
    const w = Math.max(100, Math.round(rect.width));
    const h = Math.max(100, Math.round(rect.height));

    fabricCanvas = new fabric.Canvas(canvasEl, {
      width: w,
      height: h,
      selection: false,
      preserveObjectStacking: true,
      renderOnAddRemove: false,
      enableRetinaScaling: true,
    });

    attachCanvasOverlays();
    viewport.setStageSize(w, h);

    resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cw = Math.max(100, Math.round(entry.contentRect.width));
        const ch = Math.max(100, Math.round(entry.contentRect.height));
        if (fabricCanvas) {
          fabricCanvas.setDimensions({ width: cw, height: ch });
        }
        viewport.setStageSize(cw, ch);
      }
    });
    resizeObserver.observe(stageEl);

    viewport.subscribe(() => {
      if (!fabricCanvas) return;
      fabricCanvas.setViewportTransform(viewport.toFabricTransform());
      fabricCanvas.requestRenderAll();
    });

    documentStore.subscribe(
      (s) => `${s.revision}:${s.activeLayerId}:${s.selectedLayerIds.join(',')}`,
      () => syncDocumentToFabric()
    );

    appStore.subscribe(
      (s) => s.theme,
      () => {
        if (fabricCanvas) fabricCanvas.requestRenderAll();
      }
    );

    appStore.subscribe(
      (s) => s.activeToolId,
      () => {
        if (fabricCanvas) fabricCanvas.requestRenderAll();
      }
    );

    bindStageInteractions();
    syncDocumentToFabric();
  },

  /**
   * Temporarily override a layer's rendered transform during interactive dragging.
   * @param {string} layerId
   * @param {import('../types.js').LayerTransform} transform
   */
  setLayerPreviewTransform(layerId, transform) {
    const entry = layerObjects.get(layerId);
    const layer = doc.getLayer(layerId);
    if (!entry || !layer || !fabricCanvas) return;
    applyLayerProps(entry.obj, layer, transform);
    fabricCanvas.requestRenderAll();
  },

  /**
   * Restore a layer's rendered transform from the document state.
   * @param {string} layerId
   */
  clearLayerPreview(layerId) {
    const entry = layerObjects.get(layerId);
    const layer = doc.getLayer(layerId);
    if (!entry || !layer || !fabricCanvas) return;
    applyLayerProps(entry.obj, layer);
    fabricCanvas.requestRenderAll();
  },

  /**
   * Return axis-aligned bounding box of a layer in document coordinates.
   * @param {string} layerId
   * @returns {{x: number, y: number, w: number, h: number}|null}
   */
  getLayerBounds(layerId) {
    const entry = layerObjects.get(layerId);
    const layer = doc.getLayer(layerId);
    if (!layer) return null;
    if (entry && entry.obj) {
      const rect = entry.obj.getBoundingRect(true, true);
      return { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
    }
    const asset = assets.get(layer.assetId);
    if (!asset) return null;
    return {
      x: layer.transform.x,
      y: layer.transform.y,
      w: asset.width * Math.abs(layer.transform.scaleX),
      h: asset.height * Math.abs(layer.transform.scaleY),
    };
  },

  /**
   * Hit-test visible layers top-to-bottom at a document coordinate.
   * @param {number} docX
   * @param {number} docY
   * @param {{ignoreLocked?: boolean}} [opts]
   * @returns {import('../types.js').Layer|null}
   */
  hitTestLayer(docX, docY, opts = {}) {
    const layers = documentStore.getState().layers;
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i];
      if (!layer.visible) continue;
      if (opts.ignoreLocked && layer.locked) continue;
      const bounds = this.getLayerBounds(layer.id);
      if (!bounds) continue;
      if (
        docX >= bounds.x &&
        docX <= bounds.x + bounds.w &&
        docY >= bounds.y &&
        docY <= bounds.y + bounds.h
      ) {
        return layer;
      }
    }
    return null;
  },

  /**
   * Set the cursor over the canvas stage.
   * @param {string} cursor
   */
  setCursor(cursor) {
    if (stageEl) stageEl.style.cursor = cursor;
    if (fabricCanvas) {
      fabricCanvas.defaultCursor = cursor;
      if (fabricCanvas.upperCanvasEl) {
        fabricCanvas.upperCanvasEl.style.cursor = cursor;
      }
    }
  },

  requestRender() {
    if (fabricCanvas) fabricCanvas.requestRenderAll();
  },
};

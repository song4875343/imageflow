// @ts-check

import { assets } from '../core/assets.js';
import { doc, documentStore } from '../core/document.js';
import { composeImageWithMask } from '../core/raster.js';
import { appStore } from '../state/store.js';
import { drawToolOverlays, initToolOverlay } from './overlays/brushCursor.js';
import { drawLayerOutlines } from './overlays/layerOutline.js';
import { drawSelectionAnts, initSelectionAnts } from './overlays/selectionAnts.js';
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

/** @type {Map<string, {obj: any, renderKey: string}>} */
const layerObjects = new Map();

/** @type {Map<string, HTMLCanvasElement>} */
const previewCanvases = new Map();

/** @type {CanvasPattern|null} */
let checkerPattern = null;

/** Coalesce multiple render requests per animation frame (M5.3). */
let renderQueued = false;

/**
 * @typedef RendererPointerCallbacks
 * @property {(e: import('../types.js').ToolPointerEvent) => void} onPointerDown
 * @property {(e: import('../types.js').ToolPointerEvent) => void} onPointerMove
 * @property {(e: import('../types.js').ToolPointerEvent) => void} onPointerUp
 * @property {(e: import('../types.js').ToolPointerEvent) => void} [onDoubleClick]
 */

/** @type {RendererPointerCallbacks|null} */
let callbacks = null;

/** @type {{active: boolean, lastX: number, lastY: number}} */
const middlePan = { active: false, lastX: 0, lastY: 0 };

/**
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
 * @param {any} obj
 * @param {import('../types.js').Layer} layer
 * @param {import('../types.js').LayerTransform} [transformOverride]
 * @param {boolean} [isLivePreview]
 */
function applyLayerProps(obj, layer, transformOverride, isLivePreview = false) {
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
    objectCaching: !isLivePreview,
  });
  obj.setCoords();
}

/**
 * @param {import('../types.js').Layer} layer
 * @returns {any|null}
 */
function createFabricObjectForLayer(layer) {
  const preview = previewCanvases.get(layer.id);
  /** @type {HTMLImageElement|HTMLCanvasElement|null} */
  let element = preview || null;

  if (!element) {
    if (!layer.assetId) return null;
    const asset = assets.get(layer.assetId);
    if (!asset) return null;
    const maskAsset = layer.maskAssetId ? assets.get(layer.maskAssetId) : null;
    element = maskAsset
      ? composeImageWithMask(asset.image, maskAsset.image)
      : asset.image;
  }

  const isLivePreview = Boolean(preview);
  const imgObj = new fabric.Image(element, {
    left: layer.transform.x,
    top: layer.transform.y,
    originX: 'left',
    originY: 'top',
    selectable: false,
    evented: false,
    hasControls: false,
    hasBorders: false,
    objectCaching: !isLivePreview,
  });
  applyLayerProps(imgObj, layer, undefined, isLivePreview);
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
    previewCanvases.clear();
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
      previewCanvases.delete(id);
    }
  }

  /** @type {any[]} */
  const orderedObjects = [];
  for (const layer of state.layers) {
    const hasPreview = previewCanvases.has(layer.id);
    const renderKey = hasPreview
      ? `preview:${layer.id}`
      : `${layer.assetId || ''}:${layer.maskAssetId || ''}`;
    let entry = layerObjects.get(layer.id);
    if (!entry || entry.renderKey !== renderKey) {
      if (entry) fabricCanvas.remove(entry.obj);
      const obj = createFabricObjectForLayer(layer);
      if (obj) {
        entry = { obj, renderKey };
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

function attachCanvasOverlays() {
  if (!fabricCanvas) return;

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

    this.cancelRequestedRender();
    this.calcViewportBoundaries();
    this.clearContext(ctx);
    fabric.util.setImageSmoothing(ctx, this.imageSmoothingEnabled);

    ctx.fillStyle = getCanvasBgColor();
    ctx.fillRect(0, 0, this.width, this.height);

    const vpt = this.viewportTransform || [1, 0, 0, 1, 0, 0];
    const zoom = vpt[0] || 1;

    ctx.save();
    ctx.transform(vpt[0], vpt[1], vpt[2], vpt[3], vpt[4], vpt[5]);

    // Artboard shadow + checkerboard backing (same transform as layer objects)
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = 14 / Math.max(0.1, zoom);
    ctx.shadowOffsetY = 2 / Math.max(0.1, zoom);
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

    // Render layer objects inside the exact same viewportTransform
    this._renderObjects(ctx, objects);

    // Render artboard border + overlays in document space
    const invZoom = 1 / Math.max(0.05, zoom);
    ctx.strokeStyle = 'rgba(128, 128, 128, 0.45)';
    ctx.lineWidth = invZoom;
    ctx.strokeRect(0, 0, state.width, state.height);

    // 1. Selected layer 20px non-transparent contours (hidden during drawing/transform tools)
    drawLayerOutlines(ctx, zoom);

    // 2. Global selection marching ants
    drawSelectionAnts(ctx, zoom);

    // 3. Active tool interactive overlays (marquee, lasso, transform handles, brush cursor)
    drawToolOverlays(ctx, zoom);

    ctx.restore();
  };
}

/**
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

  stageEl.addEventListener('contextmenu', (ev) => {
    if (doc.hasDocument()) ev.preventDefault();
  });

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
    if (ev.button === 0 || ev.button === 2) {
      if (ev.button === 0) stageEl?.setPointerCapture(ev.pointerId);
      callbacks?.onPointerDown(toToolPointerEvent(ev));
    }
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

  stageEl.addEventListener('dblclick', (ev) => {
    if (!doc.hasDocument()) return;
    callbacks?.onDoubleClick?.(toToolPointerEvent(ev));
  });
}

export const renderer = {
  /**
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
    initSelectionAnts(() => this.requestRender());
    initToolOverlay(() => this.requestRender());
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
      (s) => `${s.theme}:${s.activeToolId}:${s.showLayerOutline}`,
      () => {
        if (fabricCanvas) fabricCanvas.requestRenderAll();
      }
    );

    bindStageInteractions();
    syncDocumentToFabric();
  },

  /**
   * Temporarily override a layer's rendered transform during interactive dragging/transform.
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
   * Temporarily override a layer's rendered opacity during slider dragging.
   * @param {string} layerId
   * @param {number} opacity
   */
  setLayerPreviewOpacity(layerId, opacity) {
    const entry = layerObjects.get(layerId);
    if (!entry || !fabricCanvas) return;
    entry.obj.set({ opacity: Math.max(0, Math.min(1, opacity)) });
    fabricCanvas.requestRenderAll();
  },

  /**
   * Temporarily bind a live offscreen canvas to a layer for smooth 60fps brush/mask painting.
   * @param {string} layerId
   * @param {HTMLCanvasElement|null} previewCanvas
   */
  setLayerPreviewCanvas(layerId, previewCanvas) {
    if (previewCanvas) {
      previewCanvases.set(layerId, previewCanvas);
    } else {
      previewCanvases.delete(layerId);
    }
    syncDocumentToFabric();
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

  /** @param {string} cursor */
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
    if (!fabricCanvas || renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      fabricCanvas?.renderAll();
    });
  },

  renderNow() {
    renderQueued = false;
    if (fabricCanvas) fabricCanvas.renderAll();
  },
};

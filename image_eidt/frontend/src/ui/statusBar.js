// @ts-check

import { appStore } from '../state/store.js';
import { getToolMeta } from './shortcuts.js';

export function initStatusBar() {
  const hintEl = document.getElementById('status-hint');
  const zoomEl = document.getElementById('status-zoom');
  const sizeEl = document.getElementById('status-size');
  const jobEl = document.getElementById('status-job');

  /** @param {string} toolId */
  const renderHint = (toolId) => {
    if (!hintEl) return;
    const meta = getToolMeta(toolId);
    hintEl.textContent = meta ? meta.hint : '';
  };

  /** @param {number} zoom */
  const renderZoom = (zoom) => {
    if (zoomEl) zoomEl.textContent = `${Math.round(zoom * 100)}%`;
  };

  /** @param {{width: number, height: number}|null} size */
  const renderSize = (size) => {
    if (!sizeEl) return;
    sizeEl.textContent = size ? `${size.width} × ${size.height}` : '—';
  };

  /** @param {string} status */
  const renderJob = (status) => {
    if (jobEl) jobEl.textContent = status;
  };

  const state = appStore.getState();
  renderHint(state.activeToolId);
  renderZoom(state.zoom);
  renderSize(state.canvasSize);
  renderJob(state.jobStatus);

  appStore.subscribe((s) => s.activeToolId, renderHint);
  appStore.subscribe((s) => s.zoom, renderZoom);
  appStore.subscribe((s) => s.canvasSize, renderSize);
  appStore.subscribe((s) => s.jobStatus, renderJob);
}

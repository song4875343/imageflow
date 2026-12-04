// @ts-check

import { appStore } from '../state/store.js';

export function initStatusBar() {
  const hintEl = document.getElementById('status-hint');
  const zoomEl = document.getElementById('status-zoom');
  const sizeEl = document.getElementById('status-size');
  const jobEl = document.getElementById('status-job');

  /** @param {string} hint */
  const renderHint = (hint) => {
    if (hintEl) hintEl.textContent = hint;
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
    if (!jobEl) return;
    const isBusy = Boolean(status && status !== '就绪');
    jobEl.classList.toggle('busy', isBusy);
    jobEl.textContent = status;
  };

  const state = appStore.getState();
  renderHint(state.toolHint);
  renderZoom(state.zoom);
  renderSize(state.canvasSize);
  renderJob(state.jobStatus);

  appStore.subscribe((s) => s.toolHint, renderHint);
  appStore.subscribe((s) => s.zoom, renderZoom);
  appStore.subscribe((s) => s.canvasSize, renderSize);
  appStore.subscribe((s) => s.jobStatus, renderJob);
}

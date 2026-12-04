// @ts-check

import { busy, busyStore } from '../state/busy.js';

/**
 * Mount the non-blocking top-center frosted-glass busy pill and top-edge shimmer progress bar
 * inside `#canvas-stage`. Keeps the canvas center unobstructed while making every long task clear.
 */
export function initBusyIndicator() {
  const stage = document.getElementById('canvas-stage');
  if (!stage) return;

  const wrap = document.createElement('div');
  wrap.id = 'stage-busy-wrap';
  wrap.innerHTML = `
    <div id="stage-busy-pill" role="status" aria-live="polite">
      <span class="busy-spinner" aria-hidden="true"></span>
      <span class="busy-label" id="stage-busy-label"></span>
      <span class="busy-timer" id="stage-busy-timer" hidden></span>
      <button type="button" class="btn btn-sm busy-cancel-btn" id="stage-busy-cancel" hidden>取消</button>
    </div>
  `;

  stage.append(wrap);

  const pill = /** @type {HTMLElement} */ (wrap.querySelector('#stage-busy-pill'));
  const labelEl = /** @type {HTMLElement} */ (wrap.querySelector('#stage-busy-label'));
  const timerEl = /** @type {HTMLElement} */ (wrap.querySelector('#stage-busy-timer'));
  const cancelBtn = /** @type {HTMLButtonElement} */ (wrap.querySelector('#stage-busy-cancel'));

  pill.addEventListener('pointerdown', (e) => e.stopPropagation());
  pill.addEventListener('pointermove', (e) => e.stopPropagation());

  cancelBtn.addEventListener('click', () => {
    const task = busy.getPrimaryVisible();
    if (task?.cancellable && task.onCancel) {
      task.onCancel();
    }
  });

  const render = () => {
    const task = busy.getPrimaryVisible();
    const active = Boolean(task);
    wrap.classList.toggle('visible', active);
    if (!task) return;

    labelEl.textContent = task.label;
    const sec = Math.max(0, Math.floor((Date.now() - task.startedAt) / 1000));
    const showTimer = sec >= 1 && (task.kind === 'ai' || sec >= 2);
    timerEl.hidden = !showTimer;
    if (showTimer) timerEl.textContent = `${sec}s`;

    cancelBtn.hidden = !task.cancellable;
  };

  render();
  busyStore.subscribe(
    (s) =>
      `${s.elapsedSec}:${s.tasks.map((t) => `${t.id}:${t.visible}:${t.label}:${t.cancellable}`).join('|')}`,
    render
  );
}

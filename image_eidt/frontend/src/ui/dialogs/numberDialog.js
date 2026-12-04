// @ts-check

/** @type {HTMLDivElement|null} */
let backdropEl = null;

/**
 * Modal number input. Resolves with the entered value, or null when cancelled.
 * @param {{title: string, label: string, value: number, min: number, max: number, unit?: string}} opts
 * @returns {Promise<number|null>}
 */
export function requestNumber({ title, label, value, min, max, unit = 'px' }) {
  closeNumberDialog();
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'dialog-backdrop';
    backdrop.innerHTML = `
      <div class="dialog-card" role="dialog" aria-modal="true" style="width: 300px">
        <div class="dialog-header">
          <span>${title}</span>
          <button type="button" class="icon-btn" data-cancel aria-label="关闭">✕</button>
        </div>
        <div class="dialog-body">
          <label class="form-row">
            <span>${label}</span>
            <span class="opt-field"><input type="number" min="${min}" max="${max}" step="1" value="${value}" /> ${unit}</span>
          </label>
        </div>
        <div class="dialog-footer">
          <button type="button" class="btn" data-cancel>取消</button>
          <button type="button" class="btn btn-primary" data-ok>确定</button>
        </div>
      </div>
    `;
    const input = /** @type {HTMLInputElement} */ (backdrop.querySelector('input'));

    /** @param {number|null} result */
    const finish = (result) => {
      closeNumberDialog();
      resolve(result);
    };
    const submit = () => {
      const v = Number(input.value);
      if (!Number.isFinite(v)) return;
      finish(Math.max(min, Math.min(max, Math.round(v))));
    };

    backdrop.addEventListener('click', (e) => {
      const target = /** @type {HTMLElement|null} */ (e.target);
      if (target === backdrop || target?.closest('[data-cancel]')) finish(null);
      else if (target?.closest('[data-ok]')) submit();
    });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(null);
      }
    });

    document.body.appendChild(backdrop);
    backdropEl = backdrop;
    input.focus();
    input.select();
  });
}

export function closeNumberDialog() {
  if (backdropEl) {
    backdropEl.remove();
    backdropEl = null;
  }
}

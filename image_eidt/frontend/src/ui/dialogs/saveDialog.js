// @ts-check

/** @type {HTMLDivElement|null} */
let backdropEl = null;

/**
 * Show a modal save choice dialog ("保存选中图层" vs "保存可见融合图").
 * @param {{onSaveSelected: () => void, onSaveComposite: () => void}} handlers
 */
export function openSaveDialog({ onSaveSelected, onSaveComposite }) {
  closeSaveDialog();

  const backdrop = document.createElement('div');
  backdrop.className = 'dialog-backdrop';
  backdrop.innerHTML = `
    <div class="dialog-card" role="dialog" aria-modal="true" aria-labelledby="save-dialog-title">
      <div class="dialog-header">
        <span id="save-dialog-title">保存图片</span>
        <button type="button" class="icon-btn" data-close aria-label="关闭">✕</button>
      </div>
      <div class="dialog-body">
        <button type="button" class="dialog-choice" data-mode="selected">
          <strong>保存选中图层</strong>
          <span>仅导出当前选中的单个图层（保留透明通道） · Ctrl+S</span>
        </button>
        <button type="button" class="dialog-choice" data-mode="composite">
          <strong>保存可见融合图</strong>
          <span>将所有可见图层按画布尺寸合成为一张完整图片 · Ctrl+Shift+S</span>
        </button>
      </div>
      <div class="dialog-footer">
        <button type="button" class="btn" data-close>取消</button>
      </div>
    </div>
  `;

  backdrop.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement|null} */ (e.target);
    if (target === backdrop || target?.closest('[data-close]')) {
      closeSaveDialog();
      return;
    }
    const choice = target?.closest('[data-mode]');
    if (choice) {
      const mode = choice.getAttribute('data-mode');
      closeSaveDialog();
      if (mode === 'selected') onSaveSelected();
      else if (mode === 'composite') onSaveComposite();
    }
  });

  document.body.appendChild(backdrop);
  backdropEl = backdrop;
}

export function closeSaveDialog() {
  if (backdropEl) {
    backdropEl.remove();
    backdropEl = null;
  }
}

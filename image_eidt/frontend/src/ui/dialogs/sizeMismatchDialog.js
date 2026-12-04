// @ts-check

/** @type {HTMLDivElement|null} */
let backdropEl = null;

/**
 * Show the 3-way size mismatch resolution dialog (§7.2).
 * @param {{requested: {width: number, height: number}, actual: {width: number, height: number}, hasSelectionMask?: boolean}} info
 * @returns {Promise<'actual'|'resize'|'abandon'>}
 */
export function requestSizeMismatchChoice(info) {
  closeSizeMismatchDialog();

  const reqW = Math.max(1, Number(info.requested?.width) || 1);
  const reqH = Math.max(1, Number(info.requested?.height) || 1);
  const actW = Math.max(1, Number(info.actual?.width) || 1);
  const actH = Math.max(1, Number(info.actual?.height) || 1);
  const reqRatio = reqW / reqH;
  const actRatio = actW / actH;
  const ratioError = Math.abs(actRatio / Math.max(0.0001, reqRatio) - 1);
  const recommended = ratioError <= 0.01 ? 'resize' : 'abandon';

  return new Promise((resolve) => {
    const finish = (/** @type {'actual'|'resize'|'abandon'} */ choice) => {
      closeSizeMismatchDialog();
      resolve(choice);
    };

    const backdrop = document.createElement('div');
    backdrop.className = 'dialog-backdrop';
    backdrop.innerHTML = `
      <div class="dialog-card" role="dialog" aria-modal="true">
        <div class="dialog-header">
          <span>返回尺寸不一致</span>
          <button type="button" class="icon-btn" data-choice="abandon" aria-label="关闭">✕</button>
        </div>
        <div class="dialog-body">
          <div class="panel-placeholder">
            要求尺寸：<strong>${reqW} × ${reqH}</strong><br/>
            返回尺寸：<strong>${actW} × ${actH}</strong><br/>
            宽高比差异：<strong>${(ratioError * 100).toFixed(2)}%</strong>
          </div>
          <div class="panel-placeholder">
            ${
              recommended === 'resize'
                ? `${info.hasSelectionMask ? '已检测到选区，' : ''}宽高比差异不超过 1%，建议强制缩放至目标尺寸。`
                : `${info.hasSelectionMask ? '已检测到选区，' : ''}宽高比差异超过 1%，强制缩放可能拉伸变形，建议放弃重绘。`
            }
          </div>
          <button type="button" class="dialog-choice" data-choice="resize">
            <strong>强制缩放一致${recommended === 'resize' ? '（推荐）' : ''}</strong>
            <span>将候选结果缩放到请求尺寸后继续融回</span>
          </button>
          <button type="button" class="dialog-choice" data-choice="actual">
            <strong>使用返回尺寸</strong>
            <span>保留模型实际返回的像素尺寸作为候选</span>
          </button>
          <button type="button" class="dialog-choice" data-choice="abandon">
            <strong>放弃${recommended === 'abandon' ? '（推荐）' : ''}</strong>
            <span>丢弃本次尺寸不一致的结果</span>
          </button>
        </div>
      </div>
    `;

    backdrop.addEventListener('click', (e) => {
      const target = /** @type {HTMLElement|null} */ (e.target);
      const btn = target?.closest('[data-choice]');
      if (btn) {
        const c = btn.getAttribute('data-choice');
        if (c === 'actual' || c === 'resize' || c === 'abandon') {
          finish(c);
        }
      }
    });

    document.body.appendChild(backdrop);
    backdropEl = backdrop;
  });
}

export function closeSizeMismatchDialog() {
  if (backdropEl) {
    backdropEl.remove();
    backdropEl = null;
  }
}

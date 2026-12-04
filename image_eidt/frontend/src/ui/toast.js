// @ts-check

/**
 * Show a temporary toast notification above the canvas.
 * @param {string} message
 * @param {'info'|'success'|'error'} [level]
 */
export function showToast(message, level = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const el = document.createElement('div');
  el.className = `toast ${level}`;
  el.textContent = message;
  container.appendChild(el);

  const dismiss = () => el.remove();
  if (level === 'error') {
    el.style.cursor = 'pointer';
    el.title = '点击关闭';
    el.addEventListener('click', dismiss, { once: true });
  } else {
    setTimeout(dismiss, 3000);
  }
}

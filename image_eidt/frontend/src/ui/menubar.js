// @ts-check

import { showToast } from './toast.js';

const MENUS = ['文件', '编辑', '图像', '图层', '选择', 'AI', '视图', '帮助'];

export function initMenubar() {
  const container = document.getElementById('menubar-menus');
  if (!container) return;
  container.innerHTML = '';

  for (const label of MENUS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'menu-trigger';
    btn.textContent = label;
    btn.addEventListener('click', () => {
      showToast(`「${label}」菜单将在后续里程碑中接入`, 'info');
    });
    container.appendChild(btn);
  }
}

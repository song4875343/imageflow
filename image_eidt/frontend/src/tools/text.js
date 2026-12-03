// @ts-check

import { doc } from '../core/document.js';
import { viewport } from '../render/viewport.js';
import { appStore } from '../state/store.js';
import { BaseTool } from './Tool.js';
import {
  appendAnnotationItem,
  findTargetAnnotationLayer,
  updateAnnotationTextItem,
} from './annotateBrush.js';

export class TextTool extends BaseTool {
  constructor() {
    super({
      id: 'text',
      label: '文字',
      key: 'T',
      icon: 'text',
      cursor: 'text',
      hintText: '点击画布输入文字 · Enter 确认 · Esc 取消 · 双击已有文字可修改',
    });
    /** @type {HTMLInputElement|null} */
    this._editorEl = null;
  }

  isBusy() {
    return Boolean(this._editorEl);
  }

  deactivate() {
    this.cancel();
  }

  /**
   * Open an inline text editor anchored at a document coordinate.
   * @param {number} docX
   * @param {number} docY
   * @param {{initialText?: string, editLayerId?: string, editItemId?: string}} [opts]
   */
  _openInlineInput(docX, docY, opts = {}) {
    this.cancel();
    const stage = document.getElementById('canvas-stage');
    if (!stage) return;

    const screen = viewport.docToScreen(docX, docY);
    const { annotateColor, textFontSize } = appStore.getState();

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'canvas-inline-text';
    input.value = opts.initialText ?? '';
    input.placeholder = '输入文字后按 Enter';
    input.style.left = `${Math.round(screen.x)}px`;
    input.style.top = `${Math.round(screen.y)}px`;
    input.style.color = annotateColor;
    input.style.fontSize = `${Math.max(12, Math.round(textFontSize * viewport.getState().zoom))}px`;

    input.addEventListener('pointerdown', (ev) => ev.stopPropagation());

    const commitText = () => {
      const val = input.value.trim();
      this.cancel();
      if (!val) return;
      if (opts.editLayerId && opts.editItemId) {
        void updateAnnotationTextItem(opts.editLayerId, opts.editItemId, val);
      } else {
        void appendAnnotationItem(
          {
            id: `txt-${Date.now()}`,
            type: 'text',
            color: annotateColor,
            lineWidth: 1,
            x: Math.round(docX),
            y: Math.round(docY),
            text: val,
            fontSize: textFontSize,
          },
          `添加文字「${val.slice(0, 12)}」`
        );
      }
    };

    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        commitText();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        this.cancel();
      }
    });
    input.addEventListener('blur', () => {
      if (this._editorEl === input) commitText();
    });

    stage.appendChild(input);
    this._editorEl = input;
    input.focus();
    input.select();
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerDown(e) {
    if (e.button !== 0 || !doc.hasDocument()) return;
    if (this._editorEl) {
      this._editorEl.blur();
      return;
    }
    this._openInlineInput(e.x, e.y);
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  doubleClick(e) {
    const layer = findTargetAnnotationLayer();
    if (!layer) return;
    const items = /** @type {import('./annotateBrush.js').AnnotationItem[]} */ (
      /** @type {any} */ (layer.vector)?.items || []
    );
    const hit = items.find((it) => {
      if (it.type !== 'text') return false;
      const fs = it.fontSize || 28;
      const w = Math.max(40, String(it.text || '').length * fs * 0.7);
      const h = fs * 1.4;
      const x = it.x || 0;
      const y = it.y || 0;
      return e.x >= x - 8 && e.x <= x + w + 8 && e.y >= y - 8 && e.y <= y + h + 8;
    });
    if (hit) {
      this._openInlineInput(hit.x || e.x, hit.y || e.y, {
        initialText: hit.text || '',
        editLayerId: layer.id,
        editItemId: hit.id,
      });
    }
  }

  cancel() {
    if (this._editorEl) {
      const el = this._editorEl;
      this._editorEl = null;
      el.remove();
    }
  }
}

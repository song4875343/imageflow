// @ts-check

import { executeSelectionMutation } from '../commands/selectionCommands.js';
import { doc } from '../core/document.js';
import { selection } from '../core/selection.js';
import {
  setBrushCursor,
  setStrokeTintOverlay,
} from '../render/overlays/brushCursor.js';
import { appStore } from '../state/store.js';
import { BaseTool } from './Tool.js';

export class SelectBrushTool extends BaseTool {
  constructor() {
    super({
      id: 'selectBrush',
      label: '选区画笔',
      key: 'Shift+M',
      icon: 'selectBrush',
      cursor: 'none',
      hintText: '涂抹加入选区 · Alt 临时擦除 · [ / ] 调笔宽',
    });
    this._painting = false;
    /** @type {'add'|'subtract'} */
    this._mode = 'add';
    this._lastX = 0;
    this._lastY = 0;
    /** @type {HTMLCanvasElement|null} */
    this._strokeCanvas = null;
    /** @type {CanvasRenderingContext2D|null} */
    this._strokeCtx = null;
  }

  isBusy() {
    return this._painting;
  }

  deactivate() {
    this.cancel();
    setBrushCursor(null);
  }

  /**
   * @param {number} x0
   * @param {number} y0
   * @param {number} x1
   * @param {number} y1
   */
  _drawSegment(x0, y0, x1, y1) {
    if (!this._strokeCtx) return;
    const size = appStore.getState().selectBrushSize;
    this._strokeCtx.save();
    this._strokeCtx.strokeStyle = this._mode === 'add' ? '#3b82f6' : '#ef4444';
    this._strokeCtx.fillStyle = this._mode === 'add' ? '#3b82f6' : '#ef4444';
    this._strokeCtx.lineWidth = size;
    this._strokeCtx.lineCap = 'round';
    this._strokeCtx.lineJoin = 'round';
    this._strokeCtx.beginPath();
    this._strokeCtx.moveTo(x0, y0);
    this._strokeCtx.lineTo(x1, y1);
    this._strokeCtx.stroke();
    this._strokeCtx.beginPath();
    this._strokeCtx.arc(x1, y1, size / 2, 0, Math.PI * 2);
    this._strokeCtx.fill();
    this._strokeCtx.restore();
    if (this._strokeCanvas) {
      setStrokeTintOverlay({
        canvas: this._strokeCanvas,
        color: this._mode === 'add' ? '#3b82f6' : '#ef4444',
      });
    }
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerDown(e) {
    if (e.button !== 0 || !doc.hasDocument()) return;
    const state = doc.getState();
    const baseMode = appStore.getState().selectBrushMode;
    this._mode = e.altKey ? (baseMode === 'add' ? 'subtract' : 'add') : baseMode;

    const canvas = document.createElement('canvas');
    canvas.width = state.width;
    canvas.height = state.height;
    this._strokeCanvas = canvas;
    this._strokeCtx = canvas.getContext('2d');
    this._painting = true;
    this._lastX = e.x;
    this._lastY = e.y;
    this._drawSegment(e.x, e.y, e.x, e.y);
  }

  /** @param {import('../types.js').ToolPointerEvent} e */
  pointerMove(e) {
    const size = appStore.getState().selectBrushSize;
    setBrushCursor({ x: e.x, y: e.y, radius: size / 2 });
    if (!this._painting) return;
    this._drawSegment(this._lastX, this._lastY, e.x, e.y);
    this._lastX = e.x;
    this._lastY = e.y;
  }

  pointerUp() {
    if (!this._painting || !this._strokeCanvas) return;
    const canvas = this._strokeCanvas;
    const op = this._mode;
    const feather = appStore.getState().selectionFeather;
    this._painting = false;
    this._strokeCanvas = null;
    this._strokeCtx = null;
    setStrokeTintOverlay(null);

    // Convert tinted stroke alpha to white mask
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'source-over';
    }

    void executeSelectionMutation(op === 'add' ? '选区画笔（加选）' : '选区画笔（擦除）', () => {
      selection.applyMaskCanvas(canvas, op, feather);
    });
  }

  cancel() {
    this._painting = false;
    this._strokeCanvas = null;
    this._strokeCtx = null;
    setStrokeTintOverlay(null);
  }
}

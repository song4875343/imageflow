// @ts-check

import { doc } from '../core/document.js';
import { createStore } from '../state/store.js';

/**
 * @typedef GenerationOptionsState
 * @property {'source'|'preset'|'custom'} sizeMode
 * @property {'1K'|'2K'|'4K'} preset
 * @property {string} aspectRatio
 * @property {number} customWidth
 * @property {number} customHeight
 * @property {boolean} fuseSelectionOnly
 */

/** @type {GenerationOptionsState} */
const initialGenOptions = {
  sizeMode: 'source',
  preset: '1K',
  aspectRatio: '原图',
  customWidth: 1024,
  customHeight: 1024,
  fuseSelectionOnly: true,
};

export const generationOptionsStore = createStore(initialGenOptions);

export const ASPECT_RATIOS = ['原图', '1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '21:9'];

/**
 * Resolve nearest standard ratio string from document width/height when '原图' is chosen.
 * @param {number} w
 * @param {number} h
 * @returns {string}
 */
function nearestRatio(w, h) {
  const target = w / Math.max(1, h);
  const candidates = [
    ['1:1', 1],
    ['4:3', 4 / 3],
    ['3:4', 3 / 4],
    ['16:9', 16 / 9],
    ['9:16', 9 / 16],
    ['3:2', 3 / 2],
    ['2:3', 2 / 3],
    ['21:9', 21 / 9],
  ];
  let best = '1:1';
  let bestErr = Infinity;
  for (const [label, r] of candidates) {
    const err = Math.abs(Math.log(target / Number(r)));
    if (err < bestErr) {
      bestErr = err;
      best = String(label);
    }
  }
  return best;
}

/**
 * Build the `output` payload object for `ai_generate` in full-image mode.
 * @returns {{width?: number, height?: number, preset?: string, aspectRatio?: string}}
 */
export function buildFullOutputPayload() {
  const opt = generationOptionsStore.getState();
  const state = doc.getState();
  if (opt.sizeMode === 'custom') {
    return {
      width: Math.max(64, Math.round(opt.customWidth)),
      height: Math.max(64, Math.round(opt.customHeight)),
    };
  }
  if (opt.sizeMode === 'preset') {
    const ratio =
      opt.aspectRatio === '原图'
        ? nearestRatio(state.width || 1024, state.height || 1024)
        : opt.aspectRatio;
    return {
      preset: opt.preset,
      aspectRatio: ratio,
    };
  }
  return {};
}

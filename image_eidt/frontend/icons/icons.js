// @ts-check

/**
 * Lucide-style SVG icons (24x24 viewBox, 1.75 stroke-width, round caps/joins).
 * @param {string} body
 * @returns {string}
 */
function svg(body) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/** @type {Record<string, string>} */
export const ICONS = {
  move: svg('<path d="M5 3l14 9-6.5 1.5L9 20z"/>'),
  transform: svg('<rect x="5" y="5" width="14" height="14" rx="1"/><path d="M3 3h4v4H3zM17 3h4v4h-4zM3 17h4v4H3zM17 17h4v4h-4z"/>'),
  marquee: svg('<rect x="4" y="4" width="16" height="16" rx="1" stroke-dasharray="3 3"/>'),
  lasso: svg('<path d="M7 18c-3-2-4-6-2-9 2.5-4 9.5-5 13-2 2.5 2 2 6-1 8-2.5 1.5-6 1.5-8 0"/><circle cx="7" cy="18" r="2"/>'),
  selectBrush: svg('<path d="M18 3l3 3-9.5 9.5a4 4 0 0 1-2 1.1L6 17.5l.9-3.5a4 4 0 0 1 1.1-2L18 3z"/><path d="M4 20h6"/>'),
  colorSelect: svg('<path d="M15 4l5 5-9.5 9.5H5.5v-5L15 4z"/><path d="M13 6l5 5"/>'),
  eraser: svg('<path d="M7 21h13"/><path d="M5.5 13.5l7-7a2.1 2.1 0 0 1 3 0l3 3a2.1 2.1 0 0 1 0 3l-6 6H7.5l-2-2a2.1 2.1 0 0 1 0-3z"/>'),
  layerMaskBrush: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="12" cy="12" r="4"/>'),
  perspectiveCrop: svg('<path d="M6 4l12 3-2 13-12-3z"/><path d="M10 5l-1.5 13M14 6l-1.5 13"/>'),
  annotateBrush: svg('<path d="M17 3a2.8 2.8 0 0 1 4 4L8 20l-5 1 1-5L17 3z"/>'),
  text: svg('<path d="M4 7V4h16v3"/><path d="M12 4v16"/><path d="M9 20h6"/>'),
  marker: svg('<path d="M12 21s-6-5.7-6-10a6 6 0 1 1 12 0c0 4.3-6 10-6 10z"/><circle cx="12" cy="11" r="2"/>'),
  hand: svg('<path d="M18 11V6a2 2 0 0 0-4 0v4"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/><path d="M10 10V5a2 2 0 0 0-4 0v9"/><path d="M6 14a6 6 0 0 0 12 0v-3a2 2 0 0 0-4 0"/>'),
  zoom: svg('<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/><path d="M11 8v6M8 11h6"/>'),
  sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  moon: svg('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
  chevronDown: svg('<path d="M6 9l6 6 6-6"/>'),
  eye: svg('<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.5"/>'),
  eyeOff: svg('<path d="M3 3l18 18"/><path d="M10.6 10.6a2.5 2.5 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a18.5 18.5 0 0 1-3.2 4.1"/><path d="M6.6 6.6C4 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 4.3-1"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  unlock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/>'),
  star: svg('<path d="M12 3l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.8 6.2 20.9l1.1-6.5L2.6 9.8l6.5-.9L12 3z"/>'),
  trash: svg('<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  alignLeft: svg('<path d="M4 4v16"/><rect x="8" y="6" width="10" height="4" rx="1"/><rect x="8" y="14" width="6" height="4" rx="1"/>'),
  alignCenterH: svg('<path d="M12 3v18"/><rect x="6" y="6" width="12" height="4" rx="1"/><rect x="8" y="14" width="8" height="4" rx="1"/>'),
  alignRight: svg('<path d="M20 4v16"/><rect x="6" y="6" width="10" height="4" rx="1"/><rect x="10" y="14" width="6" height="4" rx="1"/>'),
  alignTop: svg('<path d="M4 4h16"/><rect x="6" y="8" width="4" height="10" rx="1"/><rect x="14" y="8" width="4" height="6" rx="1"/>'),
  alignCenterV: svg('<path d="M3 12h18"/><rect x="6" y="6" width="4" height="12" rx="1"/><rect x="14" y="8" width="4" height="8" rx="1"/>'),
  alignBottom: svg('<path d="M4 20h16"/><rect x="6" y="6" width="4" height="10" rx="1"/><rect x="14" y="10" width="4" height="6" rx="1"/>'),
};

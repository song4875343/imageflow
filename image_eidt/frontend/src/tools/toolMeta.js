// @ts-check

/**
 * Single source of truth for tool names, shortcut keys and icons (§6.2).
 * Status-bar hints live on each tool's `hint()`.
 * @typedef {{id: string, group: string, label: string, key: string, icon: string}} ToolMeta
 */

/** @type {ToolMeta[]} */
export const TOOL_LIST = [
  { id: 'move', group: 'move', label: '移动', key: 'V', icon: 'move' },
  { id: 'transform', group: 'move', label: '自由变换', key: 'Ctrl+T', icon: 'transform' },
  { id: 'marquee', group: 'select', label: '矩形选框', key: 'M', icon: 'marquee' },
  { id: 'lasso', group: 'select', label: '套索 / 多边形套索', key: 'L', icon: 'lasso' },
  { id: 'selectBrush', group: 'select', label: '选区画笔', key: 'Shift+M', icon: 'selectBrush' },
  { id: 'colorSelect', group: 'select', label: '按颜色选区', key: 'W', icon: 'colorSelect' },
  { id: 'eraser', group: 'retouch', label: '橡皮擦', key: 'E', icon: 'eraser' },
  { id: 'layerMaskBrush', group: 'retouch', label: '图层蒙版画笔', key: 'Q', icon: 'layerMaskBrush' },
  { id: 'perspectiveCrop', group: 'retouch', label: '透视裁剪', key: 'C', icon: 'perspectiveCrop' },
  { id: 'annotateBrush', group: 'annotate', label: '标注画笔', key: 'B', icon: 'annotateBrush' },
  { id: 'text', group: 'annotate', label: '文字', key: 'T', icon: 'text' },
  { id: 'marker', group: 'annotate', label: '标记点', key: 'P', icon: 'marker' },
  { id: 'hand', group: 'view', label: '抓手', key: 'H', icon: 'hand' },
  { id: 'zoom', group: 'view', label: '缩放', key: 'Z', icon: 'zoom' },
];

/**
 * @param {string} id
 * @returns {ToolMeta|undefined}
 */
export function getToolMeta(id) {
  return TOOL_LIST.find((t) => t.id === id);
}

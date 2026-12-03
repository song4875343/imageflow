// @ts-check

let layerSeq = 1;

/**
 * @returns {string}
 */
export function nextLayerId() {
  return `layer-${Date.now().toString(36)}-${layerSeq++}`;
}

/**
 * @param {Partial<import('../types.js').LayerTransform>} [overrides]
 * @returns {import('../types.js').LayerTransform}
 */
export function createTransform(overrides = {}) {
  return {
    x: overrides.x ?? 0,
    y: overrides.y ?? 0,
    scaleX: overrides.scaleX ?? 1,
    scaleY: overrides.scaleY ?? 1,
    angle: overrides.angle ?? 0,
    flipX: overrides.flipX ?? false,
    flipY: overrides.flipY ?? false,
  };
}

/**
 * @param {import('../types.js').LayerTransform} t
 * @returns {import('../types.js').LayerTransform}
 */
export function cloneTransform(t) {
  return { ...t };
}

/**
 * @param {Partial<import('../types.js').Layer> & {kind: import('../types.js').LayerKind, name: string}} opts
 * @returns {import('../types.js').Layer}
 */
export function createLayer(opts) {
  return {
    id: opts.id ?? nextLayerId(),
    kind: opts.kind,
    name: opts.name,
    assetId: opts.assetId ?? null,
    transform: createTransform(opts.transform),
    visible: opts.visible ?? true,
    locked: opts.locked ?? false,
    opacity: opts.opacity ?? 1,
    maskAssetId: opts.maskAssetId ?? null,
    fuse: opts.fuse ?? null,
    vector: opts.vector ?? null,
  };
}

/**
 * @param {import('../types.js').Layer} layer
 * @returns {import('../types.js').Layer}
 */
export function cloneLayer(layer) {
  return {
    ...layer,
    transform: cloneTransform(layer.transform),
    fuse: layer.fuse ? { ...layer.fuse, box: { ...layer.fuse.box }, params: { ...layer.fuse.params } } : null,
    vector: layer.vector ? structuredClone(layer.vector) : null,
  };
}

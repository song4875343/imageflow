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
 * @param {Omit<Partial<import('../types.js').Layer>, 'transform'> & {kind: import('../types.js').LayerKind, name: string, transform?: Partial<import('../types.js').LayerTransform>}} opts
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

/**
 * Transform a point from document coordinates into a layer's unscaled local pixel space.
 * Matches Fabric's left/top origin with angle (degrees), scaleX/scaleY, flipX/flipY.
 * @param {import('../types.js').Layer} layer
 * @param {number} docX
 * @param {number} docY
 * @param {number} assetWidth
 * @param {number} assetHeight
 * @returns {{x: number, y: number}}
 */
export function docToLayerLocal(layer, docX, docY, assetWidth, assetHeight) {
  const t = layer.transform;
  const dx = docX - t.x;
  const dy = docY - t.y;
  const rad = (-t.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;
  let lx = rx / (t.scaleX || 1);
  let ly = ry / (t.scaleY || 1);
  if (t.flipX) lx = assetWidth - lx;
  if (t.flipY) ly = assetHeight - ly;
  return { x: lx, y: ly };
}

/**
 * Transform a point from a layer's local pixel space into document coordinates.
 * @param {import('../types.js').Layer} layer
 * @param {number} localX
 * @param {number} localY
 * @param {number} assetWidth
 * @param {number} assetHeight
 * @returns {{x: number, y: number}}
 */
export function layerLocalToDoc(layer, localX, localY, assetWidth, assetHeight) {
  const t = layer.transform;
  const px = (t.flipX ? assetWidth - localX : localX) * t.scaleX;
  const py = (t.flipY ? assetHeight - localY : localY) * t.scaleY;
  const rad = (t.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: t.x + px * cos - py * sin,
    y: t.y + px * sin + py * cos,
  };
}

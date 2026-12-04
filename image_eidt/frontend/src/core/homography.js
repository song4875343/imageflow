// @ts-check

/**
 * Solve an N×N linear system A·x = b via Gaussian elimination with partial pivoting.
 * @param {number[][]} A
 * @param {number[]} b
 * @returns {number[]|null}
 */
export function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => row.concat(b[i]));
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-9) return null;
    if (pivot !== col) {
      const tmp = M[pivot];
      M[pivot] = M[col];
      M[col] = tmp;
    }
    const piv = M[col][col];
    for (let c = col; c <= n; c += 1) M[col][c] /= piv;
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = M[r][col];
      if (!factor) continue;
      for (let c = col; c <= n; c += 1) M[r][c] -= factor * M[col][c];
    }
  }
  return M.map((row) => row[n]);
}

/**
 * Compute 3×3 projective homography mapping unit square [0,1]×[0,1] -> quad [TL, TR, BR, BL].
 * @param {Array<{x: number, y: number}>} quad
 * @returns {number[]|null}
 */
export function squareToQuadMatrix(quad) {
  if (!quad || quad.length !== 4) return null;
  const src = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
  /** @type {number[][]} */
  const A = [];
  /** @type {number[]} */
  const b = [];
  for (let i = 0; i < 4; i += 1) {
    const { x, y } = src[i];
    const u = quad[i].x;
    const v = quad[i].y;
    A.push([x, y, 1, 0, 0, 0, -x * u, -y * u]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -x * v, -y * v]);
    b.push(v);
  }
  const h = solveLinearSystem(A, b);
  return h ? [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1] : null;
}

/**
 * Project a point (u, v) in unit square through homography h.
 * @param {number[]} h
 * @param {number} u
 * @param {number} v
 * @returns {{x: number, y: number}|null}
 */
export function mapHomographyPoint(h, u, v) {
  const d = h[6] * u + h[7] * v + h[8];
  if (Math.abs(d) < 1e-9) return null;
  return {
    x: (h[0] * u + h[1] * v + h[2]) / d,
    y: (h[3] * u + h[4] * v + h[5]) / d,
  };
}

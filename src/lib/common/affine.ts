/** A 2x3 affine transform [a, b, c, d, e, f]: (x, y) -> (a*x + c*y + e, b*x + d*y + f). The PDF `cm`
 *  operand, SVG's `matrix()` and the IR's `TransformPush.matrix` all read it this way. */
export type Affine = [number, number, number, number, number, number];

export const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

/** `a` then `b` - the matrix that applies `b` in the space `a` established (the product a . b). */
export function multiply(a: Affine, b: Affine): Affine {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

export const isIdentity = (m: Affine): boolean => m.every((n, i) => n === IDENTITY[i]);

export function applyAffine(m: Affine, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

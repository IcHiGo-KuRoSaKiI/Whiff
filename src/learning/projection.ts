/**
 * A flat 2D "map" of 16-light patterns, for drawing only. Principal
 * component analysis squashes the 16 numbers down to the 2 directions the
 * patterns vary along the most. Nothing learns from this: it's a camera
 * angle on the data, fitted once on a fixed sample and then frozen so the
 * picture doesn't wobble while you watch.
 */
export interface Projection {
  mean: number[];
  axes: [number[], number[]];
}

const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
const norm = (a: number[]) => Math.sqrt(dot(a, a)) || 1;

/** Top eigenvector of a symmetric matrix by power iteration (deterministic start). */
function topAxis(cov: number[][], start: number[], iterations = 200): number[] {
  let v = start.map((x) => x / norm(start));
  for (let it = 0; it < iterations; it++) {
    const next = cov.map((row) => dot(row, v));
    v = next.map((x) => x / norm(next));
  }
  // Fix the sign so the picture never mirrors between runs.
  const lead = v.reduce((best, x) => (Math.abs(x) > Math.abs(best) ? x : best), 0);
  return lead < 0 ? v.map((x) => -x) : v;
}

export function fitProjection(patterns: number[][]): Projection {
  const n = patterns.length, d = patterns[0].length;
  const mean = Array.from({ length: d }, (_, i) => patterns.reduce((s, p) => s + p[i], 0) / n);
  const centred = patterns.map((p) => p.map((v, i) => v - mean[i]));
  const cov = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (_, j) => centred.reduce((s, p) => s + p[i] * p[j], 0) / n));
  const first = topAxis(cov, Array.from({ length: d }, (_, i) => 1 + i / d));
  // Remove the first direction, then find the next one.
  const lambda = dot(first, cov.map((row) => dot(row, first)));
  const deflated = cov.map((row, i) => row.map((v, j) => v - lambda * first[i] * first[j]));
  const second = topAxis(deflated, Array.from({ length: d }, (_, i) => (i % 2 ? 1 : -1) * (1 + i / d)));
  return { mean, axes: [first, second] };
}

export function project(proj: Projection, pattern: number[]): [number, number] {
  const c = pattern.map((v, i) => v - proj.mean[i]);
  return [dot(c, proj.axes[0]), dot(c, proj.axes[1])];
}

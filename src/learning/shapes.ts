/**
 * Shared 4x4 shapes and the "is this my shape?" detection task used by all
 * three lesson tabs. Pure data + math: no DOM, deterministic.
 *
 * Detection rule: a pattern counts as the shape when at most one light
 * differs from it. That rule is linearly separable — with weight +1 on the
 * shape's lights and −1 elsewhere, the weighted sum is
 * (lights in shape) − (lights that differ) — so a single perceptron can
 * learn it exactly.
 *
 * Patterns are row-major: light i sits at row ⌊i/4⌋, column i mod 4. A
 * pattern's "mask" is the 16-bit number with bit i set when light i is on,
 * which lets us sweep all 65,536 patterns fast.
 */
import type { Example } from './perceptron';

export const SIDE = 4;
export const SIZE = SIDE * SIDE;
export const PATTERN_COUNT = 1 << SIZE;

export type ShapeId = 'l' | 'j' | 'hookj' | 't' | 'square' | 'line' | 'diag' | 'frame';

export interface Shape {
  id: ShapeId;
  name: string;
  pixels: number[];
}

/** "1000/1000/1100/0000" → 16 lights, rows separated by slashes. */
export const grid = (rows: string) => Array.from(rows.replace(/\//g, ''), (c) => Number(c));

// Chosen so every pair differs in at least 3 lights: no pattern is within
// one light of two different shapes.
export const SHAPES: Shape[] = [
  { id: 'l', name: 'L', pixels: grid('1000/1000/1100/0000') },
  { id: 'j', name: 'Backwards L', pixels: grid('0100/0100/1100/0000') },
  { id: 'hookj', name: 'J', pixels: grid('0010/0010/1010/1110') },
  { id: 't', name: 'T', pixels: grid('1110/0100/0100/0000') },
  { id: 'square', name: 'Square', pixels: grid('0000/0110/0110/0000') },
  { id: 'line', name: 'Line', pixels: grid('0001/0001/0001/0001') },
  { id: 'diag', name: 'Diagonal', pixels: grid('1000/0100/0010/0001') },
  { id: 'frame', name: 'Frame', pixels: grid('1111/1001/1001/1111') },
];

/** "an L", "a T", "a Square". */
export const withArticle = (name: string) => `${/^[aeiou]/i.test(name) || name === 'L' ? 'an' : 'a'} ${name}`;

export function shapeById(id: ShapeId): Shape {
  const shape = SHAPES.find((s) => s.id === id);
  if (!shape) throw new RangeError(`Unknown shape "${id}"`);
  return shape;
}

export function hamming(a: number[], b: number[]): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d;
}

/** Ground truth for the detection task: at most one light differs. */
export function isShape(input: number[], shape: Shape): 0 | 1 {
  return hamming(input, shape.pixels) <= 1 ? 1 : 0;
}

/** The pattern plus its sixteen one-light-flipped variants. */
export function withOneFlip(pixels: number[]): number[][] {
  return [pixels, ...pixels.map((_, i) => pixels.map((v, j) => (j === i ? 1 - v : v)))];
}

export const toMask = (p: number[]) => p.reduce((m, v, i) => (v ? m | (1 << i) : m), 0);
export const fromMask = (n: number) => Array.from({ length: SIZE }, (_, i) => (n >> i) & 1);

let everyPattern: number[][] | null = null;
/** All 65,536 binary 4x4 patterns; index n is the pattern with mask n. Shared, don't mutate. */
export function allPatterns(): number[][] {
  everyPattern ??= Array.from({ length: PATTERN_COUNT }, (_, n) => fromMask(n));
  return everyPattern;
}

export const key = (p: number[]) => p.join('');

/** Deterministic RNG (mulberry32), same as the fly engine's. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: T[], seed: number): T[] {
  const out = [...items];
  const rng = makeRng(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Collects examples, skipping repeats, labelled by `truth`. */
function collector(truth: (p: number[]) => 0 | 1) {
  const seen = new Set<string>();
  const out: Example[] = [];
  const add = (input: number[]) => {
    const k = key(input);
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ input: [...input], target: truth(input), name: k });
  };
  return { out, add };
}

/**
 * Labelled training set for detecting `shape`: its 17 near-copies are
 * answer 1; the other shapes and their near-copies are answer 0. Shuffled
 * with a fixed seed so every visitor sees the same training order.
 */
export function detectionSet(shape: Shape, seed = 7): Example[] {
  const { out, add } = collector((p) => isShape(p, shape));
  withOneFlip(shape.pixels).forEach(add);
  for (const other of SHAPES) if (other.id !== shape.id) withOneFlip(other.pixels).forEach(add);
  return shuffle(out, seed);
}

// ---------------------------------------------------------------------------
// Fast scoring over all 65,536 patterns
// ---------------------------------------------------------------------------

/**
 * Yes/no for every mask of a linear unit. Sums are built by adding lights in
 * ascending order, exactly like `predict` (bias last) or `confidence` (bias
 * first), so a sum sitting on 0 lands on the same side as the slow path.
 */
export function linearDecisions(weights: number[], bias: number, biasFirst = false): Uint8Array {
  const sums = new Float64Array(PATTERN_COUNT);
  sums[0] = biasFirst ? bias : 0;
  for (let n = 1; n < PATTERN_COUNT; n++) {
    const top = 31 - Math.clz32(n);
    sums[n] = sums[n ^ (1 << top)] + weights[top];
  }
  const out = new Uint8Array(PATTERN_COUNT);
  for (let n = 0; n < PATTERN_COUNT; n++) out[n] = (biasFirst ? sums[n] : sums[n] + bias) >= 0 ? 1 : 0;
  return out;
}

const popcount = (n: number) => { let c = 0; while (n) { n &= n - 1; c++; } return c; };

const truthCache = new Map<string, Uint8Array>();
/** Ground-truth answer for every mask, for "within one light of shape". */
export function shapeTruth(shape: Shape): Uint8Array {
  let t = truthCache.get(shape.id);
  if (!t) {
    const m = toMask(shape.pixels);
    t = new Uint8Array(PATTERN_COUNT);
    for (let n = 0; n < PATTERN_COUNT; n++) t[n] = popcount(n ^ m) <= 1 ? 1 : 0;
    truthCache.set(shape.id, t);
  }
  return t;
}

export interface DetectionScore {
  /** Patterns whose true answer is yes that the model said yes to. */
  found: number;
  shapeTotal: number;
  /** Every other pattern the model said no to. */
  rejected: number;
  otherTotal: number;
  /** Mean of the two rates, so "always say no" scores 50 %, not 99.97 %. */
  balanced: number;
  seenCorrect: number;
  seenTotal: number;
  unseenCorrect: number;
  unseenTotal: number;
}

/** Scores per-mask decisions against per-mask truth, split by practised vs never seen. */
export function scoreDecisions(decisions: Uint8Array, truth: Uint8Array, training: Example[] = []): DetectionScore {
  const seen = new Uint8Array(PATTERN_COUNT);
  for (const e of training) seen[toMask(e.input)] = 1;
  const s = { found: 0, shapeTotal: 0, rejected: 0, otherTotal: 0, seenCorrect: 0, seenTotal: 0, unseenCorrect: 0, unseenTotal: 0 };
  for (let n = 0; n < PATTERN_COUNT; n++) {
    const ok = decisions[n] === truth[n];
    if (truth[n]) { s.shapeTotal++; if (ok) s.found++; } else { s.otherTotal++; if (ok) s.rejected++; }
    if (seen[n]) { s.seenTotal++; if (ok) s.seenCorrect++; } else { s.unseenTotal++; if (ok) s.unseenCorrect++; }
  }
  return { ...s, balanced: (s.found / s.shapeTotal + s.rejected / s.otherTotal) / 2 };
}

/** Scores any yes/no classifier on all 65,536 patterns, without training it. */
export function scoreDetector(classify: (input: number[]) => 0 | 1, shape: Shape, training: Example[] = []): DetectionScore {
  const all = allPatterns();
  const decisions = new Uint8Array(PATTERN_COUNT);
  for (let n = 0; n < PATTERN_COUNT; n++) decisions[n] = classify(all[n]);
  return scoreDecisions(decisions, shapeTruth(shape), training);
}

/** Same as scoreDetector for a linear unit, ~100x faster. */
export function scoreLinear(weights: number[], bias: number, shape: Shape, training: Example[] = [], biasFirst = false): DetectionScore {
  return scoreDecisions(linearDecisions(weights, bias, biasFirst), shapeTruth(shape), training);
}

/**
 * Endless stream for trial-by-trial learning: half near-copies of the
 * shape, half random other patterns, so the rare "yes" case is not
 * drowned out by 65,519 "no" patterns.
 */
export function detectionStream(shape: Shape, seed: number): () => number[] {
  const rng = makeRng(seed);
  const near = withOneFlip(shape.pixels);
  return () => {
    if (rng() < 0.5) return [...near[Math.floor(rng() * near.length)]];
    for (;;) {
      const p = Array.from({ length: SIZE }, () => (rng() < 0.5 ? 1 : 0));
      if (!isShape(p, shape)) return p;
    }
  };
}

// ---------------------------------------------------------------------------
// "Slide the L": the same L at any spot on the board
// ---------------------------------------------------------------------------

/** Every placement of `cells` ([row, col] pairs from the top-left) that fits on the board. */
export function placements(cells: [number, number][]): number[][] {
  const h = Math.max(...cells.map(([r]) => r)) + 1;
  const w = Math.max(...cells.map(([, c]) => c)) + 1;
  const out: number[][] = [];
  for (let dr = 0; dr <= SIDE - h; dr++) {
    for (let dc = 0; dc <= SIDE - w; dc++) {
      const p = new Array(SIZE).fill(0);
      for (const [r, c] of cells) p[(r + dr) * SIDE + c + dc] = 1;
      out.push(p);
    }
  }
  return out;
}

export const L_CELLS: [number, number][] = [[0, 0], [1, 0], [2, 0], [2, 1]];
/** The six spots an L fits: top-left, then left to right, then down a row. */
export const L_SPOTS = placements(L_CELLS);
export const J_SPOTS = placements([[0, 1], [1, 1], [2, 1], [2, 0]]);
export const T_SPOTS = placements([[0, 0], [0, 1], [0, 2], [1, 1], [2, 1]]);

/**
 * Four patterns that make "L anywhere" impossible for one board: the two
 * YESes light exactly the same lights, in total, as the two NOs (the
 * bottom-middle light twice on each side). So for any knobs,
 * score(YES1) + score(YES2) = score(NO1) + score(NO2).
 */
export const PROOF = {
  yes: [L_SPOTS[0], L_SPOTS[1]],
  no: [grid('0000/0000/1110/0000'), grid('1100/1100/0100/0000')],
};

const L_SPOT_KEYS = new Set(L_SPOTS.map(key));
/** Ground truth for chapter 5: a clean L, at any of its six spots. */
export const isAnyL = (p: number[]): 0 | 1 => (L_SPOT_KEYS.has(key(p)) ? 1 : 0);

let anyLTruth: Uint8Array | null = null;
export function anyLTruthAll(): Uint8Array {
  if (!anyLTruth) {
    anyLTruth = new Uint8Array(PATTERN_COUNT);
    for (const p of L_SPOTS) anyLTruth[toMask(p)] = 1;
  }
  return anyLTruth;
}

/**
 * Practice set for "L anywhere": the six L spots (yes); the two proof NOs,
 * the reverse L and T at every spot, and a seeded handful of random
 * patterns (no). Because the proof four are in here, no single board can
 * ever get all of it right.
 */
export function slideSet(seed = 5, randomCount = 8): Example[] {
  const { out, add } = collector(isAnyL);
  L_SPOTS.forEach(add);
  PROOF.no.forEach(add);
  J_SPOTS.forEach(add);
  T_SPOTS.forEach(add);
  const rng = makeRng(seed);
  while (out.length < 6 + 2 + J_SPOTS.length + T_SPOTS.length + randomCount) {
    const p = Array.from({ length: SIZE }, () => (rng() < 0.35 ? 1 : 0));
    if (!isAnyL(p)) add(p);
  }
  return shuffle(out, seed);
}

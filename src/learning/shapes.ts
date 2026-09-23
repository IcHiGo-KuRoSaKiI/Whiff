/**
 * Shared 3x3 shapes and the "is this my shape?" detection task used by all
 * three lesson tabs. Pure data + math: no DOM, deterministic.
 *
 * Detection rule: a pattern counts as the shape when at most one light
 * differs from it. That rule is linearly separable — with weight +1 on the
 * shape's lights and −1 elsewhere, the weighted sum is
 * (lights in shape) − (lights that differ) — so a single perceptron can
 * learn it exactly.
 */
import type { Example } from './perceptron';

export type ShapeId = 'cross' | 'x' | 't' | 'l' | 'frame' | 'corner';

export interface Shape {
  id: ShapeId;
  name: string;
  pixels: number[];
}

const bits = (s: string) => Array.from(s, (c) => Number(c));

// Chosen so every pair differs in at least 3 lights: no pattern is within
// one light of two different shapes.
export const SHAPES: Shape[] = [
  { id: 'cross', name: 'Cross', pixels: bits('010111010') },
  { id: 'x', name: 'X', pixels: bits('101010101') },
  { id: 't', name: 'T', pixels: bits('111010010') },
  { id: 'l', name: 'L', pixels: bits('100100111') },
  { id: 'frame', name: 'Frame', pixels: bits('111101111') },
  { id: 'corner', name: 'Corner', pixels: bits('110100000') },
];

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

/** The pattern plus its nine one-light-flipped variants. */
export function withOneFlip(pixels: number[]): number[][] {
  return [pixels, ...pixels.map((_, i) => pixels.map((v, j) => (j === i ? 1 - v : v)))];
}

/** All 512 binary 3x3 patterns, row-major, in a fixed order. */
export function allPatterns(): number[][] {
  return Array.from({ length: 512 }, (_, n) => Array.from({ length: 9 }, (_, i) => (n >> i) & 1));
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

/**
 * Labelled training set for detecting `shape`: its 10 near-copies are
 * answer 1; the other shapes and their near-copies are answer 0. Shuffled
 * with a fixed seed so every visitor sees the same training order.
 */
export function detectionSet(shape: Shape, seed = 7): Example[] {
  const seen = new Set<string>();
  const out: Example[] = [];
  const add = (input: number[]) => {
    const k = key(input);
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ input, target: isShape(input, shape), name: k });
  };
  withOneFlip(shape.pixels).forEach(add);
  for (const other of SHAPES) if (other.id !== shape.id) withOneFlip(other.pixels).forEach(add);
  const rng = makeRng(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export interface DetectionScore {
  /** Near-copies of the shape (10 patterns) the model said yes to. */
  found: number;
  shapeTotal: number;
  /** Every other pattern (502) the model said no to. */
  rejected: number;
  otherTotal: number;
  /** Mean of the two rates, so "always say no" scores 50 %, not 98 %. */
  balanced: number;
  seenCorrect: number;
  seenTotal: number;
  unseenCorrect: number;
  unseenTotal: number;
}

/** Scores a yes/no classifier on all 512 patterns, without training it. */
export function scoreDetector(classify: (input: number[]) => 0 | 1, shape: Shape, training: Example[] = []): DetectionScore {
  const seenKeys = new Set(training.map((e) => key(e.input)));
  const s = { found: 0, shapeTotal: 0, rejected: 0, otherTotal: 0, seenCorrect: 0, seenTotal: 0, unseenCorrect: 0, unseenTotal: 0 };
  for (const p of allPatterns()) {
    const truth = isShape(p, shape);
    const ok = classify(p) === truth;
    if (truth) { s.shapeTotal++; if (ok) s.found++; } else { s.otherTotal++; if (ok) s.rejected++; }
    if (seenKeys.has(key(p))) { s.seenTotal++; if (ok) s.seenCorrect++; } else { s.unseenTotal++; if (ok) s.unseenCorrect++; }
  }
  return { ...s, balanced: (s.found / s.shapeTotal + s.rejected / s.otherTotal) / 2 };
}

/**
 * Endless stream for trial-by-trial learning: half near-copies of the
 * shape, half random other patterns, so the rare "yes" case is not
 * drowned out by 502 "no" patterns.
 */
export function detectionStream(shape: Shape, seed: number): () => number[] {
  const rng = makeRng(seed);
  const near = withOneFlip(shape.pixels);
  return () => {
    if (rng() < 0.5) return [...near[Math.floor(rng() * near.length)]];
    for (;;) {
      const p = Array.from({ length: 9 }, () => (rng() < 0.5 ? 1 : 0));
      if (!isShape(p, shape)) return p;
    }
  };
}

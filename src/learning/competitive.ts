/**
 * Unsupervised competitive learning ("winner takes all", online k-means)
 * on the 4x4 grid. No labels exist anywhere in this module: the stream
 * yields bare patterns, and learning only ever sees a pattern.
 */
import { makeRng, SHAPES, SIZE, type Shape } from './shapes';

export interface Prototypes {
  /** One 16-weight row per neuron; each weight is a brightness in [0, 1]. */
  weights: number[][];
  rate: number;
}

export interface CompeteResult {
  /** Squared distance from the pattern to each prototype. */
  distances: number[];
  winner: number;
}

export interface CompetitiveStep extends CompeteResult {
  input: number[];
  before: Prototypes;
  after: Prototypes;
}

/**
 * Three neurons start as near-uniform grey (0.5 ± 0.1). With nothing to go
 * on, the first pattern's winner is decided by that small random offset;
 * after that, whichever neuron has drifted toward a group keeps winning it.
 */
export function createPrototypes(seed = 3, count = 3, rate = 0.15): Prototypes {
  const rng = makeRng(seed);
  return { weights: Array.from({ length: count }, () => Array.from({ length: SIZE }, () => 0.4 + rng() * 0.2)), rate };
}

export function compete(protos: Prototypes, input: number[]): CompeteResult {
  const distances = protos.weights.map((w) => w.reduce((acc, wi, i) => acc + (input[i] - wi) ** 2, 0));
  let winner = 0;
  for (let k = 1; k < distances.length; k++) if (distances[k] < distances[winner]) winner = k;
  return { distances, winner };
}

/** Only the winner moves, a fraction `rate` of the way toward the pattern. */
export function learnCompetitive(protos: Prototypes, input: number[]): CompetitiveStep {
  const result = compete(protos, input);
  const weights = protos.weights.map((w, k) => (k === result.winner ? w.map((wi, i) => wi + protos.rate * (input[i] - wi)) : [...w]));
  return { ...result, input: [...input], before: structuredClone(protos), after: { weights, rate: protos.rate } };
}

/** The shapes hidden in the unlabelled stream. Only tests and the page's reveal read these. */
export const HIDDEN_SHAPES: Shape[] = ['t', 'square', 'line'].map((id) => SHAPES.find((s) => s.id === id)!);

/** Unlabelled stream: a random hidden shape with 1–2 random lights flipped. */
export function unlabelledStream(seed: number, shapes: Shape[] = HIDDEN_SHAPES): () => number[] {
  const next = revealedStream(seed, shapes);
  return () => next().pattern;
}

/**
 * The same stream, same seed, same patterns, but also saying which hidden
 * shape each one came from. Only the page's "psst" reveal and the tests
 * read `hidden`; the neurons are only ever handed `pattern`.
 */
export function revealedStream(seed: number, shapes: Shape[] = HIDDEN_SHAPES): () => { pattern: number[]; hidden: number } {
  const rng = makeRng(seed);
  return () => {
    const hidden = Math.floor(rng() * shapes.length);
    const p = [...shapes[hidden].pixels];
    const flips = rng() < 0.5 ? 1 : 2;
    const a = Math.floor(rng() * SIZE);
    p[a] = 1 - p[a];
    if (flips === 2) {
      const b = (a + 1 + Math.floor(rng() * (SIZE - 1))) % SIZE;
      p[b] = 1 - p[b];
    }
    return { pattern: p, hidden };
  };
}

/** How the neurons carved up the stream, measured against the hidden shapes. */
export interface Carving {
  /** wins[k][h]: patterns from hidden shape h that neuron k won. */
  wins: number[][];
  /** Neurons that never won anything: still grey mush. */
  dead: number[];
  /** Neurons that are the top winner of more than one hidden shape. */
  merged: number[];
  /** Hidden shapes split so no single neuron wins even 80% of them. */
  split: number[];
  /** Share of patterns won by their hidden shape's top neuron. */
  agreement: number;
}

export function carving(owners: number[], hidden: number[], neurons: number, shapes = HIDDEN_SHAPES.length): Carving {
  const wins = Array.from({ length: neurons }, () => new Array(shapes).fill(0));
  owners.forEach((k, i) => wins[k][hidden[i]]++);
  const top = Array.from({ length: shapes }, (_, h) => wins.reduce((best, row, k) => (row[h] > wins[best][h] ? k : best), 0));
  const totals = Array.from({ length: shapes }, (_, h) => wins.reduce((s, row) => s + row[h], 0));
  const agreeing = top.reduce((s, k, h) => s + wins[k][h], 0);
  return {
    wins,
    dead: wins.map((row, k) => (row.every((v) => v === 0) ? k : -1)).filter((k) => k >= 0),
    merged: Array.from({ length: neurons }, (_, k) => k).filter((k) => top.filter((t, h) => t === k && totals[h] > 0).length > 1),
    split: top.map((k, h) => (totals[h] > 0 && wins[k][h] / totals[h] < 0.8 ? h : -1)).filter((h) => h >= 0),
    agreement: owners.length ? agreeing / owners.length : 0,
  };
}

/** Smallest existing squared-distance score for one pattern. */
export function nearestDistance(protos: Prototypes, input: number[]): number {
  return Math.min(...compete(protos, input).distances);
}

/** A deterministic nearest-rank percentile. `q` is clamped to 0–1. */
export function percentile(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(0, Math.ceil(Math.min(1, Math.max(0, q)) * sorted.length) - 1);
  return sorted[rank];
}

/** Cut-off learned from ordinary examples: 95% is a useful default for flagging unusual patterns. */
export function anomalyThreshold(protos: Prototypes, normalPatterns: number[][], q = 0.95): number {
  return percentile(normalPatterns.map((pattern) => nearestDistance(protos, pattern)), q);
}

/** Give one pile a shape name, removing that name from any other pile. */
export function assignPileName(names: Array<number | null>, neuron: number, hidden: number): Array<number | null> {
  return names.map((name, k) => (k === neuron ? hidden : name === hidden ? null : name));
}

export interface NamedPileScore {
  correct: number;
  total: number;
  accuracy: number;
}

/** Grade user-supplied pile names against fresh examples whose hidden source is available to the checker. */
export function scorePileNames(
  protos: Prototypes,
  names: Array<number | null>,
  examples: Array<{ pattern: number[]; hidden: number }>,
): NamedPileScore {
  const correct = examples.filter((example) => names[compete(protos, example.pattern).winner] === example.hidden).length;
  return { correct, total: examples.length, accuracy: examples.length ? correct / examples.length : 0 };
}

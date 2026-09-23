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
  const rng = makeRng(seed);
  return () => {
    const p = [...shapes[Math.floor(rng() * shapes.length)].pixels];
    const flips = rng() < 0.5 ? 1 : 2;
    const a = Math.floor(rng() * SIZE);
    p[a] = 1 - p[a];
    if (flips === 2) {
      const b = (a + 1 + Math.floor(rng() * (SIZE - 1))) % SIZE;
      p[b] = 1 - p[b];
    }
    return p;
  };
}

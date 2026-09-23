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

/** Named, deterministic starts used to demonstrate why starting position matters. */
export type StartPresetId = 'good' | 'same-shape' | 'far-away';
export const START_PRESETS: ReadonlyArray<{ id: StartPresetId; name: string; note: string }> = [
  { id: 'good', name: 'Good start', note: 'One neuron begins near each hidden shape.' },
  { id: 'same-shape', name: 'Two neurons start on the same shape', note: 'They waste a starting place, so two shapes end up sharing a pile.' },
  { id: 'far-away', name: 'One neuron starts far from everything', note: 'It never wins, so it stays dead.' },
];

/** Build one of the chapter-3 teaching starts without consuming random state. */
export function createStartPreset(id: StartPresetId, rate = 0.15): Prototypes {
  const shape = (index: number) => [...HIDDEN_SHAPES[index].pixels];
  if (id === 'good') return { weights: [shape(0), shape(1), shape(2)], rate };
  if (id === 'same-shape') return { weights: [shape(0), shape(0), new Array(SIZE).fill(1)], rate };
  if (id === 'far-away') return { weights: [shape(0), shape(1), new Array(SIZE).fill(1)], rate };
  throw new RangeError(`Unknown competitive start preset: ${id}`);
}

export interface PixelPicture {
  width: number;
  height: number;
  /** RGB bytes, three entries per pixel. */
  pixels: Uint8ClampedArray;
}

export interface QuantizedPicture extends PixelPicture {
  palette: number[][];
  sourceColours: number;
  outputColours: number;
}

/** A tiny deterministic sunset made from pixels, with no asset or canvas dependency. */
export function sunsetPicture(width = 96, height = 64): PixelPicture {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2) throw new RangeError('Picture dimensions must be integers of at least 2');
  const pixels = new Uint8ClampedArray(width * height * 3);
  const put = (x: number, y: number, rgb: number[]) => {
    const at = (y * width + x) * 3;
    pixels[at] = rgb[0]; pixels[at + 1] = rgb[1]; pixels[at + 2] = rgb[2];
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const nx = x / (width - 1), ny = y / (height - 1);
    const glow = Math.max(0, 1 - Math.hypot(nx - 0.72, ny - 0.29) * 1.7);
    let rgb = [
      113 + 122 * (1 - ny) + 18 * glow,
      92 + 66 * (1 - ny) + 28 * glow,
      137 + 48 * (1 - ny) - 34 * glow,
    ];
    if (Math.hypot(nx - 0.72, ny - 0.27) < 0.105) rgb = [255, 222, 128];
    const backHill = 0.60 + 0.055 * Math.sin(nx * 8.5) + 0.028 * Math.sin(nx * 19);
    const frontHill = 0.76 + 0.045 * Math.sin(nx * 11 + 1.2);
    if (ny > backHill) rgb = [75 + 20 * nx, 76 + 18 * nx, 91 + 15 * nx];
    if (ny > frontHill) rgb = [38, 57 + 12 * nx, 51];
    const trunk = nx > 0.18 && nx < 0.205 && ny > 0.48 && ny < 0.82;
    const crown = Math.hypot((nx - 0.19) / 0.095, (ny - 0.43) / 0.13) < 1
      || Math.hypot((nx - 0.14) / 0.07, (ny - 0.49) / 0.09) < 1
      || Math.hypot((nx - 0.24) / 0.07, (ny - 0.49) / 0.09) < 1;
    if (trunk) rgb = [57, 43, 38];
    if (crown) rgb = [31, 59, 48];
    put(x, y, rgb);
  }
  return { width, height, pixels };
}

/** Count distinct RGB triplets in a byte array. */
export function countRgbColours(pixels: ArrayLike<number>): number {
  if (pixels.length % 3) throw new RangeError('RGB data must contain three entries per pixel');
  const colours = new Set<number>();
  for (let i = 0; i < pixels.length; i += 3) colours.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]);
  return colours.size;
}

/**
 * Squash RGB pixels with the same closest-wins, winner-moves rule as the light demo.
 * Farthest-first seeds make every requested palette slot useful; all later updates go
 * through `learnCompetitive`, now on three colour channels instead of sixteen lights.
 */
export function quantizeRgb(picture: PixelPicture, colours: number, updatesPerPixel = 5): QuantizedPicture {
  const { width, height, pixels } = picture;
  const count = width * height;
  if (pixels.length !== count * 3) throw new RangeError('RGB data does not match its picture dimensions');
  if (!Number.isInteger(colours) || colours < 1 || colours > count) throw new RangeError('Palette size must fit the pixel count');
  if (!Number.isInteger(updatesPerPixel) || updatesPerPixel < 1) throw new RangeError('Updates per pixel must be a positive integer');
  const colourAt = (pixel: number) => [pixels[pixel * 3] / 255, pixels[pixel * 3 + 1] / 255, pixels[pixel * 3 + 2] / 255];
  const seeds: number[][] = [colourAt(Math.floor(count * 0.27))];
  while (seeds.length < colours) {
    let bestPixel = 0, bestDistance = -1;
    for (let pixel = 0; pixel < count; pixel++) {
      const rgb = colourAt(pixel);
      const distance = Math.min(...seeds.map((seed) => seed.reduce((sum, value, channel) => sum + (rgb[channel] - value) ** 2, 0)));
      if (distance > bestDistance) { bestDistance = distance; bestPixel = pixel; }
    }
    seeds.push(colourAt(bestPixel));
  }
  let protos: Prototypes = { weights: seeds, rate: 0.08 };
  const rng = makeRng(9109 + colours * 97);
  for (let step = 0; step < count * updatesPerPixel; step++) protos = learnCompetitive(protos, colourAt(Math.floor(rng() * count))).after;
  const palette = protos.weights.map((rgb) => rgb.map((value) => Math.round(Math.max(0, Math.min(1, value)) * 255)));
  const output = new Uint8ClampedArray(pixels.length);
  for (let pixel = 0; pixel < count; pixel++) {
    const winner = compete(protos, colourAt(pixel)).winner;
    output.set(palette[winner], pixel * 3);
  }
  return {
    width, height, pixels: output, palette,
    sourceColours: countRgbColours(pixels),
    outputColours: countRgbColours(output),
  };
}

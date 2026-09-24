/**
 * The knob board, in whole notches: knobs are integers, a mistake turns
 * each lit knob (and the bias) exactly one notch, so the needle is always a
 * whole number. It's the same perceptron rule as perceptron.ts with rate 1
 * and a bias that starts one notch below zero, so a fresh board says NO to
 * everything.
 *
 * Also: the three shape pairs for auto-tune, and the auto-tune plan (every
 * step, precomputed, so the page can play it back at any speed).
 */
import { learn, predict, type Example, type Perceptron } from './perceptron';
import { SIDE, SIZE, placements, type ShapeId } from './shapes';

export function createNotchBoard(): Perceptron {
  return { weights: new Array(SIZE).fill(0), bias: -1, rate: 1 };
}

/** [row, col] cells from a little picture: "001/001/101/111". */
function cells(rows: string): [number, number][] {
  const out: [number, number][] = [];
  rows.split('/').forEach((row, r) => [...row].forEach((c, col) => { if (c === '1') out.push([r, col]); }));
  return out;
}

export type PairId = 'j' | 't' | 'l';

export interface Pair {
  id: PairId;
  yesName: string;
  noName: string;
  /** Every spot the shape fits on the 4x4 board. */
  yes: number[][];
  no: number[][];
  /** The closest shape on the other two tabs, which follow this tab's pick. */
  shapeId: ShapeId;
}

export const PAIRS: Pair[] = [
  { id: 'j', yesName: 'J', noName: 'backwards J', yes: placements(cells('001/001/101/111')), no: placements(cells('100/100/101/111')), shapeId: 'hookj' },
  { id: 't', yesName: 'T', noName: 'upside-down T', yes: placements(cells('111/010/010')), no: placements(cells('010/010/111')), shapeId: 't' },
  { id: 'l', yesName: 'L', noName: 'backwards L', yes: placements(cells('10/10/11')), no: placements(cells('01/01/11')), shapeId: 'l' },
];

export function pairById(id: PairId): Pair {
  const p = PAIRS.find((x) => x.id === id);
  if (!p) throw new RangeError(`Unknown pair "${id}"`);
  return p;
}

/** "a" or "an", by sound: an L, an upside-down T, a J. */
export const article = (name: string) => (/^([aeiou]|L\b)/i.test(name) ? 'an' : 'a');

/** Extra should-be-NO patterns you can add to the practice set. */
export interface Extras {
  /** The shape and its mirror with one light missing. */
  missing?: boolean;
  /** The shape and its mirror with one stray light added. */
  stray?: boolean;
}

/**
 * Practice set: the shape at every spot (YES) and its mirror at every spot
 * (NO), interleaved. Extras tack on broken versions of both, all NO.
 */
export function pairSet(pair: Pair, extras: Extras = {}): Example[] {
  const out: Example[] = [];
  for (let i = 0; i < Math.max(pair.yes.length, pair.no.length); i++) {
    if (pair.yes[i]) out.push({ input: pair.yes[i], target: 1, name: `${pair.yesName} spot ${i + 1}` });
    if (pair.no[i]) out.push({ input: pair.no[i], target: 0, name: `${pair.noName} spot ${i + 1}` });
  }
  if (!extras.missing && !extras.stray) return out;
  const seen = new Set(out.map((e) => e.input.join('')));
  const add = (input: number[], name: string) => {
    const k = input.join('');
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ input, target: 0, name });
  };
  const sources = [
    ...pair.yes.map((p) => ({ p, name: `${article(pair.yesName)} ${pair.yesName}` })),
    ...pair.no.map((p) => ({ p, name: `${article(pair.noName)} ${pair.noName}` })),
  ];
  for (const { p, name } of sources) {
    p.forEach((v, i) => {
      const flipped = p.map((x, j) => (j === i ? 1 - x : x));
      if (v && extras.missing) add(flipped, `${name} missing a light`);
      if (!v && extras.stray) add(flipped, `${name} with a stray light`);
    });
  }
  return out;
}

/** True when the practice set asks for more than the pair itself. */
export const hasExtras = (extras: Extras) => !!(extras.missing || extras.stray);


/** "a J (spot 2)", "an upside-down T (spot 1)", or null for anything else. */
export function nameOf(pair: Pair, input: number[]): string | null {
  const k = input.join('');
  const y = pair.yes.findIndex((p) => p.join('') === k);
  if (y >= 0) return `${article(pair.yesName)} ${pair.yesName}${pair.yes.length > 1 ? ` (spot ${y + 1})` : ''}`;
  const n = pair.no.findIndex((p) => p.join('') === k);
  if (n >= 0) return `${article(pair.noName)} ${pair.noName}${pair.no.length > 1 ? ` (spot ${n + 1})` : ''}`;
  return null;
}

/** How many knobs a step turned, bias included. */
export const knobsTurned = (before: Perceptron, after: Perceptron) =>
  after.weights.filter((w, i) => w !== before.weights[i]).length + (after.bias !== before.bias ? 1 : 0);

export interface TuneStep {
  round: number;
  /** Position within the round, 0-based. */
  index: number;
  example: Example;
  before: Perceptron;
  after: Perceptron;
  /** Needle before any fix. */
  needle: number;
  said: 0 | 1;
  wrong: boolean;
  turned: number;
}

export interface TunePlan {
  steps: TuneStep[];
  /** Mistakes in each round, in order. */
  history: number[];
  rounds: number;
  mistakes: number;
  turns: number;
  converged: boolean;
  final: Perceptron;
}

/**
 * Auto-tune from fresh knobs: go through the practice set in order, fix
 * each mistake one notch, and repeat whole rounds until a round has zero
 * mistakes (or maxRounds).
 */
export function autoTunePlan(pair: Pair, maxRounds = 50, extras: Extras = {}): TunePlan {
  const set = pairSet(pair, extras);
  let model = createNotchBoard();
  const steps: TuneStep[] = [];
  const history: number[] = [];
  let turns = 0;
  for (let round = 1; round <= maxRounds; round++) {
    let mistakes = 0;
    set.forEach((example, index) => {
      const s = learn(model, example.input, example.target);
      const turned = knobsTurned(s.before, s.after);
      if (s.error) { mistakes++; turns += turned; }
      steps.push({ round, index, example, before: s.before, after: s.after, needle: s.sum, said: s.prediction, wrong: s.error !== 0, turned });
      model = s.after;
    });
    history.push(mistakes);
    if (!mistakes) return { steps, history, rounds: round, mistakes: history.reduce((a, b) => a + b, 0), turns, converged: true, final: model };
  }
  return { steps, history, rounds: maxRounds, mistakes: history.reduce((a, b) => a + b, 0), turns, converged: false, final: model };
}

/** Needle value: sum of lit knobs plus bias. */
export const needle = (model: Perceptron, input: number[]) => predict(model, input).sum;

// ---------------------------------------------------------------------------
// The CNN trick in miniature: one small board, slid to every spot
// ---------------------------------------------------------------------------

/** The L as a 3-row × 2-column filter: +1 on the L's cells, −1 on the rest. */
export const L_FILTER = { rows: 3, cols: 2, weights: [1, -1, 1, -1, 1, 1] };
/** Fires when all four L cells are lit and the two others aren't: score 4. */
export const FILTER_FIRES_AT = 4;

/**
 * Slides the filter over the board. Returns one score per position, rows
 * then columns (2 × 3 positions on a 4x4 board), same knobs at every spot.
 */
export function slideFilter(input: number[], f = L_FILTER): number[] {
  const out: number[] = [];
  for (let r = 0; r <= SIDE - f.rows; r++) {
    for (let c = 0; c <= SIDE - f.cols; c++) {
      let s = 0;
      for (let i = 0; i < f.rows; i++) for (let j = 0; j < f.cols; j++) s += f.weights[i * f.cols + j] * input[(r + i) * SIDE + c + j];
      out.push(s);
    }
  }
  return out;
}

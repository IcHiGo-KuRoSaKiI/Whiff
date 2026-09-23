/**
 * "Stack boards": one knob board per spot the L can sit in, feeding an OR.
 * Each board only has to answer "is this the L at MY spot?", which one
 * board can do. I tell each board its spot (its labels are the same
 * practice set, relabelled); a real multi-layer network would have to
 * discover that split by itself, with backprop.
 */
import { createPerceptron, predict, trainUntilConverged, type ConvergeResult, type Example, type Perceptron } from './perceptron';
import { L_SPOTS, PATTERN_COUNT, key, linearDecisions } from './shapes';

export interface Stack {
  boards: ConvergeResult[];
}

/** The practice set with "yes" only for the L at `spot`. */
export function boardSet(examples: Example[], spot: number[]): Example[] {
  const k = key(spot);
  return examples.map((e) => ({ ...e, target: key(e.input) === k ? 1 : 0 }));
}

export function trainStack(examples: Example[], maxPasses = 50, fresh: () => Perceptron = createPerceptron): Stack {
  return { boards: L_SPOTS.map((spot) => trainUntilConverged(fresh(), boardSet(examples, spot), maxPasses)) };
}

/** Which boards fire for this pattern; the stack says yes if any does. */
export function stackVotes(stack: Stack, input: number[]): (0 | 1)[] {
  return stack.boards.map((b) => predict(b.model, input).prediction);
}

export function stackDecisions(stack: Stack): Uint8Array {
  const each = stack.boards.map((b) => linearDecisions(b.model.weights, b.model.bias));
  const out = new Uint8Array(PATTERN_COUNT);
  for (let n = 0; n < PATTERN_COUNT; n++) out[n] = each.some((d) => d[n]) ? 1 : 0;
  return out;
}

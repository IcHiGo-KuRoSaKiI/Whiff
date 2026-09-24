/**
 * Reward-only learning (REINFORCE) for a yes/no guesser on the 4x4 grid.
 * The model is never told the right answer: it guesses, receives +1 or −1,
 * and nudges its weights to make rewarded guesses more likely.
 */
export interface Policy {
  weights: number[];
  bias: number;
  rate: number;
}

export interface RewardStep {
  input: number[];
  guess: 0 | 1;
  reward: number;
  /** Probability of "yes" before the update. */
  confidence: number;
  deltas: number[];
  biasDelta: number;
  before: Policy;
  after: Policy;
}

export function createPolicy(rate = 0.5, size = 16): Policy {
  return { weights: new Array(size).fill(0), bias: 0, rate };
}

export const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/** Probability that the model answers "yes" for this pattern. */
export function confidence(policy: Policy, input: number[]): number {
  return sigmoid(policy.weights.reduce((acc, w, i) => acc + w * input[i], policy.bias));
}

/** Samples a guess: "yes" with probability `confidence`. Untrained → coin flip. */
export function sampleGuess(policy: Policy, input: number[], rng: () => number): 0 | 1 {
  return rollGuess(policy, input, rng).guess;
}

/** The same draw as `sampleGuess`, but also returning the dice roll so the page can show it. */
export function rollGuess(policy: Policy, input: number[], rng: () => number): { guess: 0 | 1; roll: number; confidence: number } {
  const c = confidence(policy, input);
  const roll = rng();
  return { guess: roll < c ? 1 : 0, roll, confidence: c };
}

/**
 * Δw = rate × reward × (guess − confidence) × input.
 * (guess − confidence) is how surprising the guess was: a confident guess
 * that gets rewarded barely moves anything; an unsure one moves a lot.
 */
export function learnFromReward(policy: Policy, input: number[], guess: 0 | 1, reward: number): RewardStep {
  const p = confidence(policy, input);
  const surprise = guess - p;
  const deltas = input.map((x) => policy.rate * reward * surprise * x);
  const biasDelta = policy.rate * reward * surprise;
  return {
    input: [...input],
    guess,
    reward,
    confidence: p,
    deltas,
    biasDelta,
    before: structuredClone(policy),
    after: { weights: policy.weights.map((w, i) => w + deltas[i]), bias: policy.bias + biasDelta, rate: policy.rate },
  };
}


/**
 * Asks the knobs "which of these would you say YES to most?". After a round
 * of thumbs, the top one is its best guess at the judge's secret.
 */
export function rankCandidates<T extends { pixels: number[] }>(policy: Policy, candidates: T[]): { item: T; confidence: number }[] {
  return candidates.map((item) => ({ item, confidence: confidence(policy, item.pixels) })).sort((a, b) => b.confidence - a.confidence);
}


export type NudgeSize = 'tiny' | 'medium' | 'big';

/** Everything the auto-play needs to show for one judged guess, captured before the policy changes. */
export interface JudgedRewardStep {
  input: number[];
  truth: 0 | 1;
  guess: 0 | 1;
  roll: number;
  confidence: number;
  certainty: number;
  right: boolean;
  reward: 1 | -1;
  nudge: number;
  nudgeSize: NudgeSize;
  update: RewardStep;
}

/** Rolls, judges, and records one reward-learning step without mutating the policy. */
export function recordJudgedStep(policy: Policy, input: number[], truth: 0 | 1, rng: () => number): JudgedRewardStep {
  const rolled = rollGuess(policy, input, rng);
  const right = rolled.guess === truth;
  const reward = right ? 1 : -1;
  const update = learnFromReward(policy, input, rolled.guess, reward);
  const certainty = rolled.guess ? rolled.confidence : 1 - rolled.confidence;
  const relativeNudge = Math.abs(update.biasDelta) / policy.rate;
  const nudgeSize: NudgeSize = relativeNudge <= 0.2 ? 'tiny' : relativeNudge >= 0.65 ? 'big' : 'medium';
  return {
    input: [...input], truth, guess: rolled.guess, roll: rolled.roll, confidence: rolled.confidence,
    certainty, right, reward, nudge: Math.abs(update.biasDelta), nudgeSize, update,
  };
}
/**
 * One thumb for a whole batch of guesses: 👍 only if every guess in the
 * batch was right, otherwise 👎, and that single thumb is applied to every
 * guess in it. It's the "which move lost the game?" problem in miniature:
 * the learner can't tell which guess earned the 👎.
 */
export function learnFromBatch(policy: Policy, batch: { input: number[]; guess: 0 | 1 }[], reward: number): Policy {
  let next = policy;
  for (const { input, guess } of batch) {
    const p = confidence(policy, input);
    const surprise = guess - p;
    next = {
      weights: next.weights.map((w, i) => w + policy.rate * reward * surprise * input[i]),
      bias: next.bias + policy.rate * reward * surprise,
      rate: policy.rate,
    };
  }
  return next;
}

/** Smooths a noisy score series with a trailing window, preserving one output per input point. */
export function movingAverage(values: number[], windowSize = 5): number[] {
  const width = Math.max(1, Math.floor(windowSize));
  if (width === 1) return [...values];
  let sum = 0;
  return values.map((value, i) => {
    sum += value;
    if (i >= width) sum -= values[i - width];
    return sum / Math.min(i + 1, width);
  });
}

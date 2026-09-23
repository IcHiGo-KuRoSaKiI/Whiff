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

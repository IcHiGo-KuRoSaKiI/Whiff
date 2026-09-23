/**
 * Pure-math single-layer perceptron: one knob (weight) per light plus a
 * bias. The lesson uses 16 lights (a 4x4 grid, row-major), but nothing
 * here depends on the grid shape beyond "inputs and knobs line up".
 *
 * This module has no rendering, DOM or simulation-engine dependencies. It
 * is the classic Rosenblatt perceptron: a linear threshold unit trained
 * with the online perceptron delta rule. Nothing here is clipped or
 * regularised beyond what the classic rule specifies.
 */

export interface Perceptron {
  weights: number[];
  bias: number;
  rate: number;
}

export interface Example {
  input: number[];
  target: 0 | 1;
  name: string;
}

export interface LearningStep {
  input: number[];
  target: 0 | 1;
  before: Perceptron;
  after: Perceptron;
  contributions: number[];
  sum: number;
  prediction: 0 | 1;
  error: number;
  deltas: number[];
  biasDelta: number;
}

/** Creates a fresh perceptron: `size` zero weights (16 by default), bias -0.5, learning rate 0.2. */
export function createPerceptron(size = 16): Perceptron {
  return {
    weights: new Array(size).fill(0),
    bias: -0.5,
    rate: 0.2,
  };
}

function validateModel(model: Perceptron): void {
  if (!Array.isArray(model.weights) || model.weights.length === 0) {
    throw new RangeError('Perceptron.weights must be a non-empty array');
  }
  for (let i = 0; i < model.weights.length; i++) {
    const w = model.weights[i];
    if (!Number.isFinite(w)) {
      throw new RangeError(`Perceptron.weights[${i}] must be a finite number, got ${w}`);
    }
  }
  if (!Number.isFinite(model.bias)) {
    throw new RangeError(`Perceptron.bias must be a finite number, got ${model.bias}`);
  }
  if (!Number.isFinite(model.rate) || model.rate <= 0 || model.rate > 1) {
    throw new RangeError(`Perceptron.rate must satisfy 0 < rate <= 1, got ${model.rate}`);
  }
}

function validateInput(input: number[], size: number): void {
  if (!Array.isArray(input) || input.length !== size) {
    throw new RangeError(`input must have exactly ${size} entries, one per knob`);
  }
  for (let i = 0; i < input.length; i++) {
    const v = input[i];
    if (!Number.isFinite(v) || v < 0 || v > 1) {
      throw new RangeError(`input[${i}] must be a finite number in [0, 1], got ${v}`);
    }
  }
}

function validateTarget(target: 0 | 1): void {
  if (target !== 0 && target !== 1) {
    throw new RangeError(`target must be 0 or 1, got ${target}`);
  }
}

export interface Prediction {
  contributions: number[];
  sum: number;
  prediction: 0 | 1;
}

/**
 * Runs the forward pass: per-pixel weight*input contributions, their sum
 * plus bias, and the thresholded prediction (sum >= 0 -> 1, else 0).
 */
export function predict(model: Perceptron, input: number[]): Prediction {
  validateModel(model);
  validateInput(input, model.weights.length);

  const contributions = model.weights.map((w, i) => w * input[i]);
  const sum = contributions.reduce((acc, c) => acc + c, 0) + model.bias;
  const prediction: 0 | 1 = sum >= 0 ? 1 : 0;

  return { contributions, sum, prediction };
}

/**
 * One classic perceptron update. Non-mutating: returns a new model inside
 * the returned LearningStep rather than modifying `model` in place.
 *
 * delta_i = rate * (target - prediction) * input_i
 * bias   += rate * (target - prediction)
 */
export function learn(model: Perceptron, input: number[], target: 0 | 1): LearningStep {
  validateModel(model);
  validateInput(input, model.weights.length);
  validateTarget(target);

  const before: Perceptron = {
    weights: [...model.weights],
    bias: model.bias,
    rate: model.rate,
  };

  const { contributions, sum, prediction } = predict(model, input);
  const error = target - prediction;

  const deltas = input.map((x) => model.rate * error * x);
  const biasDelta = model.rate * error;

  const after: Perceptron = {
    weights: model.weights.map((w, i) => w + deltas[i]),
    bias: model.bias + biasDelta,
    rate: model.rate,
  };

  return {
    input: [...input],
    target,
    before,
    after,
    contributions,
    sum,
    prediction,
    error,
    deltas,
    biasDelta,
  };
}

export interface EpochResult {
  model: Perceptron;
  mistakes: number;
  steps: LearningStep[];
}

/**
 * Runs one sequential online epoch over `examples`, applying `learn` after
 * each example and carrying the updated model into the next example.
 * Non-mutating with respect to the input `model`; returns the resulting
 * model, the number of misclassifications observed *before* each update,
 * and the full list of learning steps.
 */
export function trainEpoch(model: Perceptron, examples: Example[]): EpochResult {
  validateModel(model);

  let current = model;
  let mistakes = 0;
  const steps: LearningStep[] = [];

  for (const example of examples) {
    const step = learn(current, example.input, example.target);
    if (step.error !== 0) mistakes++;
    steps.push(step);
    current = step.after;
  }

  return { model: current, mistakes, steps };
}

export interface ConvergeResult {
  model: Perceptron;
  /** Mistakes made during each pass, in order. */
  history: number[];
  converged: boolean;
}

/**
 * Repeats online passes until one pass makes zero mistakes or `maxPasses`
 * is reached. For linearly separable data the perceptron convergence
 * theorem guarantees the zero-mistake pass eventually happens.
 */
export function trainUntilConverged(model: Perceptron, examples: Example[], maxPasses = 50): ConvergeResult {
  let current = model;
  const history: number[] = [];
  for (let pass = 0; pass < maxPasses; pass++) {
    const epoch = trainEpoch(current, examples);
    current = epoch.model;
    history.push(epoch.mistakes);
    if (epoch.mistakes === 0) return { model: current, history, converged: true };
  }
  return { model: current, history, converged: false };
}

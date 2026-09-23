import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPerceptron as createDefault,
  predict,
  learn,
  trainEpoch,
} from '../src/learning/perceptron.js';
import type { Perceptron, Example } from '../src/learning/perceptron.js';

// The rule doesn't care about grid size, so the worked examples below use a
// small 9-light (3x3) perceptron: centre light (index 4) lit means yes.
const createPerceptron = () => createDefault(9);
const EXAMPLES: Example[] = [
  { name: 'cross-center-lit', input: [0, 1, 0, 1, 1, 1, 0, 1, 0], target: 1 },
  { name: 'diagonal-x-center-lit', input: [1, 0, 1, 0, 1, 0, 1, 0, 1], target: 1 },
  { name: 'lone-center-lit', input: [0, 0, 0, 0, 1, 0, 0, 0, 0], target: 1 },
  { name: 'frame-center-dark', input: [1, 1, 1, 1, 0, 1, 1, 1, 1], target: 0 },
  { name: 'top-left-corner-center-dark', input: [1, 1, 0, 1, 0, 0, 0, 0, 0], target: 0 },
  { name: 'top-row-center-dark', input: [1, 1, 1, 0, 0, 0, 0, 0, 0], target: 0 },
];

test('createPerceptron (lesson default): sixteen zero knobs, one per light of the 4x4 board', () => {
  const model = createDefault();
  assert.deepEqual(model.weights, new Array(16).fill(0));
  assert.equal(model.bias, -0.5);
  assert.equal(model.rate, 0.2);
});

test('predict: input length must match the knob count', () => {
  assert.throws(() => predict(createDefault(), new Array(9).fill(0)), RangeError);
  assert.doesNotThrow(() => predict(createDefault(), new Array(16).fill(0)));
});

test('createPerceptron: nine zero weights, bias -0.5, rate 0.2', () => {
  const model = createPerceptron();
  assert.deepEqual(model.weights, [0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(model.bias, -0.5);
  assert.equal(model.rate, 0.2);
});

test('predict: worked example with exact contributions, sum and threshold', () => {
  const model: Perceptron = {
    weights: [0.1, 0, 0, 0, 0.5, 0, 0, 0, -0.2],
    bias: -0.3,
    rate: 0.2,
  };
  const input = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const result = predict(model, input);

  assert.deepEqual(result.contributions, [0.1, 0, 0, 0, 0.5, 0, 0, 0, -0.2]);
  // sum = 0.1 + 0.5 - 0.2 + bias(-0.3) = 0.1
  assert.ok(Math.abs(result.sum - 0.1) < 1e-12, `expected sum ~0.1, got ${result.sum}`);
  assert.equal(result.prediction, 1, 'sum >= 0 thresholds to 1');
});

test('predict: threshold is inclusive at exactly zero', () => {
  const model = createPerceptron();
  model.bias = 0;
  const input = new Array(9).fill(0);
  const result = predict(model, input);
  assert.equal(result.sum, 0);
  assert.equal(result.prediction, 1, 'sum === 0 must predict 1 (sum >= 0)');
});

test('learn: exact worked example including bias update', () => {
  const model = createPerceptron(); // weights all 0, bias -0.5, rate 0.2
  const input = [1, 0, 0, 0, 1, 0, 0, 0, 0];
  const step = learn(model, input, 1);

  // Forward pass: sum = 0*1 + 0*1 + bias(-0.5) = -0.5 -> prediction 0
  assert.equal(step.sum, -0.5);
  assert.equal(step.prediction, 0);
  // error = target(1) - prediction(0) = 1
  assert.equal(step.error, 1);
  // deltas = rate * error * input = 0.2 * 1 * input
  assert.deepEqual(step.deltas, [0.2, 0, 0, 0, 0.2, 0, 0, 0, 0]);
  assert.equal(step.biasDelta, 0.2);
  // after.weights = before.weights + deltas
  assert.deepEqual(step.after.weights, [0.2, 0, 0, 0, 0.2, 0, 0, 0, 0]);
  assert.ok(Math.abs(step.after.bias - (-0.3)) < 1e-12, `expected bias -0.3, got ${step.after.bias}`);
  assert.equal(step.after.rate, 0.2);
});

test('learn: only active (nonzero) pixels change weight; inactive pixels stay untouched', () => {
  const model = createPerceptron();
  const input = [0, 1, 0, 0, 1, 0, 0, 0, 0]; // pixels 1 and 4 active
  const step = learn(model, input, 1);

  for (let i = 0; i < 9; i++) {
    if (input[i] === 0) {
      assert.equal(step.deltas[i], 0, `pixel ${i} is inactive, delta must be 0`);
      assert.equal(step.after.weights[i], step.before.weights[i], `pixel ${i} weight must be unchanged`);
    } else {
      assert.notEqual(step.deltas[i], 0, `pixel ${i} is active, delta must be nonzero`);
    }
  }
});

test('learn: correct prediction produces no change to weights or bias', () => {
  const model: Perceptron = {
    weights: [0, 0, 0, 0, 0.4, 0, 0, 0, 0],
    bias: -0.3,
    rate: 0.2,
  };
  // Lone center lit -> sum = 0.4 - 0.3 = 0.1 >= 0 -> prediction 1, matches target 1
  const input = [0, 0, 0, 0, 1, 0, 0, 0, 0];
  const step = learn(model, input, 1);

  assert.equal(step.error, 0);
  assert.deepEqual(step.deltas, new Array(9).fill(0));
  assert.equal(step.biasDelta, 0);
  assert.deepEqual(step.after.weights, model.weights);
  assert.equal(step.after.bias, model.bias);
});

test('learn: does not mutate the model passed in', () => {
  const model = createPerceptron();
  const weightsSnapshot = [...model.weights];
  const biasSnapshot = model.bias;
  const input = [1, 1, 1, 1, 1, 1, 1, 1, 1];

  learn(model, input, 1);

  assert.deepEqual(model.weights, weightsSnapshot, 'original weights array must be untouched');
  assert.equal(model.bias, biasSnapshot, 'original bias must be untouched');
});

test('learn: step.before matches the model passed in (as a snapshot, not a live reference)', () => {
  const model = createPerceptron();
  const input = [1, 0, 0, 0, 0, 0, 0, 0, 0];
  const step = learn(model, input, 1);

  assert.deepEqual(step.before.weights, model.weights);
  assert.equal(step.before.bias, model.bias);
  assert.notEqual(step.before.weights, model.weights, 'before.weights must be a copy, not the same array');
});

test('trainEpoch: does not mutate the model passed in, returns new model + steps', () => {
  const model = createPerceptron();
  const weightsSnapshot = [...model.weights];
  const result = trainEpoch(model, EXAMPLES);

  assert.deepEqual(model.weights, weightsSnapshot, 'input model must remain untouched');
  assert.equal(model.bias, -0.5, 'input model bias must remain untouched');
  assert.equal(result.steps.length, EXAMPLES.length);
  assert.notEqual(result.model, model);
});

test('trainEpoch: sequential online updates carry across examples within the epoch', () => {
  const model = createPerceptron();
  const result = trainEpoch(model, EXAMPLES);

  // Each step's `before` must equal the previous step's `after`.
  for (let i = 1; i < result.steps.length; i++) {
    assert.deepEqual(result.steps[i].before, result.steps[i - 1].after);
  }
  // The final returned model must equal the last step's after-state.
  assert.deepEqual(result.model, result.steps[result.steps.length - 1].after);
});

test('EXAMPLES: exactly six named, deterministic 3x3 center-pixel-lit patterns', () => {
  assert.equal(EXAMPLES.length, 6);
  const names = new Set(EXAMPLES.map((e) => e.name));
  assert.equal(names.size, 6, 'example names must be unique');

  for (const example of EXAMPLES) {
    assert.equal(example.input.length, 9);
    for (const v of example.input) assert.ok(v === 0 || v === 1);
    // The dataset is defined so the center pixel (index 4) determines the label.
    assert.equal(example.input[4], example.target, `${example.name}: center pixel must match target`);
  }

  const litCount = EXAMPLES.filter((e) => e.target === 1).length;
  const darkCount = EXAMPLES.filter((e) => e.target === 0).length;
  assert.equal(litCount, 3, 'expected 3 center-lit examples');
  assert.equal(darkCount, 3, 'expected 3 center-dark examples');
});

test('convergence: perceptron reaches zero mistakes on EXAMPLES within 100 epochs', () => {
  let model = createPerceptron();
  let converged = false;
  let epochsUsed = 0;

  for (let epoch = 1; epoch <= 100; epoch++) {
    const result = trainEpoch(model, EXAMPLES);
    model = result.model;
    epochsUsed = epoch;
    if (result.mistakes === 0) {
      converged = true;
      break;
    }
  }

  assert.ok(converged, `perceptron failed to converge within 100 epochs (used ${epochsUsed})`);

  for (const example of EXAMPLES) {
    const result = predict(model, example.input);
    assert.equal(result.prediction, example.target, `misclassified ${example.name} after convergence`);
  }
});

test('held-out probe: converged model generalises to unseen center-lit/dark grids', () => {
  let model = createPerceptron();
  for (let epoch = 1; epoch <= 100; epoch++) {
    const result = trainEpoch(model, EXAMPLES);
    model = result.model;
    if (result.mistakes === 0) break;
  }

  const heldOutLit = [1, 1, 0, 0, 1, 0, 1, 0, 0]; // center lit, novel surround
  const heldOutDark = [0, 0, 1, 1, 0, 0, 1, 1, 0]; // center dark, novel surround

  assert.equal(predict(model, heldOutLit).prediction, 1);
  assert.equal(predict(model, heldOutDark).prediction, 0);
});

// --- Validation -------------------------------------------------------------

test('predict: throws RangeError on wrong-length input', () => {
  const model = createPerceptron();
  assert.throws(() => predict(model, [1, 0, 0]), RangeError);
});

test('predict: throws RangeError on out-of-range input values', () => {
  const model = createPerceptron();
  const input = new Array(9).fill(0);
  input[0] = 1.5;
  assert.throws(() => predict(model, input), RangeError);
  input[0] = -0.1;
  assert.throws(() => predict(model, input), RangeError);
});

test('predict: throws RangeError on non-finite input values', () => {
  const model = createPerceptron();
  const input = new Array(9).fill(0);
  input[3] = Number.NaN;
  assert.throws(() => predict(model, input), RangeError);
  input[3] = Number.POSITIVE_INFINITY;
  assert.throws(() => predict(model, input), RangeError);
});

test('predict: throws RangeError on malformed model (wrong weight count, non-finite bias/rate)', () => {
  const input = new Array(9).fill(0);
  assert.throws(() => predict({ weights: new Array(8).fill(0), bias: 0, rate: 0.2 }, input), RangeError);
  assert.throws(() => predict({ weights: [], bias: 0, rate: 0.2 }, []), RangeError);
  assert.throws(() => predict({ weights: new Array(9).fill(0), bias: Number.NaN, rate: 0.2 }, input), RangeError);
  assert.throws(() => predict({ weights: new Array(9).fill(0), bias: 0, rate: 0 }, input), RangeError);
  assert.throws(() => predict({ weights: new Array(9).fill(0), bias: 0, rate: 1.5 }, input), RangeError);
  assert.throws(() => predict({ weights: new Array(9).fill(0), bias: 0, rate: -0.1 }, input), RangeError);
});

test('predict: rate boundary 1 is valid (rate > 0 and <= 1)', () => {
  const input = new Array(9).fill(0);
  assert.doesNotThrow(() => predict({ weights: new Array(9).fill(0), bias: 0, rate: 1 }, input));
});

test('learn: throws RangeError on invalid target', () => {
  const model = createPerceptron();
  const input = new Array(9).fill(0);
  // @ts-expect-error intentional invalid target for validation test
  assert.throws(() => learn(model, input, 2), RangeError);
  // @ts-expect-error intentional invalid target for validation test
  assert.throws(() => learn(model, input, -1), RangeError);
});

test('learn: throws RangeError on malformed model or input, propagated from predict', () => {
  const badModel = { weights: new Array(9).fill(0), bias: 0, rate: 0 };
  assert.throws(() => learn(badModel, new Array(9).fill(0), 1), RangeError);

  const model = createPerceptron();
  assert.throws(() => learn(model, [1, 0], 1), RangeError);
});

test('trainEpoch: throws RangeError when given a malformed model up front', () => {
  const badModel = { weights: new Array(9).fill(0), bias: 0, rate: 0 };
  assert.throws(() => trainEpoch(badModel, EXAMPLES), RangeError);
});

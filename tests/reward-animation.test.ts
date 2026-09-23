import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPolicy, recordJudgedStep } from '../src/learning/reinforce.js';

test('recordJudgedStep captures the guess, judge result, and only-lit knob movement shown by auto-play', () => {
  const input = [1, 0, 1, 0];
  const step = recordJudgedStep(createPolicy(0.5, input.length), input, 1, () => 0.75);

  assert.equal(step.guess, 0);
  assert.equal(step.truth, 1);
  assert.equal(step.right, false);
  assert.equal(step.reward, -1);
  assert.equal(step.confidence, 0.5);
  assert.equal(step.certainty, 0.5);
  assert.equal(step.nudge, 0.25);
  assert.equal(step.nudgeSize, 'medium');
  assert.deepEqual(step.update.deltas, [0.25, 0, 0.25, 0]);
  assert.deepEqual(step.update.before, createPolicy(0.5, input.length));
});

test('recordJudgedStep calls a confident correct update tiny', () => {
  const policy = { weights: [6, 0], bias: 2, rate: 0.5 };
  const step = recordJudgedStep(policy, [1, 0], 1, () => 0.2);

  assert.equal(step.guess, 1);
  assert.equal(step.right, true);
  assert.equal(step.nudgeSize, 'tiny');
  assert.ok(step.nudge < 0.001);
  assert.equal(step.update.deltas[1], 0);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPerceptron, predict, learn, trainUntilConverged } from '../src/learning/perceptron.js';
import { SHAPES, hamming, isShape, detectionSet, scoreDetector, detectionStream, makeRng } from '../src/learning/shapes.js';
import { createPrototypes, compete, learnCompetitive, unlabelledStream, HIDDEN_SHAPES } from '../src/learning/competitive.js';
import { createPolicy, confidence, sampleGuess, learnFromReward } from '../src/learning/reinforce.js';

// ---------- shapes / supervised detection ----------

test('shapes: every pair differs in at least 3 lights', () => {
  for (const a of SHAPES) for (const b of SHAPES) if (a !== b) assert.ok(hamming(a.pixels, b.pixels) >= 3, `${a.id}/${b.id}`);
});

test('detection sets agree with the ground-truth rule and contain 10 positives', () => {
  for (const shape of SHAPES) {
    const set = detectionSet(shape);
    for (const ex of set) assert.equal(ex.target, isShape(ex.input, shape));
    assert.equal(set.filter((e) => e.target === 1).length, 10);
    assert.equal(new Set(set.map((e) => e.name)).size, set.length, 'no duplicates');
  }
});

test('the perceptron reaches a zero-mistake pass within 50 passes for every shape', () => {
  for (const shape of SHAPES) {
    const r = trainUntilConverged(createPerceptron(), detectionSet(shape), 50);
    assert.ok(r.converged, `${shape.id} did not converge: ${r.history.join(',')}`);
    assert.equal(r.history.at(-1), 0);
    for (const ex of detectionSet(shape)) assert.equal(predict(r.model, ex.input).prediction, ex.target);
  }
});

test('512-pattern score after convergence: all seen patterns right, unseen measured', () => {
  for (const shape of SHAPES) {
    const set = detectionSet(shape);
    const { model } = trainUntilConverged(createPerceptron(), set, 50);
    const s = scoreDetector((x) => predict(model, x).prediction, shape, set);
    assert.equal(s.seenCorrect, s.seenTotal);
    assert.equal(s.shapeTotal, 10);
    assert.equal(s.otherTotal, 502);
    assert.equal(s.found, 10, `${shape.id} missed a near-copy`);
    // Floor pinned from measured values (0.865–0.991); unseen patterns are never trained on.
    assert.ok(s.balanced >= 0.85, `${shape.id} balanced ${s.balanced}`);
  }
});

test('scoreDetector: "always no" scores 50% balanced, not 98%', () => {
  const s = scoreDetector(() => 0, SHAPES[0]);
  assert.equal(s.balanced, 0.5);
});

// ---------- unsupervised competitive learning ----------

test('competitive: only the winner moves, toward the pattern', () => {
  const protos = createPrototypes(3);
  const x = SHAPES[0].pixels;
  const step = learnCompetitive(protos, x);
  step.after.weights.forEach((w, k) => {
    if (k === step.winner) w.forEach((wi, i) => assert.ok(Math.abs(x[i] - wi) < Math.abs(x[i] - protos.weights[k][i])));
    else assert.deepEqual(w, protos.weights[k]);
  });
  assert.deepEqual(protos, createPrototypes(3), 'input prototypes are not mutated');
});

test('competitive: the stream yields bare 9-light patterns, no labels', () => {
  const next = unlabelledStream(1);
  for (let i = 0; i < 50; i++) {
    const p = next();
    assert.ok(Array.isArray(p) && p.length === 9 && p.every((v) => v === 0 || v === 1));
  }
});

test('competitive: after 300 unlabelled patterns the three neurons settle on three different hidden shapes', () => {
  for (let seed = 1; seed <= 20; seed++) {
    let protos = createPrototypes(seed);
    const next = unlabelledStream(seed * 31);
    for (let i = 0; i < 300; i++) protos = learnCompetitive(protos, next()).after;
    const owners = HIDDEN_SHAPES.map((s) => compete(protos, s.pixels).winner);
    assert.equal(new Set(owners).size, 3, `seed ${seed}: shapes collapsed onto ${owners}`);
  }
});

// ---------- reward learning ----------

test('reinforce: an untrained policy is a coin flip', () => {
  assert.equal(confidence(createPolicy(), SHAPES[0].pixels), 0.5);
});

test('reinforce: zero reward changes nothing', () => {
  const p = createPolicy();
  const step = learnFromReward(p, SHAPES[1].pixels, 1, 0);
  assert.deepEqual(step.after.weights, p.weights);
  assert.equal(step.after.bias, p.bias);
});

test('reinforce: a thumbs-up makes the same guess more likely; a thumbs-down less likely', () => {
  const x = SHAPES[2].pixels;
  for (const guess of [0, 1] as const) {
    const p = createPolicy();
    const prob = (pol: typeof p) => (guess ? confidence(pol, x) : 1 - confidence(pol, x));
    assert.ok(prob(learnFromReward(p, x, guess, 1).after) > prob(p));
    assert.ok(prob(learnFromReward(p, x, guess, -1).after) < prob(p));
  }
});

function rewardVsSupervised(shape = SHAPES[0], seed = 11, trials = 1500) {
  const next = detectionStream(shape, seed);
  const rng = makeRng(seed + 1);
  let policy = createPolicy();
  let percep = createPerceptron();
  const score = () => ({
    reward: scoreDetector((x) => (confidence(policy, x) >= 0.5 ? 1 : 0), shape).balanced,
    supervised: scoreDetector((x) => predict(percep, x).prediction, shape).balanced,
  });
  let rewardAt90 = -1, supervisedAt90 = -1;
  for (let t = 1; t <= trials; t++) {
    const x = next();
    const truth = isShape(x, shape);
    const guess = sampleGuess(policy, x, rng);
    policy = learnFromReward(policy, x, guess, guess === truth ? 1 : -1).after;
    percep = learn(percep, x, truth).after;
    if (t % 10 === 0) {
      const s = score();
      if (rewardAt90 < 0 && s.reward >= 0.9) rewardAt90 = t;
      if (supervisedAt90 < 0 && s.supervised >= 0.9) supervisedAt90 = t;
      if (rewardAt90 > 0 && supervisedAt90 > 0) break;
    }
  }
  return { ...score(), rewardAt90, supervisedAt90 };
}

test('reinforce: auto-rewarded and told-the-answer training both reach 90% balanced within 1500 trials', () => {
  // Measured, not assumed: with only yes/no, a thumbs-down all but reveals the
  // answer, so neither learner is reliably faster (it varies by shape/seed).
  for (const shape of SHAPES) {
    const r = rewardVsSupervised(shape);
    assert.ok(r.rewardAt90 > 0 && r.supervisedAt90 > 0, `${shape.id}: ${JSON.stringify(r)}`);
  }
});

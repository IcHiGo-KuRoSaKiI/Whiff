import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPerceptron, predict, learn, trainEpoch, trainUntilConverged } from '../src/learning/perceptron.js';
import {
  SHAPES, SIZE, PATTERN_COUNT, hamming, isShape, detectionSet, scoreDetector, scoreLinear, detectionStream, makeRng,
  linearDecisions, allPatterns, toMask, L_SPOTS, J_SPOTS, T_SPOTS, PROOF, isAnyL, slideSet, anyLTruthAll, scoreDecisions,
} from '../src/learning/shapes.js';
import { trainStack, stackDecisions, stackVotes } from '../src/learning/stack.js';
import { createNotchBoard, PAIRS, pairById, pairSet, autoTunePlan, nameOf, slideFilter, FILTER_FIRES_AT, knobsTurned } from '../src/learning/notch.js';
import { createPrototypes, compete, learnCompetitive, unlabelledStream, revealedStream, carving, HIDDEN_SHAPES } from '../src/learning/competitive.js';
import { fitProjection, project } from '../src/learning/projection.js';
import { createPolicy, confidence, sampleGuess, rollGuess, learnFromReward, learnFromBatch, movingAverage, type Policy } from '../src/learning/reinforce.js';

// ---------- shapes / supervised detection ----------

test('shapes: 4x4, and every pair differs in at least 3 lights', () => {
  for (const a of SHAPES) {
    assert.equal(a.pixels.length, SIZE);
    for (const b of SHAPES) if (a !== b) assert.ok(hamming(a.pixels, b.pixels) >= 3, `${a.id}/${b.id}`);
  }
});

test('detection sets agree with the ground-truth rule and contain 17 positives', () => {
  for (const shape of SHAPES) {
    const set = detectionSet(shape);
    for (const ex of set) assert.equal(ex.target, isShape(ex.input, shape));
    assert.equal(set.filter((e) => e.target === 1).length, 17);
    assert.equal(new Set(set.map((e) => e.name)).size, set.length, 'no duplicates');
  }
});

test('fast linear scoring matches predict() on every one of the 65,536 patterns', () => {
  const { model } = trainUntilConverged(createPerceptron(), detectionSet(SHAPES[2]), 50);
  const fast = linearDecisions(model.weights, model.bias);
  const all = allPatterns();
  assert.equal(all.length, PATTERN_COUNT);
  for (let n = 0; n < PATTERN_COUNT; n++) assert.equal(fast[n], predict(model, all[n]).prediction, `mask ${n}`);
  const policy = createPolicy();
  policy.weights = model.weights.map((w) => -w);
  policy.bias = 0.3;
  const fastP = linearDecisions(policy.weights, policy.bias, true);
  for (let n = 0; n < PATTERN_COUNT; n += 7) assert.equal(fastP[n], confidence(policy, all[n]) >= 0.5 ? 1 : 0);
  assert.equal(toMask(all[12345]), 12345);
});

test('the perceptron reaches a zero-mistake pass within 50 passes for every shape', () => {
  for (const shape of SHAPES) {
    const r = trainUntilConverged(createPerceptron(), detectionSet(shape), 50);
    assert.ok(r.converged, `${shape.id} did not converge: ${r.history.join(',')}`);
    for (const ex of detectionSet(shape)) assert.equal(predict(r.model, ex.input).prediction, ex.target);
  }
});

test('65,536-pattern score after convergence: all seen right, every near-copy caught, unseen measured', () => {
  for (const shape of SHAPES) {
    const set = detectionSet(shape);
    const { model } = trainUntilConverged(createPerceptron(), set, 50);
    const s = scoreLinear(model.weights, model.bias, shape, set);
    assert.equal(s.seenCorrect, s.seenTotal);
    assert.equal(s.shapeTotal, 17);
    assert.equal(s.otherTotal, PATTERN_COUNT - 17);
    assert.equal(s.found, 17, `${shape.id} missed a near-copy`);
    // Floor pinned from measured values (0.931–1.000); unseen patterns are never trained on.
    assert.ok(s.balanced >= 0.92, `${shape.id} balanced ${s.balanced}`);
  }
});

test('scoreDetector: "always no" scores 50% balanced, not 99.97%', () => {
  assert.equal(scoreDetector(() => 0, SHAPES[0]).balanced, 0.5);
});

// ---------- slide the L: one board can't, stacked boards can ----------

test('the L fits in six spots; reverse L in six; T in four', () => {
  assert.equal(L_SPOTS.length, 6);
  assert.equal(J_SPOTS.length, 6);
  assert.equal(T_SPOTS.length, 4);
  assert.deepEqual(L_SPOTS[0], SHAPES[0].pixels, 'spot 0 is the home L');
});

test('proof four: YES1 + YES2 light exactly the same lights as NO1 + NO2, so scores always tie', () => {
  const sum = (a: number[], b: number[]) => a.map((v, i) => v + b[i]);
  assert.deepEqual(sum(PROOF.yes[0], PROOF.yes[1]), sum(PROOF.no[0], PROOF.no[1]));
  PROOF.yes.forEach((p) => assert.equal(isAnyL(p), 1));
  PROOF.no.forEach((p) => assert.equal(isAnyL(p), 0));
  const rng = makeRng(99);
  for (let trial = 0; trial < 200; trial++) {
    const model = { weights: Array.from({ length: SIZE }, () => rng() * 4 - 2), bias: rng() * 4 - 2, rate: 0.2 };
    const s = (p: number[]) => predict(model, p).sum;
    assert.ok(Math.abs(s(PROOF.yes[0]) + s(PROOF.yes[1]) - s(PROOF.no[0]) - s(PROOF.no[1])) < 1e-9);
    const bothYes = s(PROOF.yes[0]) >= 0 && s(PROOF.yes[1]) >= 0;
    if (bothYes) assert.ok(s(PROOF.no[0]) >= 0 || s(PROOF.no[1]) >= 0, 'a NO must clear the line too');
  }
});

test('slide set: six L yeses, contains the proof four, and one board never gets a clean round in 50', () => {
  const set = slideSet();
  assert.equal(set.filter((e) => e.target === 1).length, 6);
  for (const p of [...PROOF.yes, ...PROOF.no]) assert.ok(set.some((e) => e.name === p.join('')));
  const r = trainUntilConverged(createPerceptron(), set, 50);
  assert.equal(r.converged, false);
  assert.ok(Math.min(...r.history) > 0);
});

test('stacked boards: every board converges, the OR gets all practice right and finds all six L spots', () => {
  const set = slideSet();
  const stack = trainStack(set);
  stack.boards.forEach((b, k) => assert.ok(b.converged, `board ${k}: ${b.history.join(',')}`));
  for (const e of set) assert.equal(stackVotes(stack, e.input).some(Boolean) ? 1 : 0, e.target);
  L_SPOTS.forEach((spot, k) => assert.deepEqual(stackVotes(stack, spot).map((v, i) => (v ? i : -1)).filter((i) => i >= 0), [k]));
  const s = scoreDecisions(stackDecisions(stack), anyLTruthAll(), set);
  assert.equal(s.found, 6);
  // Measured 88.6% (26-pattern practice set); floor pinned just under it.
  assert.ok(s.balanced >= 0.85, `stack balanced ${s.balanced}`);
});

test('more practice tightens the stack: 58 practice patterns instead of 26 reach 97%+ on all 65,536', () => {
  const big = slideSet(5, 40);
  const s = scoreDecisions(stackDecisions(trainStack(big)), anyLTruthAll(), big);
  assert.equal(s.found, 6);
  assert.ok(s.balanced >= 0.97, `measured ${s.balanced}`);
});

test('one board on "L anywhere" stays below the stack on all 65,536 patterns', () => {
  const set = slideSet();
  const one = trainUntilConverged(createPerceptron(), set, 50).model;
  const single = scoreDecisions(linearDecisions(one.weights, one.bias), anyLTruthAll(), set);
  const stacked = scoreDecisions(stackDecisions(trainStack(set)), anyLTruthAll(), set);
  assert.ok(single.seenCorrect < single.seenTotal);
  assert.ok(single.balanced < stacked.balanced, `${single.balanced} vs ${stacked.balanced}`);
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

test('competitive: the stream yields bare 16-light patterns, no labels', () => {
  const next = unlabelledStream(1);
  for (let i = 0; i < 50; i++) {
    const p = next();
    assert.ok(Array.isArray(p) && p.length === SIZE && p.every((v) => v === 0 || v === 1));
  }
});

test('competitive: hidden shapes are far apart, and after 300 patterns the three neurons own three different ones', () => {
  for (const a of HIDDEN_SHAPES) for (const b of HIDDEN_SHAPES) if (a !== b) assert.ok(hamming(a.pixels, b.pixels) >= 5);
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

test('movingAverage smooths a noisy score while preserving every plotted point', () => {
  assert.deepEqual(movingAverage([1, 0, 1, 0], 2), [1, 0.5, 0.5, 0.5]);
  assert.deepEqual(movingAverage([0.4, 0.8], 1), [0.4, 0.8]);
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

test('reinforce: auto-rewarded and told-the-answer training both reach 90% balanced within 1500 trials', () => {
  // Measured, not assumed: with only yes/no, a thumbs-down all but reveals
  // the answer, so neither learner is reliably faster (it varies by shape).
  for (const shape of SHAPES) {
    const next = detectionStream(shape, 11);
    const rng = makeRng(12);
    let policy = createPolicy();
    let percep = createPerceptron();
    let rewardAt90 = -1, toldAt90 = -1;
    for (let t = 1; t <= 1500 && (rewardAt90 < 0 || toldAt90 < 0); t++) {
      const x = next();
      const truth = isShape(x, shape);
      const guess = sampleGuess(policy, x, rng);
      policy = learnFromReward(policy, x, guess, guess === truth ? 1 : -1).after;
      percep = learn(percep, x, truth).after;
      if (t % 10) continue;
      if (rewardAt90 < 0 && scoreLinear(policy.weights, policy.bias, shape, [], true).balanced >= 0.9) rewardAt90 = t;
      if (toldAt90 < 0 && scoreLinear(percep.weights, percep.bias, shape).balanced >= 0.9) toldAt90 = t;
    }
    assert.ok(rewardAt90 > 0 && toldAt90 > 0, `${shape.id}: reward ${rewardAt90}, told ${toldAt90}`);
  }
});

test('trainEpoch counts mistakes before each fix (sanity for the mistakes chart)', () => {
  const r = trainEpoch(createPerceptron(), detectionSet(SHAPES[0]));
  assert.ok(r.mistakes > 0 && r.mistakes <= detectionSet(SHAPES[0]).length);
});

// ---------- tab 2 visuals: the map and the carving ----------

test('map: PCA fit is deterministic and puts the three hidden shapes far apart, grey mush near the middle', () => {
  const sample = () => { const next = unlabelledStream(4242); return Array.from({ length: 400 }, () => next()); };
  const a = fitProjection(sample()), b = fitProjection(sample());
  assert.deepEqual(a, b);
  const pts = HIDDEN_SHAPES.map((h) => project(a, h.pixels));
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    assert.ok(Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) > 1.5, `shapes ${i} and ${j} overlap on the map`);
  }
  const grey = project(a, new Array(SIZE).fill(0.5));
  assert.ok(Math.hypot(grey[0], grey[1]) < 0.4, 'grey starting point should sit near the centre');
});

test('revealed stream yields exactly the unlabelled stream patterns, plus the hidden shape index', () => {
  const plain = unlabelledStream(93), revealed = revealedStream(93);
  for (let i = 0; i < 200; i++) {
    const r = revealed();
    assert.deepEqual(r.pattern, plain());
    assert.ok(r.hidden >= 0 && r.hidden < HIDDEN_SHAPES.length);
    assert.ok(hamming(r.pattern, HIDDEN_SHAPES[r.hidden].pixels) <= 2);
  }
});

function carve(neurons: number, seed: number, steps = 150) {
  let p = createPrototypes(seed, neurons);
  const next = revealedStream(seed * 31);
  const owners: number[] = [], hidden: number[] = [];
  for (let i = 0; i < steps; i++) {
    const x = next();
    const r = learnCompetitive(p, x.pattern);
    p = r.after;
    owners.push(r.winner);
    hidden.push(x.hidden);
  }
  return carving(owners, hidden, neurons);
}

test('carving: the page default (3 neurons, start 3) finds all three groups cleanly', () => {
  const c = carve(3, 3);
  assert.deepEqual([c.dead, c.merged, c.split], [[], [], []]);
  assert.equal(c.agreement, 1);
});

test('carving: it can get stuck. 2 neurons always merge; 5 always leave dead neurons; other 3-neuron starts go wrong', () => {
  for (const seed of [3, 4, 5, 6, 7]) {
    assert.equal(carve(2, seed).merged.length, 1, `2 neurons, start ${seed}`);
    assert.ok(carve(5, seed).dead.length >= 2, `5 neurons, start ${seed}`);
  }
  const troubled = [4, 5, 6, 7].filter((seed) => { const c = carve(3, seed); return c.dead.length + c.merged.length + c.split.length > 0; });
  assert.ok(troubled.length >= 3, `expected most other starts to have a problem, got ${troubled}`);
});

// ---------- tab 3 visuals: the dice and credit assignment ----------

test('rollGuess uses the same single draw as sampleGuess, and the roll decides the guess', () => {
  const policy: Policy = { weights: Array.from({ length: SIZE }, (_, i) => (i % 3) - 1), bias: 0.2, rate: 0.5 };
  const x = SHAPES[0].pixels;
  const r1 = makeRng(5), r2 = makeRng(5);
  for (let i = 0; i < 100; i++) {
    const rolled = rollGuess(policy, x, r1);
    assert.equal(rolled.guess, sampleGuess(policy, x, r2));
    assert.equal(rolled.guess, rolled.roll < rolled.confidence ? 1 : 0);
  }
});

function blameRun(shapeIdx: number, seed: number, batch: number, trials = 3000) {
  const shape = SHAPES[shapeIdx];
  let policy = createPolicy();
  const rng = makeRng(seed), next = detectionStream(shape, seed);
  for (let t = 0; t < trials; t += batch) {
    if (batch === 1) {
      const x = next(), g = sampleGuess(policy, x, rng);
      policy = learnFromReward(policy, x, g, g === isShape(x, shape) ? 1 : -1).after;
    } else {
      const items = Array.from({ length: batch }, () => { const x = next(); return { input: x, guess: sampleGuess(policy, x, rng) }; });
      policy = learnFromBatch(policy, items, items.every((e) => e.guess === isShape(e.input, shape)) ? 1 : -1);
    }
  }
  return scoreLinear(policy.weights, policy.bias, shape, [], true).balanced;
}

test('learnFromBatch with a batch of one is exactly learnFromReward', () => {
  const policy: Policy = { weights: Array.from({ length: SIZE }, (_, i) => Math.sin(i)), bias: -0.1, rate: 0.5 };
  const x = SHAPES[3].pixels;
  for (const [g, r] of [[1, 1], [0, 1], [1, -1], [0, -1]] as const) {
    assert.deepEqual(learnFromBatch(policy, [{ input: x, guess: g }], r), learnFromReward(policy, x, g, r).after);
  }
});

test('credit assignment: one thumb per guess always learns; one thumb per five guesses often gets stuck at ~50%', () => {
  const runs = [0, 2, 3].flatMap((sh) => [17, 18, 19].map((seed) => ({ sh, seed })));
  for (const { sh, seed } of runs) assert.ok(blameRun(sh, seed, 1) > 0.97, `per-guess ${SHAPES[sh].id}/${seed}`);
  const stuck = runs.filter(({ sh, seed }) => blameRun(sh, seed, 5) < 0.55);
  assert.ok(stuck.length >= 5, `expected most one-thumb-per-five runs stuck, got ${stuck.length}/9`);
});

// ---- the notch board: integer knobs, auto-tune pairs, the CNN filter ----

test('notch board: a fresh board says NO to every one of the 65,536 patterns (needle −1)', () => {
  const m = createNotchBoard();
  const d = linearDecisions(m.weights, m.bias);
  assert.equal(d.reduce((a, b) => a + b, 0), 0);
  assert.equal(predict(m, allPatterns()[0]).sum, -1);
});

test('notch board: teaching turns each lit knob and the bias exactly one notch; right answers turn nothing', () => {
  const m = createNotchBoard();
  const p = pairById('j').yes[0];
  const s = learn(m, p, 1);
  s.after.weights.forEach((w, i) => assert.equal(w, p[i] ? 1 : 0));
  assert.equal(s.after.bias, 0);
  assert.equal(knobsTurned(s.before, s.after), p.filter(Boolean).length + 1);
  const again = learn(s.after, p, 1);
  assert.equal(again.error, 0);
  assert.equal(knobsTurned(again.before, again.after), 0);
});

test('pairs: shape and mirror at every spot, never the same pattern', () => {
  const counts = PAIRS.map((p) => [p.id, p.yes.length, p.no.length]);
  assert.deepEqual(counts, [['j', 2, 2], ['t', 4, 4], ['l', 6, 6]]);
  for (const p of PAIRS) {
    const yes = new Set(p.yes.map((x) => x.join('')));
    assert.ok(p.no.every((x) => !yes.has(x.join(''))));
    assert.equal(pairSet(p).length, p.yes.length + p.no.length);
  }
  assert.equal(nameOf(pairById('j'), pairById('j').yes[1]), 'a J (spot 2)');
  assert.equal(nameOf(pairById('t'), pairById('t').no[0]), 'an upside-down T (spot 1)');
  assert.equal(nameOf(pairById('l'), new Array(16).fill(0)), null);
});

test('auto-tune: every pair learns cleanly, with the measured rounds and knob turns', () => {
  const measured = PAIRS.map((p) => { const t = autoTunePlan(p); return [p.id, t.converged, t.rounds, t.mistakes, t.turns]; });
  // Measured once, pinned here so the page copy can't drift from the math.
  assert.deepEqual(measured, [['j', true, 2, 4, 32], ['t', true, 2, 8, 48], ['l', true, 12, 76, 380]]);
  for (const p of PAIRS) {
    const t = autoTunePlan(p);
    for (const e of pairSet(p)) assert.equal(predict(t.final, e.input).prediction, e.target);
    assert.ok(t.final.weights.every(Number.isInteger) && Number.isInteger(t.final.bias));
    assert.ok(t.steps.every((s) => Number.isInteger(s.needle)));
  }
});

test('CNN in miniature: one 3×2 L filter slid over the board finds the L at any of its six spots, and nowhere on a backwards L', () => {
  L_SPOTS.forEach((p, k) => {
    const scores = slideFilter(p);
    assert.equal(scores.filter((s) => s >= FILTER_FIRES_AT).length, 1);
    assert.equal(scores.findIndex((s) => s >= FILTER_FIRES_AT), k);
  });
  for (const p of J_SPOTS) assert.ok(slideFilter(p).every((s) => s < FILTER_FIRES_AT));
  const extra = [...L_SPOTS[0]]; extra[15] = 1;
  assert.ok(slideFilter(extra).some((s) => s >= FILTER_FIRES_AT), 'a stray light far away does not hide the L');
});

test('notch boards on "L anywhere": one board never gets clean; six stacked boards do (measured numbers)', () => {
  const set = slideSet();
  const one = trainUntilConverged(createNotchBoard(), set, 50);
  assert.equal(one.converged, false);
  assert.equal(set.filter((e) => predict(one.model, e.input).prediction === e.target).length, 20);
  const oneS = scoreDecisions(linearDecisions(one.model.weights, one.model.bias), anyLTruthAll(), set);
  const stack = trainStack(set, 50, createNotchBoard);
  assert.deepEqual(stack.boards.map((b) => b.history.length), [3, 4, 5, 2, 2, 4]);
  const six = scoreDecisions(stackDecisions(stack), anyLTruthAll(), set);
  assert.equal(six.seenCorrect, set.length);
  assert.equal(six.found, 6);
  // Measured: six boards 88.25% balanced, one board 73.15%.
  assert.ok(six.balanced >= 0.88 && six.balanced < 0.885, `stack ${six.balanced}`);
  assert.ok(oneS.balanced >= 0.73 && oneS.balanced < 0.735, `one ${oneS.balanced}`);
  const big = slideSet(5, 40);
  const bigS = scoreDecisions(stackDecisions(trainStack(big, 50, createNotchBoard)), anyLTruthAll(), big);
  assert.ok(bigS.balanced >= 0.99, `58-pattern stack ${bigS.balanced}`);
});

test('reward: after one Play (40 thumbs) the knobs name the judge\'s secret, except the Frame, which gives up', async () => {
  const { rankCandidates, recordJudgedStep } = await import('../src/learning/reinforce.js');
  for (const secret of SHAPES) {
    let policy = createPolicy();
    const rng = makeRng(17);
    const stream = detectionStream(secret, 17);
    assert.equal(new Set(rankCandidates(policy, SHAPES).map((r) => r.confidence)).size, 1, 'untrained: every shape is a coin flip');
    for (let t = 0; t < 40; t++) {
      const x = stream();
      policy = recordJudgedStep(policy, x, isShape(x, secret), rng).update.after;
    }
    const top = rankCandidates(policy, SHAPES)[0];
    if (secret.id === 'frame') assert.ok(top.confidence < 0.5, 'frame: says NO to everything, so the page calls it stuck');
    else assert.equal(top.item.id, secret.id, secret.id);
  }
});

test('auto-tune extras: broken and stray-light NOs, and the limit of one board', async () => {
  const { hasExtras } = await import('../src/learning/notch.js');
  const j = pairById('j');
  assert.equal(pairSet(j).length, 4);
  assert.equal(pairSet(j, { missing: true }).length, 32);
  assert.equal(pairSet(j, { stray: true }).length, 40);
  assert.equal(pairSet(j, { missing: true, stray: true }).length, 68);
  assert.ok(!hasExtras({}) && hasExtras({ stray: true }));
  for (const p of PAIRS) {
    const set = pairSet(p, { missing: true, stray: true });
    assert.ok(set.slice(p.yes.length + p.no.length).every((e) => e.target === 0), 'extras are all NO');
    assert.equal(new Set(set.map((e) => e.input.join(''))).size, set.length, 'no duplicates');
  }
  // The drawing that fooled the plain J board: three lights down column 3 and one to the right.
  const drawing = [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 0];
  assert.equal(predict(autoTunePlan(j).final, drawing).prediction, 1, 'plain pair: fooled');
  const missing = autoTunePlan(j, 200, { missing: true });
  assert.ok(missing.converged);
  assert.equal(predict(missing.final, drawing).prediction, 0, 'with broken ones: not fooled');
  // Both at once is too much for one board: it never gets a clean round, and loses the real shapes.
  for (const p of PAIRS) {
    const both = autoTunePlan(p, 200, { missing: true, stray: true });
    assert.equal(both.converged, false, p.id);
    assert.ok(p.yes.some((x) => !predict(both.final, x).prediction), `${p.id}: says NO to a real one`);
  }
});

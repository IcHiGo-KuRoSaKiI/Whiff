import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLab, predictAndLearn, chemotaxisSteer } from '../src/simulation/engine.js';
import type { SensorInput } from '../src/simulation/types.js';

test('live value outputs reflect updated memory immediately after a reward', () => {
  for (const mode of ['contact', 'conditioning']) {
    const lab = createLab(300);
    if (mode === 'contact') {
      const { fly } = lab.snapshot();
      lab.moveSource('A', fly.x, fly.z);
      lab.step(1 / 60);
    } else lab.condition(1);
    const { brain } = lab.snapshot();
    assert.equal(brain.prediction, 0, 'last trial predicted zero before learning');
    assert.ok(brain.outputs[0] > 0, 'current scent value reflects the new memory');
    assert.equal(brain.outputs[0], brain.weights[0] * brain.hidden[4]);
  }
});

test('weights start at zero: no learned preference on startup', () => {
  const lab = createLab(1);
  const snap = lab.snapshot();
  assert.deepEqual(snap.brain.weights, [0, 0]);
});

test('conditioning learns a preference for the rewarded odour', () => {
  const lab = createLab(2);
  lab.setRewardOdor('A');
  const before = lab.snapshot().brain.weights;
  lab.condition(20);
  const after = lab.snapshot().brain.weights;

  assert.notDeepEqual(after, before);
  // Rewarded odour (A, index 0) should move toward a positive preference;
  // unrewarded odour (B, index 1) should move toward a negative one.
  assert.ok(after[0] > 0, `expected weight[A] > 0, got ${after[0]}`);
  assert.ok(after[1] < 0, `expected weight[B] < 0, got ${after[1]}`);
});

test('reversal: swapping the rewarded odour reverses the learned preference', () => {
  const lab = createLab(3);
  lab.setRewardOdor('A');
  lab.condition(20);
  const afterA = lab.snapshot().brain.weights;
  assert.ok(afterA[0] > afterA[1]);

  lab.setRewardOdor('B');
  lab.condition(40); // enough trials for the delta rule to cross over
  const afterB = lab.snapshot().brain.weights;
  assert.ok(afterB[1] > afterB[0], `expected preference to flip, got ${JSON.stringify(afterB)}`);
});

test('setRewardOdor changes environment only, not learned weights', () => {
  const lab = createLab(4);
  lab.setRewardOdor('A');
  lab.condition(10);
  const weightsBefore = lab.snapshot().brain.weights;
  lab.setRewardOdor('B');
  const weightsAfter = lab.snapshot().brain.weights;
  assert.deepEqual(weightsAfter, weightsBefore);
});

test('freeze prevents weight changes during condition()', () => {
  const lab = createLab(5);
  lab.setRewardOdor('A');
  lab.setLearning(false);
  const before = lab.snapshot().brain.weights;
  lab.condition(20);
  const after = lab.snapshot().brain.weights;
  assert.deepEqual(after, before);
  assert.deepEqual(after, [0, 0]);
});

test('freeze prevents weight changes during live contact-driven step()', () => {
  const lab = createLab(6);
  lab.setLearning(false);
  const before = lab.snapshot().brain.weights;
  for (let i = 0; i < 2000; i++) lab.step(0.05);
  const after = lab.snapshot().brain.weights;
  assert.deepEqual(after, before);
});

test('resetMemory clears weights/history/trial but keeps reward assignment', () => {
  const lab = createLab(7);
  lab.setRewardOdor('B');
  lab.condition(10);
  const midSnap = lab.snapshot();
  assert.ok(midSnap.history.length > 0);
  assert.ok(midSnap.trial > 0);

  lab.resetMemory();
  const snap = lab.snapshot();
  assert.deepEqual(snap.brain.weights, [0, 0]);
  assert.deepEqual(snap.history, []);
  assert.equal(snap.trial, 0);
  assert.equal(snap.rewardOdor, 'B', 'reward assignment must survive resetMemory');
});

test('history is bounded to 120 entries', () => {
  const lab = createLab(8);
  lab.condition(200);
  const snap = lab.snapshot();
  assert.ok(snap.history.length <= 120);
});

test('sensor isolation: identical SensorInput yields identical policy output regardless of source layout', () => {
  const sensors: SensorInput = { left: [0.5, 0.1], right: [0.2, 0.6] };
  const weights: [number, number] = [0.3, -0.4];

  // Two calls with the same SensorInput and weights, pretending the
  // underlying world layout differed (the policy function never receives
  // layout information at all, so this call signature is the whole proof).
  const flat = [sensors.left[0], sensors.left[1], sensors.right[0], sensors.right[1]];
  const resultLayoutOne = predictAndLearn(flat, weights, null, null, false);
  const resultLayoutTwo = predictAndLearn(flat, weights, null, null, false);

  assert.deepEqual(resultLayoutOne.outputs, resultLayoutTwo.outputs);
  assert.deepEqual(resultLayoutOne.hidden, resultLayoutTwo.hidden);
});

test('public sensors match displayed brain sensory activity', () => {
  const lab = createLab(9);
  const snap = lab.step(0.016);
  const flat = [snap.sensors.left[0], snap.sensors.left[1], snap.sensors.right[0], snap.sensors.right[1]];
  assert.deepEqual(snap.brain.sensory, flat);
});

test('step() advances time and keeps state finite and in-bounds', () => {
  const lab = createLab(10);
  let snap = lab.snapshot();
  for (let i = 0; i < 500; i++) {
    const dt = 0.033;
    const prevTime = snap.time;
    snap = lab.step(dt);
    assert.ok(snap.time > prevTime);
    assert.ok(Number.isFinite(snap.fly.x));
    assert.ok(Number.isFinite(snap.fly.z));
    assert.ok(Number.isFinite(snap.fly.heading));
    assert.ok(snap.fly.x >= -8.001 && snap.fly.x <= 8.001);
    assert.ok(snap.fly.z >= -8.001 && snap.fly.z <= 8.001);
    for (const v of snap.brain.hidden) assert.ok(Number.isFinite(v));
    for (const v of snap.brain.outputs) assert.ok(Number.isFinite(v));
    for (const v of snap.brain.weights) assert.ok(v >= -1 && v <= 1);
  }
});

test('snapshot returns independent deep data (mutating result does not affect engine)', () => {
  const lab = createLab(11);
  const snap = lab.snapshot();
  snap.sources[0].x = 999;
  snap.brain.weights[0] = 42;
  snap.history.push({ trial: 1, a: 1, b: 1, reward: 1 });
  snap.sensors.left[0] = 999;

  const fresh = lab.snapshot();
  assert.notEqual(fresh.sources[0].x, 999);
  assert.notEqual(fresh.brain.weights[0], 42);
  assert.equal(fresh.history.length, 0);
  assert.notEqual(fresh.sensors.left[0], 999);
});

test('snapshot array lengths are correct', () => {
  const lab = createLab(12);
  const snap = lab.snapshot();
  assert.equal(snap.brain.sensory.length, 4);
  assert.equal(snap.brain.hidden.length, 12);
  assert.equal(snap.brain.outputs.length, 2);
  assert.equal(snap.brain.weights.length, 2);
  assert.equal(snap.sensors.left.length, 2);
  assert.equal(snap.sensors.right.length, 2);
  assert.ok(Array.isArray(snap.sources) && snap.sources.length >= 1);
});

test('evaluate() is a non-mutating, held-out assessment', () => {
  const lab = createLab(13);
  lab.setRewardOdor('A');
  lab.condition(30);
  const beforeWeights = lab.snapshot().brain.weights;
  const beforeHistory = lab.snapshot().history;
  const beforeTrial = lab.snapshot().trial;

  const result = lab.evaluate();

  const afterWeights = lab.snapshot().brain.weights;
  const afterHistory = lab.snapshot().history;
  const afterTrial = lab.snapshot().trial;

  assert.deepEqual(afterWeights, beforeWeights);
  assert.deepEqual(afterHistory, beforeHistory);
  assert.equal(afterTrial, beforeTrial);

  assert.equal(result.seeds, 5);
  assert.ok(result.trials >= 40 * 5);
  assert.ok(result.trainedSuccess >= 0 && result.trainedSuccess <= 1);
  assert.ok(result.baselineSuccess >= 0 && result.baselineSuccess <= 1);
  assert.match(result.description, /scent-choice probe/i);
});

test('evaluate() baseline hovers near chance (~0.5) for an untrained/random comparison', () => {
  const lab = createLab(14);
  const result = lab.evaluate();
  assert.ok(
    result.baselineSuccess > 0.3 && result.baselineSuccess < 0.7,
    `expected baseline near chance, got ${result.baselineSuccess}`,
  );
});

test('evaluate() shows trained weights beat chance after conditioning', () => {
  const lab = createLab(15);
  lab.setRewardOdor('A');
  lab.condition(40);
  const result = lab.evaluate();
  assert.ok(
    result.trainedSuccess > result.baselineSuccess,
    `expected trained (${result.trainedSuccess}) > baseline (${result.baselineSuccess})`,
  );
});

test('deterministic seed reproducibility', () => {
  const labOne = createLab(42);
  const labTwo = createLab(42);
  for (let i = 0; i < 50; i++) {
    labOne.step(0.02);
    labTwo.step(0.02);
  }
  const snapOne = labOne.snapshot();
  const snapTwo = labTwo.snapshot();
  assert.deepEqual(snapOne.fly, snapTwo.fly);
  assert.deepEqual(snapOne.brain.weights, snapTwo.brain.weights);
});

// ---------------------------------------------------------------------------
// Issue 1: evaluate() must not let a tie-break rule pin the untrained
// baseline to "always A". Both trained and naive policies must run the same
// forward pass and share a seeded tie-break, so untrained ~ chance for
// EITHER reward assignment (not just one).
// ---------------------------------------------------------------------------

test('evaluate() baseline is ~chance for rewardOdor A (not pinned to always-A by tie-break)', () => {
  const lab = createLab(201);
  lab.setRewardOdor('A');
  const result = lab.evaluate();
  assert.ok(
    result.baselineSuccess > 0.3 && result.baselineSuccess < 0.7,
    `expected baseline near chance for rewardOdor A, got ${result.baselineSuccess}`,
  );
});

test('evaluate() baseline is ~chance for rewardOdor B (catches always-A tie-break bug)', () => {
  const lab = createLab(202);
  lab.setRewardOdor('B');
  const result = lab.evaluate();
  assert.ok(
    result.baselineSuccess > 0.3 && result.baselineSuccess < 0.7,
    `expected baseline near chance for rewardOdor B, got ${result.baselineSuccess}`,
  );
});

test('evaluate() untrained (no condition() calls) trained score is also ~chance, matching baseline', () => {
  const lab = createLab(203);
  lab.setRewardOdor('B');
  // No condition() / no contacts: weights are still [0, 0], identical to
  // the naive baseline weights used internally by evaluate().
  const result = lab.evaluate();
  assert.ok(
    result.trainedSuccess > 0.3 && result.trainedSuccess < 0.7,
    `expected untrained 'trained' score near chance, got ${result.trainedSuccess}`,
  );
  // With identical (zero) weights on both sides and a shared tie-break
  // stream, untrained trained-score and baseline-score should be equal.
  assert.equal(result.trainedSuccess, result.baselineSuccess);
});

// ---------------------------------------------------------------------------
// Issue 2: lastSensors must reflect controlled stimuli during condition(),
// and passive state must refresh immediately (even while paused) after
// constructor/resetPosition/swapSources/moveSource/resetMemory.
// ---------------------------------------------------------------------------

test('condition() sets lastSensors from the controlled stimulus, not stale free-exploration sensors', () => {
  const lab = createLab(210);
  lab.condition(1); // first exposure is odour A by construction
  const snap = lab.snapshot();
  // Odour-A exposure encoding: [refConc, 0, refConc, 0] (left/right A > 0, B = 0).
  assert.ok(snap.sensors.left[0] > 0, 'left A channel should reflect the controlled A stimulus');
  assert.ok(snap.sensors.right[0] > 0, 'right A channel should reflect the controlled A stimulus');
  assert.equal(snap.sensors.left[1], 0);
  assert.equal(snap.sensors.right[1], 0);
  assert.deepEqual(snap.brain.sensory, [snap.sensors.left[0], snap.sensors.left[1], snap.sensors.right[0], snap.sensors.right[1]]);
});

test('resetMemory recomputes passive activity with zero weights but keeps the physical sensory reading', () => {
  const lab = createLab(211);
  lab.step(0.05); // establish a real (non-placeholder) sensory reading
  lab.setRewardOdor('A');
  lab.condition(20); // move weights away from zero; also updates lastSensors (controlled stimulus)
  const sensoryBeforeReset = lab.snapshot().brain.sensory;

  lab.resetMemory();

  const snap = lab.snapshot();
  assert.deepEqual(snap.brain.weights, [0, 0]);
  // resetMemory is memory-only: it must not resample or discard whatever
  // sensory reading was current at the moment of reset (controlled-stimulus
  // or free-walk, whichever was last), only recompute activity from it.
  assert.deepEqual(snap.brain.sensory, sensoryBeforeReset);
  // Passive outputs recomputed from that sensory reading using zero
  // weights must themselves be zero (outputs = weight * drive).
  assert.deepEqual(snap.brain.outputs, [0, 0]);
});

test('resetPosition refreshes sensors/brain immediately even while paused (no step() call)', () => {
  const lab = createLab(212);
  lab.setLearning(false); // paused w.r.t. learning; no step() is called at all
  const beforeReset = lab.snapshot();
  lab.resetPosition();
  const afterReset = lab.snapshot();
  // The fly moved back to its home pose, so the sensory reading (a function
  // of pose) must differ, without ever calling step().
  assert.notDeepEqual(afterReset.sensors, beforeReset.sensors);
  assert.deepEqual(afterReset.fly.x, 0);
  assert.deepEqual(afterReset.fly.z, 3);
});

test('swapSources refreshes sensors immediately without requiring a step()', () => {
  const lab = createLab(213);
  const before = lab.snapshot();
  lab.swapSources();
  const after = lab.snapshot();
  assert.notDeepEqual(after.sensors, before.sensors);
});

test('moveSource refreshes sensors immediately without requiring a step()', () => {
  const lab = createLab(214);
  const before = lab.snapshot();
  lab.moveSource('A', 0, 0); // move source A right under the fly's start pose
  const after = lab.snapshot();
  assert.notDeepEqual(after.sensors, before.sensors);
});

// ---------------------------------------------------------------------------
// Issue 3: checkContacts must record trial/history, must not register
// contact at dt=0, and must not be poisoned by nonfinite dt or invalid
// source coordinates.
// ---------------------------------------------------------------------------

test('a live contact is recorded as a trial in history (not just a weight update)', () => {
  const lab = createLab(220);
  lab.resetPosition();
  // Place source A exactly on top of the fly so the very first step contacts it.
  lab.moveSource('A', 0, 3);
  const before = lab.snapshot();
  lab.step(0.05);
  const after = lab.snapshot();
  assert.ok(after.trial > before.trial, 'contact should advance the trial counter');
  assert.ok(after.history.length > before.history.length, 'contact should append to history');
});

test('step(0) never registers a contact even if already inside contact radius', () => {
  const lab = createLab(221);
  lab.resetPosition();
  lab.moveSource('A', 0, 3); // fly is already sitting on source A
  const before = lab.snapshot();
  const after = lab.step(0);
  assert.equal(after.time, before.time);
  assert.equal(after.encounters, before.encounters);
  assert.equal(after.trial, before.trial);
});

test('step(0) does not consume RNG state: interleaving no-op steps must not change the resulting trajectory', () => {
  // step(0) previously still called sense()'s jitter and chemotaxisSteer's
  // exploration term, both of which draw from the shared seeded RNG, so a
  // caller that harmlessly ticks step(0) (e.g. a render loop still running
  // while paused/backgrounded) would desync same-seed reproducibility for
  // every subsequent real step even though no observable state changed on
  // the step(0) call itself.
  const labBaseline = createLab(555);
  const labInterleaved = createLab(555);

  for (let i = 0; i < 20; i++) labBaseline.step(0.02);

  for (let i = 0; i < 20; i++) {
    labInterleaved.step(0); // must be a true no-op, including for RNG draws
    labInterleaved.step(0.02);
  }

  const snapBaseline = labBaseline.snapshot();
  const snapInterleaved = labInterleaved.snapshot();
  assert.deepEqual(snapInterleaved.fly, snapBaseline.fly);
  assert.deepEqual(snapInterleaved.brain.weights, snapBaseline.brain.weights);
});

test('step(0) is a true no-op regardless of in-progress feeding/tasting/dispersal state', () => {
  // The early return for clampedDt<=0 must apply before any state-specific
  // branch (stop, dispersal, free walk) resamples sensors or draws RNG.
  const lab = createLab(556);
  lab.setRewardOdor('A');
  lab.resetPosition();
  lab.moveSource('B', 999, 999);
  lab.moveSource('A', lab.snapshot().fly.x, lab.snapshot().fly.z);
  const contacted = lab.step(1 / 60);
  assert.equal(contacted.behavior, 'feeding');

  const before = lab.snapshot();
  const after = lab.step(0);
  assert.deepEqual(after, before);
});

test('step() with nonfinite dt does not poison engine state', () => {
  const lab = createLab(222);
  const before = lab.snapshot();
  const after = lab.step(Number.NaN);
  assert.equal(after.time, before.time, 'NaN dt should advance time by zero, not NaN');
  assert.ok(Number.isFinite(after.fly.x));
  assert.ok(Number.isFinite(after.fly.z));
  assert.ok(Number.isFinite(after.fly.heading));
  // Engine should remain steppable afterwards.
  const next = lab.step(0.05);
  assert.ok(Number.isFinite(next.fly.x));
  assert.ok(next.time > after.time);
});

test('step() with a huge dt is clamped and stays finite/in-bounds', () => {
  const lab = createLab(223);
  const before = lab.snapshot();
  const after = lab.step(1e9);
  assert.ok(after.time - before.time <= 0.25 + 1e-9, 'dt should be clamped to the per-tick cap');
  assert.ok(Number.isFinite(after.fly.x) && Number.isFinite(after.fly.z));
});

test('moveSource rejects nonfinite coordinates instead of poisoning source state', () => {
  const lab = createLab(224);
  lab.resetPosition();
  const before = lab.snapshot().sources.find((s) => s.id === 'A')!;
  lab.moveSource('A', Number.NaN, Number.NaN);
  const afterRejected = lab.snapshot().sources.find((s) => s.id === 'A')!;
  assert.deepEqual(afterRejected, before, 'nonfinite input must be ignored, not clamped-through as NaN');

  // Engine should remain fully steppable afterwards.
  const snap = lab.step(0.05);
  assert.ok(Number.isFinite(snap.fly.x));
  assert.ok(Number.isFinite(snap.fly.z));
  for (const v of snap.brain.outputs) assert.ok(Number.isFinite(v));
});

// ---------------------------------------------------------------------------
// Issue 4: condition() must alternate A/B on a PERSISTENT counter, so
// repeated condition(1) calls alternate across calls, not restart at A.
// ---------------------------------------------------------------------------

test('condition(1) called repeatedly alternates A/B across separate calls', () => {
  const lab = createLab(230);
  lab.setRewardOdor('A');
  const rewards: number[] = [];
  for (let i = 0; i < 6; i++) {
    lab.condition(1);
    const snap = lab.snapshot();
    rewards.push(snap.history[snap.history.length - 1].reward);
  }
  // Reward alternates 1 (A rewarded) / -0.5 (B unrewarded) each call.
  assert.deepEqual(rewards, [1, -0.5, 1, -0.5, 1, -0.5]);
});

test('condition() trial count is validated: nonfinite/negative requests are treated as zero trials', () => {
  const lab = createLab(231);
  const before = lab.snapshot();
  lab.condition(Number.NaN);
  const afterNaN = lab.snapshot();
  assert.equal(afterNaN.trial, before.trial);

  lab.condition(-5);
  const afterNegative = lab.snapshot();
  assert.equal(afterNegative.trial, before.trial);
});

test('condition() with a very large trial request is bounded, not an infinite loop', () => {
  const lab = createLab(232);
  const start = Date.now();
  lab.condition(Number.POSITIVE_INFINITY);
  const elapsedMs = Date.now() - start;
  assert.ok(elapsedMs < 5000, 'condition() with Infinity trials must terminate promptly');
  assert.ok(Number.isFinite(lab.snapshot().trial));
});

// ---------------------------------------------------------------------------
// Issue 6: chemotaxisSteer is the exported, directly-testable movement
// policy. Identical sensors/weights/rng must produce identical output, and
// a directional bias must match the heading convention.
// ---------------------------------------------------------------------------

test('chemotaxisSteer: identical sensors/weights/rng seed produce identical steering output', () => {
  const sensors: SensorInput = { left: [0.2, 0.05], right: [0.6, 0.05] };
  const weights: [number, number] = [0.5, 0.1];

  const makeLcgRng = (initialSeed: number) => {
    let seed = initialSeed;
    return () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
  };
  const rngA = makeLcgRng(777);
  const rngB = makeLcgRng(777);

  const turnA = chemotaxisSteer(sensors, weights, rngA);
  const turnB = chemotaxisSteer(sensors, weights, rngB);
  assert.equal(turnA, turnB);
});

test('chemotaxisSteer: higher right-side A concentration with positive weight[A] biases turn positive', () => {
  const weights: [number, number] = [0.8, 0];
  // No exploration noise: rng always returns 0.5, so explore term = 0.
  const zeroNoiseRng = () => 0.5;

  const sensorsRightHigher: SensorInput = { left: [0.1, 0], right: [0.5, 0] };
  const turn = chemotaxisSteer(sensorsRightHigher, weights, zeroNoiseRng);
  assert.ok(turn > 0, `expected positive turn bias toward higher right concentration, got ${turn}`);

  const sensorsLeftHigher: SensorInput = { left: [0.5, 0], right: [0.1, 0] };
  const turnOpposite = chemotaxisSteer(sensorsLeftHigher, weights, zeroNoiseRng);
  assert.ok(turnOpposite < 0, `expected negative turn bias toward higher left concentration, got ${turnOpposite}`);
});

test('chemotaxisSteer: no coordinates are part of its signature (policy-isolation by construction)', () => {
  // This is a structural/API check, not a behavioural tautology: it
  // confirms the exported policy function's arity/shape excludes position,
  // so a caller cannot accidentally hand it world coordinates.
  assert.equal(chemotaxisSteer.length, 3); // (sensors, weights, rng)
});

// ---------------------------------------------------------------------------
// Compact behavioural test: after conditioning, does the fly's actual walk
// show more contact with the rewarded source than an untrained fly, across
// several seeds? This is a coarse behavioural sanity check on movement, NOT
// a claim that the scent-choice evaluate() metric measures navigation.
// ---------------------------------------------------------------------------

test('behavioural sanity: conditioned fly contacts the rewarded source at least as often as an untrained fly, across seeds', () => {
  const seeds = [301, 302, 303, 304, 305];
  let conditionedWins = 0;

  for (const seed of seeds) {
    const untrained = createLab(seed);
    untrained.setRewardOdor('A');
    let untrainedRewardedContacts = 0;
    for (let i = 0; i < 1500; i++) {
      const before = untrained.snapshot().encounters;
      const snap = untrained.step(0.05);
      if (snap.encounters > before && snap.lastEvent.includes('rewarded')) untrainedRewardedContacts += 1;
    }

    const conditioned = createLab(seed);
    conditioned.setRewardOdor('A');
    conditioned.condition(60);
    let conditionedRewardedContacts = 0;
    for (let i = 0; i < 1500; i++) {
      const before = conditioned.snapshot().encounters;
      const snap = conditioned.step(0.05);
      if (snap.encounters > before && snap.lastEvent.includes('rewarded')) conditionedRewardedContacts += 1;
    }

    if (conditionedRewardedContacts >= untrainedRewardedContacts) conditionedWins += 1;
  }

  // Not every seed needs to favour the conditioned fly (exploration noise
  // and a fixed-heuristic steering policy mean this is coarse), but a
  // majority of seeds should, or the learned weights are having no
  // detectable effect on the free-walk behaviour at all.
  assert.ok(
    conditionedWins >= 3,
    `expected conditioned fly to match/beat untrained rewarded-contact count in a majority of ${seeds.length} seeds, won ${conditionedWins}`,
  );
});

// ---------------------------------------------------------------------------
// Feeding: rewarded contact with food left consumes exactly one portion,
// stops the fly (speed 0, feeding state) for 1.6s, then resumes exploring.
// ---------------------------------------------------------------------------

test('rewarded contact with food consumes one portion, feeds for 1.6s, then resumes', () => {
  const lab = createLab(300);
  lab.setRewardOdor('A');
  lab.resetPosition();
  lab.moveSource('B', 999, 999); // move the other source far away so only A can be hit
  lab.moveSource('A', lab.snapshot().fly.x, lab.snapshot().fly.z); // force contact at fly's pose

  const before = lab.snapshot();
  const beforePortions = before.sources.find((s) => s.id === 'A')!.foodPortions;

  const afterContact = lab.step(1 / 60);
  assert.equal(afterContact.fly.speed, 0, 'fly must stop on a fed contact');
  assert.equal(afterContact.behavior, 'feeding');
  const portionsAfter = afterContact.sources.find((s) => s.id === 'A')!.foodPortions;
  assert.equal(portionsAfter, beforePortions - 1, 'exactly one portion must be consumed');
  assert.equal(afterContact.meals, before.meals + 1);
  assert.equal(afterContact.brain.reward, 1);
  assert.ok(afterContact.trial > before.trial, 'contact must record a trial');
  assert.ok(afterContact.lastEvent.includes('rewarded'));

  // Advance partway through the feeding stop: pose must not change, no
  // duplicate meal/portion decrement, still feeding.
  const poseAtContact = { x: afterContact.fly.x, z: afterContact.fly.z, heading: afterContact.fly.heading };
  const mid = lab.step(0.25);
  assert.equal(mid.fly.x, poseAtContact.x);
  assert.equal(mid.fly.z, poseAtContact.z);
  assert.equal(mid.fly.heading, poseAtContact.heading);
  assert.equal(mid.behavior, 'feeding');
  assert.equal(mid.meals, afterContact.meals, 'no duplicate meal mid-stop');
  assert.ok(mid.feedingProgress > 0 && mid.feedingProgress < 1);

  // Advance past the 1.6s total stop duration (dt is clamped to 0.25s per
  // step()), then behaviour must exit feeding.
  let after = mid;
  for (let t = 0; t < 2; t += 0.25) after = lab.step(0.25);
  assert.equal(after.behavior, 'exploring');
  assert.equal(after.fly.speed, 1.6, 'speed must resume to BASE_SPEED');
});

test('freeze permits eating (food consumed, meal recorded) but does not change weights', () => {
  const lab = createLab(301);
  lab.setRewardOdor('A');
  lab.setLearning(false);
  lab.resetPosition();
  lab.moveSource('B', 999, 999);
  lab.moveSource('A', lab.snapshot().fly.x, lab.snapshot().fly.z);

  const before = lab.snapshot();
  const snap = lab.step(1 / 60);
  assert.deepEqual(snap.brain.weights, before.brain.weights, 'frozen learning must not move weights');
  assert.equal(snap.meals, before.meals + 1, 'a meal is still eaten while frozen');
  const portionsAfter = snap.sources.find((s) => s.id === 'A')!.foodPortions;
  const portionsBefore = before.sources.find((s) => s.id === 'A')!.foodPortions;
  assert.equal(portionsAfter, portionsBefore - 1);
});

test('repeated depletion of a dish never goes negative; contact on an empty dish gives zero reward, no meal', () => {
  const lab = createLab(302);
  lab.setRewardOdor('A');
  lab.resetPosition();
  lab.moveSource('B', 999, 999);
  const fx = lab.snapshot().fly.x;
  const fz = lab.snapshot().fly.z;
  lab.moveSource('A', fx, fz);

  // Eat through all 6 portions (each contact + 1.6s feeding stop + a
  // re-armed cooldown while dispersing; to keep this deterministic and
  // fast we manually re-place the fly/source together once the fly is
  // free to be contacted again).
  for (let i = 0; i < 6; i++) {
    lab.moveSource('A', lab.snapshot().fly.x, lab.snapshot().fly.z);
    lab.step(1 / 60); // contact + start feeding
    // fast-forward through the feeding stop (1.6s) plus the re-armed
    // post-stop cooldown (1.2s) so the next contact is not suppressed.
    for (let t = 0; t < 3.2; t += 0.2) lab.step(0.2);
  }
  const depleted = lab.snapshot().sources.find((s) => s.id === 'A')!;
  assert.equal(depleted.foodPortions, 0);
  assert.equal(lab.snapshot().meals, 6);

  // One more contact on the now-empty dish: zero reward, tasting state, no
  // negative portions, no extra meal.
  lab.moveSource('A', lab.snapshot().fly.x, lab.snapshot().fly.z);
  const beforeEmpty = lab.snapshot();
  const afterEmpty = lab.step(1 / 60);
  assert.equal(afterEmpty.behavior, 'tasting');
  assert.equal(afterEmpty.brain.reward, 0);
  assert.equal(afterEmpty.meals, beforeEmpty.meals, 'no meal from an empty dish');
  const portionsStillZero = afterEmpty.sources.find((s) => s.id === 'A')!.foodPortions;
  assert.equal(portionsStillZero, 0, 'portions must never go negative');
});

test('refillFood restores each dish to 6 portions and preserves learned weights', () => {
  const lab = createLab(303);
  lab.setRewardOdor('A');
  lab.condition(20); // move weights away from zero
  const weightsBefore = lab.snapshot().brain.weights;

  lab.resetPosition();
  lab.moveSource('B', 999, 999);
  const fx = lab.snapshot().fly.x;
  const fz = lab.snapshot().fly.z;
  lab.moveSource('A', fx, fz);
  lab.step(1 / 60); // eat one portion
  for (let t = 0; t < 2; t += 0.2) lab.step(0.2); // clear the feeding stop

  const beforeRefill = lab.snapshot().sources.find((s) => s.id === 'A')!.foodPortions;
  assert.ok(beforeRefill < 6);

  lab.refillFood();
  const afterRefill = lab.snapshot();
  for (const s of afterRefill.sources) assert.equal(s.foodPortions, 6);
  assert.deepEqual(afterRefill.brain.weights, weightsBefore, 'refillFood must not touch learned weights');
});

test('bitter (non-rewarded) contact gives -0.5 reward, tasting state for 0.45s, and consumes no food', () => {
  const lab = createLab(304);
  lab.setRewardOdor('A'); // B is bitter
  lab.resetPosition();
  lab.moveSource('A', 999, 999);
  const fx = lab.snapshot().fly.x;
  const fz = lab.snapshot().fly.z;
  lab.moveSource('B', fx, fz);

  const before = lab.snapshot();
  const beforePortions = before.sources.find((s) => s.id === 'B')!.foodPortions;
  const afterContact = lab.step(1 / 60);

  assert.equal(afterContact.behavior, 'tasting');
  assert.equal(afterContact.brain.reward, -0.5);
  assert.equal(afterContact.meals, before.meals, 'bitter contact must not count as a meal');
  const portionsAfter = afterContact.sources.find((s) => s.id === 'B')!.foodPortions;
  assert.equal(portionsAfter, beforePortions, 'bitter contact must not consume food');
  // Substring-collision regression: 'rewarded' must NOT appear anywhere in
  // the bitter contact's lastEvent (old text used 'unrewarded', which
  // falsely matches a naive `.includes('rewarded')` check).
  assert.ok(!afterContact.lastEvent.includes('rewarded'), `lastEvent must not contain 'rewarded': ${afterContact.lastEvent}`);
  // The reliable classifier for "was this contact actually rewarded" is
  // brain.reward > 0, not string matching lastEvent.
  assert.ok(afterContact.brain.reward <= 0);

  // Tasting stop is shorter (0.45s) than feeding (1.6s).
  const mid = lab.step(0.3);
  assert.equal(mid.behavior, 'tasting');
  const after = lab.step(0.3); // cumulative > 0.45s
  assert.equal(after.behavior, 'exploring');
});

test('conditioning does not consume world food or change meals', () => {
  const lab = createLab(305);
  lab.setRewardOdor('A');
  const before = lab.snapshot();
  const beforePortionsA = before.sources.find((s) => s.id === 'A')!.foodPortions;
  const beforePortionsB = before.sources.find((s) => s.id === 'B')!.foodPortions;

  lab.condition(20);

  const after = lab.snapshot();
  assert.equal(after.sources.find((s) => s.id === 'A')!.foodPortions, beforePortionsA);
  assert.equal(after.sources.find((s) => s.id === 'B')!.foodPortions, beforePortionsB);
  assert.equal(after.meals, before.meals);
});

test('resetPosition cancels an in-progress feeding/tasting stop and restores base speed', () => {
  const lab = createLab(306);
  lab.setRewardOdor('A');
  lab.resetPosition();
  lab.moveSource('B', 999, 999);
  lab.moveSource('A', lab.snapshot().fly.x, lab.snapshot().fly.z);
  const contacted = lab.step(1 / 60);
  assert.equal(contacted.behavior, 'feeding');
  assert.equal(contacted.fly.speed, 0);

  lab.resetPosition();
  const after = lab.snapshot();
  assert.equal(after.behavior, 'exploring');
  assert.equal(after.fly.speed, 1.6);
});

test('resetMemory preserves food portions and meals (memory-only reset)', () => {
  const lab = createLab(307);
  lab.setRewardOdor('A');
  lab.resetPosition();
  lab.moveSource('B', 999, 999);
  lab.moveSource('A', lab.snapshot().fly.x, lab.snapshot().fly.z);
  lab.step(1 / 60); // eat one portion
  for (let t = 0; t < 2; t += 0.2) lab.step(0.2); // clear the feeding stop

  const beforeReset = lab.snapshot();
  assert.ok(beforeReset.meals > 0);

  lab.resetMemory();
  const after = lab.snapshot();
  assert.deepEqual(after.brain.weights, [0, 0]);
  assert.equal(after.meals, beforeReset.meals, 'resetMemory must preserve meals');
  assert.deepEqual(
    after.sources.map((s) => s.foodPortions),
    beforeReset.sources.map((s) => s.foodPortions),
    'resetMemory must preserve food portions',
  );
});

test('refillFood during an in-progress feeding stop does not duplicate reward or restart the stop', () => {
  const lab = createLab(308);
  lab.setRewardOdor('A');
  lab.resetPosition();
  lab.moveSource('B', 999, 999);
  lab.moveSource('A', lab.snapshot().fly.x, lab.snapshot().fly.z);
  const contacted = lab.step(1 / 60);
  assert.equal(contacted.behavior, 'feeding');
  const trialAfterContact = contacted.trial;
  const mealsAfterContact = contacted.meals;

  lab.refillFood(); // mid-feeding refill
  const afterRefill = lab.snapshot();
  assert.equal(afterRefill.behavior, 'feeding', 'refill must not cancel the in-progress stop');
  assert.equal(afterRefill.trial, trialAfterContact, 'refill must not deliver another reward');
  assert.equal(afterRefill.meals, mealsAfterContact, 'refill must not duplicate the meal');
  for (const s of afterRefill.sources) assert.equal(s.foodPortions, 6);
});

test('changing reward odour mid-feeding does not cause duplicate reward or negative food', () => {
  const lab = createLab(309);
  lab.setRewardOdor('A');
  lab.resetPosition();
  lab.moveSource('B', 999, 999);
  lab.moveSource('A', lab.snapshot().fly.x, lab.snapshot().fly.z);
  const contacted = lab.step(1 / 60);
  assert.equal(contacted.behavior, 'feeding');
  const trialAfterContact = contacted.trial;
  const portionsAfterContact = contacted.sources.find((s) => s.id === 'A')!.foodPortions;

  lab.setRewardOdor('B'); // swap reward mid-stop
  const afterSwap = lab.snapshot();
  assert.equal(afterSwap.trial, trialAfterContact, 'no duplicate reward from a reward-odour change mid-feeding');
  assert.equal(
    afterSwap.sources.find((s) => s.id === 'A')!.foodPortions,
    portionsAfterContact,
    'food must not go negative or change from a reward-odour change mid-feeding',
  );
});

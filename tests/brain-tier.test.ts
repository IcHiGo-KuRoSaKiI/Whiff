import { test } from 'node:test';
import assert from 'node:assert/strict';
import wiring from '../src/simulation/mb-wiring.json';
import { MushroomBody, type MbWiring } from '../src/simulation/mushroom-body.js';
import { createLab, pickBrainTier } from '../src/simulation/engine.js';

const WIRING = wiring as MbWiring;

function conditionAlternating(mb: MushroomBody, trials: number): void {
  for (let i = 0; i < trials; i++) {
    const isA = i % 2 === 0;
    const prediction = mb.probe(isA ? 1 : 0, isA ? 0 : 1, 0);
    mb.learn(isA ? 1 : -0.5, prediction);
  }
}

test('kcFraction 1 is bit-identical to the default mushroom body', () => {
  const defaultBrain = new MushroomBody(WIRING);
  const explicitFullBrain = new MushroomBody(WIRING, 1);
  conditionAlternating(defaultBrain, 20);
  conditionAlternating(explicitFullBrain, 20);

  assert.equal(explicitFullBrain.probe(1, 0, 0), defaultBrain.probe(1, 0, 0));
  assert.equal(explicitFullBrain.probe(0, 1, 0), defaultBrain.probe(0, 1, 0));
  assert.equal(explicitFullBrain.probe(0, 0, 1), defaultBrain.probe(0, 0, 1));
  assert.deepEqual(explicitFullBrain.synapses(), defaultBrain.synapses());
});

test('half-KC brain keeps the essential pathway and still conditions', () => {
  const brain = new MushroomBody(WIRING, 0.5);
  assert.equal(brain.counts.pn, 139);
  assert.equal(brain.counts.mbon, 48);
  assert.ok(Math.abs(brain.counts.kc - WIRING.nKc / 2) <= 1, `kept ${brain.counts.kc} KCs`);
  assert.equal(brain.probe(1, 0, 0), 0);

  conditionAlternating(brain, 20);
  assert.ok(brain.probe(1, 0, 0) > 0.5);
  assert.ok(brain.probe(0, 1, 0) < -0.1);
});

test('pickBrainTier follows benchmark and phone thresholds', () => {
  assert.deepEqual(pickBrainTier(0.2, false), { name: 'full', kcFraction: 1, hz: 10, maxFlies: 12 });
  assert.deepEqual(pickBrainTier(0.2, true), { name: 'lite', kcFraction: 0.6, hz: 10, maxFlies: 12 });
  assert.deepEqual(pickBrainTier(0.5, false), { name: 'lite', kcFraction: 0.6, hz: 8, maxFlies: 10 });
  assert.deepEqual(pickBrainTier(0.500001, true), { name: 'minimal', kcFraction: 0.35, hz: 5, maxFlies: 8 });
});

test('maxFlies caps initial and added flies', () => {
  const lab = createLab(91, { flies: 12, maxFlies: 3 });
  assert.equal(lab.snapshot().flies.length, 3);
  assert.equal(lab.addFly(), null);
  assert.match(lab.snapshot().lastEvent, /max: 3 flies/i);
});

test('a 5 Hz reduced brain conditions and steps normally', () => {
  const lab = createLab(92, { brain: { kcFraction: 0.35, hz: 5 } });
  lab.condition(20);
  assert.ok(lab.snapshot().brain.weights[0] > 0.5);
  const before = lab.snapshot().time;
  const after = lab.step(0.2);
  assert.ok(after.time > before);
  assert.ok(after.brain.outputs.every(Number.isFinite));
});

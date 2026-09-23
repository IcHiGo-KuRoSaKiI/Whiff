import { test } from 'node:test';
import assert from 'node:assert/strict';
import wiring from '../src/simulation/mb-wiring.json';
import { MushroomBody, type MbWiring } from '../src/simulation/mushroom-body.js';

const make = () => new MushroomBody(wiring as MbWiring);
const activeSet = (mb: MushroomBody) => new Set(Array.from(mb.kc).flatMap((v, i) => (v > 0 ? [i] : [])));

test('Kenyon cell coding is sparse for every odour', () => {
  const mb = make();
  for (const [a, b, c] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
    mb.probe(a, b, c);
    const f = mb.activeFraction();
    assert.ok(f > 0.02 && f < 0.15, `active fraction ${f}`);
  }
});

test('A and B recruit mostly different Kenyon cells', () => {
  const mb = make();
  mb.probe(1, 0, 0); const a = activeSet(mb);
  mb.probe(0, 1, 0); const b = activeSet(mb);
  const shared = [...a].filter((k) => b.has(k)).length;
  assert.ok(shared / Math.min(a.size, b.size) < 0.3);
});

test('a naive fly has no learned value for anything', () => {
  const mb = make();
  assert.equal(mb.probe(1, 0, 0), 0);
  assert.equal(mb.probe(0, 1, 0), 0);
  assert.equal(mb.probe(0, 0, 1), 0);
});

function condition(mb: MushroomBody, rewardA: number, rewardB: number, n: number) {
  for (let i = 0; i < n; i++) {
    mb.learn(rewardA, mb.probe(1, 0, 0));
    mb.learn(rewardB, mb.probe(0, 1, 0));
  }
}

test('pairing A with food teaches approach to A and avoidance of bitter B', () => {
  const mb = make();
  condition(mb, 1, -0.5, 20);
  assert.ok(mb.probe(1, 0, 0) > 0.5);
  assert.ok(mb.probe(0, 1, 0) < -0.1);
});

test('learning saturates at the reward it predicts (surprise-driven dopamine)', () => {
  const mb = make();
  condition(mb, 1, -0.5, 60);
  assert.ok(Math.abs(mb.probe(1, 0, 0) - 1) < 0.15);
});

test('reversal: swapping which scent pays flips the preference', () => {
  const mb = make();
  condition(mb, 1, -0.5, 20);
  condition(mb, -0.5, 1, 40);
  assert.ok(mb.probe(0, 1, 0) > mb.probe(1, 0, 0));
  assert.ok(mb.probe(0, 1, 0) > 0.3);
});

test('no surprise, no learning', () => {
  const mb = make();
  const before = Float32Array.from(mb.synapses());
  mb.probe(1, 0, 0);
  mb.learn(0, 0);
  assert.deepEqual(mb.synapses(), before);
});

test('reset returns the naive circuit; forgetting drifts back toward it', () => {
  const mb = make();
  condition(mb, 1, -0.5, 20);
  const learned = mb.probe(1, 0, 0);
  mb.recover(300);
  const faded = mb.probe(1, 0, 0);
  assert.ok(faded < learned && faded > 0);
  mb.reset();
  assert.equal(mb.probe(1, 0, 0), 0);
});

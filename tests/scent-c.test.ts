import { test } from 'node:test';
import assert from 'node:assert/strict';
import wiring from '../src/simulation/mb-wiring.json';
import { MushroomBody, type MbWiring } from '../src/simulation/mushroom-body.js';
import { createLab } from '../src/simulation/engine.js';
import { PARAM_COUNT } from '../src/simulation/policy.js';

const W = wiring as MbWiring;
const STILL = new Array(PARAM_COUNT).fill(0);

test('C is a look-alike: teaching A leaks to C (generalisation), B goes the other way', () => {
  const mb = new MushroomBody(W);
  for (let i = 0; i < 20; i++) { mb.learn(1, mb.probe(1, 0, 0)); mb.learn(-0.5, mb.probe(0, 1, 0)); }
  const a = mb.probe(1, 0, 0), c = mb.probe(0, 0, 0, 1), b = mb.probe(0, 1, 0);
  assert.ok(a > 0.8 && c > 0.3 && c < a && b < 0, `A ${a} C ${c} B ${b}`);
});

test('interleaved A+ / C− training pulls them apart', () => {
  const mb = new MushroomBody(W);
  for (let i = 0; i < 20; i++) { mb.learn(1, mb.probe(1, 0, 0)); mb.learn(-0.5, mb.probe(0, 1, 0)); }
  for (let i = 0; i < 200; i++) { mb.learn(1, mb.probe(1, 0, 0)); mb.learn(-0.5, mb.probe(0, 0, 0, 1)); }
  assert.ok(mb.probe(1, 0, 0) > 0.3 && mb.probe(0, 0, 0, 1) < 0);
});

test('each dish tastes of its own taste; "which smell is sugar" retastes the dishes', () => {
  const lab = createLab(1, { flies: 1, starterDishes: 'items', policy: STILL });
  let [a, b] = lab.snapshot().items;
  assert.deepEqual([a.taste, b.taste], ['sugar', 'bitter']);
  // Make dish A bitter by hand: eating it must now hurt, whatever the reward odour says.
  lab.editItem(a.uid, { taste: 'bitter' });
  const f = lab.snapshot().fly;
  lab.moveItem(a.uid, f.x, f.z);
  const s = lab.step(1 / 60);
  assert.equal(s.brain.reward, -0.5);
  lab.setRewardOdor('B');
  [a, b] = lab.snapshot().items;
  assert.deepEqual([a.taste, b.taste], ['bitter', 'sugar']);
  assert.equal(lab.editItem(lab.addItem('rock', 10, 10)!, { taste: 'sugar' }), false, 'rocks have no taste');
});

test('teaching with a chosen pair and testing memory against every rival', () => {
  const lab = createLab(2, { flies: 1, policy: STILL });
  lab.condition(40, { sugar: 'A', bitter: 'C' });
  const ev = lab.evaluate();
  assert.deepEqual(ev.pairs.map((p) => p.rival), ['B', 'C']);
  const vsC = ev.pairs.find((p) => p.rival === 'C')!;
  assert.ok(vsC.trainedSuccess > 0.9, `A vs C after A+/C− teaching: ${vsC.trainedSuccess}`);
  assert.ok(lab.snapshot().brain.valueC < 0);
});

test('a C dish smells of C (and only C)', () => {
  const lab = createLab(3, { flies: 1, starterDishes: 'items', policy: STILL });
  for (const it of lab.snapshot().items) lab.removeItem(it.uid);
  const f = lab.snapshot().fly;
  lab.addItem('food-c', f.x, f.z + 2);
  const s = lab.snapshot().sensors;
  assert.ok(s.c![0] > 0.5 && s.left[0] === 0 && s.left[1] === 0);
});

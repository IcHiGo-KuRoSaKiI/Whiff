import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLab } from '../src/simulation/engine.js';
import { PARAM_COUNT } from '../src/simulation/policy.js';

const WALKER = new Array(PARAM_COUNT).fill(0);
const appLab = (seed = 1, flies = 3) => createLab(seed, { flies, starterDishes: 'items', policy: WALKER });

test('starter dishes as items: same spots, full food, they smell, no base sources left', () => {
  const s = appLab().snapshot();
  assert.equal(s.sources.length, 0);
  assert.deepEqual(s.items.map((it) => [it.kind, it.x, it.z, it.foodPortions]), [['food-a', -7, -1, 6], ['food-b', 7, -1, 6]]);
  // Food carries its scent: a fly placed near dish A smells A.
  const lab = appLab();
  lab.moveItem(lab.snapshot().items[0].uid, 0, 4);
  assert.ok(lab.snapshot().sensors.left[0] > 0.5, 'food A smells of A');
});

test('moveItem obeys bounds and spacing and refuses without changing anything', () => {
  const lab = appLab();
  const [a, b] = lab.snapshot().items;
  assert.equal(lab.moveItem(a.uid, 50, -50), true);
  assert.deepEqual([lab.snapshot().items[0].x, lab.snapshot().items[0].z], [15, -15]);
  assert.equal(lab.moveItem(a.uid, b.x + 0.5, b.z), false, 'too close to dish B');
  assert.deepEqual([lab.snapshot().items[0].x, lab.snapshot().items[0].z], [15, -15]);
  assert.equal(lab.moveItem('item-999', 0, 0), false);
  assert.equal(lab.moveItem(a.uid, Number.NaN, 0), false);
});

test('editItem changes portions and scent within the same family only', () => {
  const lab = appLab();
  const [a] = lab.snapshot().items;
  assert.equal(lab.editItem(a.uid, { foodPortions: 2 }), true);
  assert.equal(lab.editItem(a.uid, { kind: 'food-b' }), true);
  assert.deepEqual([lab.snapshot().items[0].kind, lab.snapshot().items[0].foodPortions], ['food-b', 2]);
  assert.equal(lab.editItem(a.uid, { kind: 'rock' }), false);
  assert.equal(lab.editItem(a.uid, { kind: 'scent-a' }), false);
  assert.equal(lab.editItem(a.uid, { foodPortions: 7 }), false);
  assert.equal(lab.editItem(a.uid, { foodPortions: 1.5 }), false);
  const scent = lab.addItem('scent-a', 0, -10)!;
  assert.equal(lab.editItem(scent, { foodPortions: 3 }), false, 'scent has no food');
  assert.equal(lab.editItem(scent, { kind: 'scent-b' }), true);
});

test('with every dish removed, teaching, testing, stepping and flies all still work', () => {
  const lab = appLab(5, 3);
  for (const it of lab.snapshot().items) lab.removeItem(it.uid);
  assert.equal(lab.snapshot().items.length, 0);
  lab.condition(20);
  assert.ok(lab.snapshot().brain.weights[0] > 0.5);
  const ev = lab.evaluate();
  assert.ok(ev.trainedSuccess > 0.9);
  for (let i = 0; i < 300; i++) lab.step(1 / 30);
  const s = lab.snapshot();
  assert.equal(s.totalMeals, 0);
  for (const f of s.flies) assert.ok(Number.isFinite(f.x) && Number.isFinite(f.z));
  assert.ok(lab.addFly());
  lab.swapSources();
  lab.refillFood();
});

test('removing a dish a fly is eating from frees the fly; restore brings it back with its food', () => {
  const lab = appLab(6, 1);
  const f = lab.snapshot().fly;
  const [a] = lab.snapshot().items;
  lab.moveItem(a.uid, f.x, f.z);
  assert.equal(lab.step(1 / 60).behavior, 'feeding');
  const removed = lab.snapshot().items.find((it) => it.uid === a.uid)!;
  lab.removeItem(a.uid);
  for (let i = 0; i < 120; i++) lab.step(1 / 60);
  assert.equal(lab.restoreItem(removed), a.uid);
  assert.equal(lab.snapshot().items.find((it) => it.uid === a.uid)!.foodPortions, removed.foodPortions);
});

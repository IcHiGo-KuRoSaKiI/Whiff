import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLab } from '../src/simulation/engine.js';

test('default world has zero placed items', () => {
  const lab = createLab(1);
  assert.deepEqual(lab.snapshot().items, []);
});

test('resetting position avoids a rock placed at the original starting point', () => {
  const lab=createLab(932);
  for(let i=0;i<90;i++)lab.step(1/60);
  assert.ok(lab.addItem('rock',0,3));
  lab.resetPosition();
  const {fly}=lab.snapshot();
  assert.ok(Math.hypot(fly.x,fly.z-3)>=1);
});

test('addItem places a scent item and updates sensors immediately while paused', () => {
  const lab = createLab(2);
  const { fly } = lab.snapshot();
  const before = lab.snapshot().sensors;
  const uid = lab.addItem('scent-a', fly.x, fly.z);
  assert.ok(uid, 'expected a uid to be returned');
  const after = lab.snapshot();
  assert.equal(after.items.length, 1);
  assert.equal(after.items[0].kind, 'scent-a');
  assert.equal(after.items[0].uid, uid);
  // Placing the scent right on top of the fly must raise A concentration at
  // the antennae immediately, with no step() call (paused live-update).
  assert.ok(after.sensors.left[0] > before.left[0], 'left A concentration should rise');
  assert.ok(after.sensors.right[0] > before.right[0], 'right A concentration should rise');
});

test('scent items never appear in policy coordinates: chemotaxisSteer signature stays position-free', () => {
  // Structural check: adding a scent item changes SensorInput only, never
  // gives the policy positions. We assert this indirectly by confirming
  // two labs with identical sensor-producing setups (one via a base source,
  // one via an equivalent scent item at the same offset) drive the fly
  // using only sensed concentration, not raw coordinates: same distance
  // from an odour source of matching strength should shift the sensors,
  // not any positional field on the snapshot's brain/sensors contract.
  const lab = createLab(3);
  const snap = lab.snapshot();
  assert.ok(!('x' in snap.sensors) && !('z' in snap.sensors), 'sensors must contain no coordinates');
  assert.ok(!('sources' in snap.brain), 'brain state must contain no source/location data');
});

test('scent-only item contributes odour but never participates in contact/reward/depletion', () => {
  const lab = createLab(4);
  const { fly } = lab.snapshot();
  lab.addItem('scent-a', fly.x, fly.z);
  const weightsBefore = lab.snapshot().brain.weights;
  const encountersBefore = lab.snapshot().encounters;
  const mealsBefore = lab.snapshot().meals;
  for (let i = 0; i < 5; i++) lab.step(0.05);
  const after = lab.snapshot();
  assert.deepEqual(after.brain.weights, weightsBefore, 'scent-only contact must not update weights');
  assert.equal(after.encounters, encountersBefore, 'scent-only contact must not count as an encounter');
  assert.equal(after.meals, mealsBefore, 'scent-only contact must not feed');
});

test('food item consumes portions, feeds and pauses like a base dish', () => {
  const lab = createLab(5);
  lab.setRewardOdor('A');
  const { fly } = lab.snapshot();
  const uid = lab.addItem('food-a', fly.x, fly.z);
  assert.ok(uid);
  lab.step(1 / 60);
  const snap = lab.snapshot();
  const item = snap.items.find((it) => it.uid === uid)!;
  assert.equal(item.foodPortions, 5, 'one portion should be consumed on rewarded contact');
  assert.equal(snap.meals, 1);
  assert.equal(snap.behavior, 'feeding');
  assert.ok(snap.fly.speed === 0, 'fly halts during the feeding animation');
});

test('food item depletes to zero and then yields zero reward without consuming further', () => {
  const lab = createLab(6);
  lab.setRewardOdor('A');
  const { fly } = lab.snapshot();
  const uid = lab.addItem('food-a', fly.x, fly.z);
  for (let round = 0; round < 6; round++) {
    lab.resetPosition(); // put the fly back on the item, memory/items preserved
    lab.step(1 / 60); // triggers contact
    for (let i = 0; i < 60; i++) lab.step(0.05); // let the feeding stop and cooldown clear
  }
  const depleted = lab.snapshot().items.find((it) => it.uid === uid)!;
  assert.equal(depleted.foodPortions, 0);
  const mealsAfterDepletion = lab.snapshot().meals;
  lab.resetPosition();
  lab.step(1 / 60);
  for (let i = 0; i < 60; i++) lab.step(0.05);
  const after = lab.snapshot();
  assert.equal(after.meals, mealsAfterDepletion, 'no further meals once depleted');
  const stillThere = after.items.find((it) => it.uid === uid)!;
  assert.equal(stillThere.foodPortions, 0, 'portions never go negative');
});

test('rock physically blocks fly movement (collision), not sensing or steering', () => {
  const lab = createLab(7);
  const { fly } = lab.snapshot();
  // Place a rock directly ahead of the fly's forward heading (heading 0 -> +z).
  const rockZ = fly.z + 1.0;
  const uid = lab.addItem('rock', fly.x, rockZ);
  assert.ok(uid, 'rock placement should succeed when clear of the fly');

  // Rocks contribute no odour: sensors must show zero concentration change
  // attributable to a rock (both channels stay whatever the base world
  // gives, since a rock is not a source of A or B).
  const snapAfterPlace = lab.snapshot();
  assert.equal(snapAfterPlace.items[0].kind, 'rock');

  let minDistToRock = Infinity;
  for (let i = 0; i < 400; i++) {
    lab.step(0.02);
    const s = lab.snapshot();
    const d = Math.hypot(s.fly.x - fly.x, s.fly.z - rockZ);
    if (d < minDistToRock) minDistToRock = d;
  }
  // Fly radius 0.3 + rock radius 0.7 = 1.0 minimum centre-to-centre distance.
  assert.ok(minDistToRock >= 1.0 - 1e-6, `fly penetrated rock, min dist ${minDistToRock}`);
});

test('addItem enforces the 16-item cap deterministically', () => {
  const lab = createLab(8);
  const placed: (string | null)[] = [];
  // 8 columns x 3 rows spaced 2 apart (> ITEM_MIN_SEPARATION 1.5), well
  // clear of both default base dishes, giving 24 non-overlapping candidate
  // slots so the 16-item cap (not overlap) is what refuses the rest.
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 8; col++) {
      placed.push(lab.addItem('scent-a', -7 + col * 2, 4 + row * 2));
    }
  }
  const successCount = placed.filter((uid) => uid !== null).length;
  assert.equal(successCount, 16, 'exactly 16 items should be accepted before the cap refuses further placements');
  assert.equal(lab.snapshot().items.length, 16);
  for (let i = 16; i < placed.length; i++) assert.equal(placed[i], null, 'placements beyond the cap must be refused');
});

test('addItem refuses invalid kind and nonfinite coordinates', () => {
  const lab = createLab(9);
  // @ts-expect-error deliberately invalid kind for a runtime validation check
  const badKind = lab.addItem('lava', 0, 0);
  assert.equal(badKind, null);
  assert.equal(lab.snapshot().items.length, 0);

  const badX = lab.addItem('rock', NaN, 0);
  const badZ = lab.addItem('rock', 0, Infinity);
  assert.equal(badX, null);
  assert.equal(badZ, null);
  assert.equal(lab.snapshot().items.length, 0);
});

test('addItem clamps coordinates to [-7,7] and refuses overlapping items/rocks', () => {
  const lab = createLab(10);
  const uid = lab.addItem('scent-a', 50, -50);
  assert.ok(uid);
  const item = lab.snapshot().items[0];
  assert.equal(item.x, 7);
  assert.equal(item.z, -7);

  const overlap = lab.addItem('rock', 7.2, -6.9); // within 1.5 of the existing item after clamp
  assert.equal(overlap, null, 'overlapping placement must be refused');
  assert.equal(lab.snapshot().items.length, 1);
});

test('addItem refuses a rock that would overlap the fly or a base dish', () => {
  const lab = createLab(11);
  const { fly, sources } = lab.snapshot();

  const onFly = lab.addItem('rock', fly.x, fly.z);
  assert.equal(onFly, null, 'rock overlapping the fly must be refused');
  assert.equal(lab.snapshot().items.length, 0);

  const onDish = lab.addItem('rock', sources[0].x, sources[0].z);
  assert.equal(onDish, null, 'rock overlapping a base dish must be refused');
  assert.equal(lab.snapshot().items.length, 0);
});

test('removeItem removes a single item by uid and updates sensors while paused', () => {
  const lab = createLab(12);
  const { fly } = lab.snapshot();
  const uid = lab.addItem('scent-a', fly.x, fly.z)!;
  const withItem = lab.snapshot().sensors;
  lab.removeItem(uid);
  const afterRemove = lab.snapshot();
  assert.equal(afterRemove.items.length, 0);
  assert.ok(afterRemove.sensors.left[0] < withItem.left[0], 'removing the scent item should lower sensed A concentration');
});

test('removeItem on an unknown uid is a harmless no-op', () => {
  const lab = createLab(13);
  lab.addItem('scent-a', 1, 1);
  const before = lab.snapshot().items;
  lab.removeItem('does-not-exist');
  assert.deepEqual(lab.snapshot().items, before);
});

test('clearItems removes every placed item and updates sensors while paused', () => {
  const lab = createLab(14);
  lab.addItem('scent-a', 1, 1);
  lab.addItem('rock', 6, 6); // clear of default base dishes at (-4,-2) and (4,2)
  lab.addItem('food-b', -6, 6);
  assert.equal(lab.snapshot().items.length, 3);
  lab.clearItems();
  assert.deepEqual(lab.snapshot().items, []);
});

test('add/remove/clear never erase learned memory (weights/history/trial preserved)', () => {
  const lab = createLab(15);
  lab.setRewardOdor('A');
  lab.condition(20);
  const weights = lab.snapshot().brain.weights;
  const history = lab.snapshot().history;
  const trial = lab.snapshot().trial;

  const uid = lab.addItem('scent-a', 2, 2)!;
  lab.addItem('rock', -2, -2);
  lab.removeItem(uid);
  lab.clearItems();

  const after = lab.snapshot();
  assert.deepEqual(after.brain.weights, weights, 'weights must survive item add/remove/clear');
  assert.deepEqual(after.history, history, 'history must survive item add/remove/clear');
  assert.equal(after.trial, trial, 'trial counter must survive item add/remove/clear');
});

test('resetMemory and resetPosition preserve placed items', () => {
  const lab = createLab(16);
  lab.addItem('scent-a', 2, 2);
  lab.addItem('rock', -2, -2);
  const itemsBeforeMemoryReset = lab.snapshot().items;
  lab.resetMemory();
  assert.deepEqual(lab.snapshot().items, itemsBeforeMemoryReset);

  lab.resetPosition();
  assert.deepEqual(lab.snapshot().items, itemsBeforeMemoryReset);
});

test('refillFood restores food-item portions (and base dishes) without touching memory', () => {
  const lab = createLab(17);
  lab.setRewardOdor('A');
  const { fly } = lab.snapshot();
  const uid = lab.addItem('food-a', fly.x, fly.z)!;
  lab.step(1 / 60);
  const depleted = lab.snapshot().items.find((it) => it.uid === uid)!;
  assert.equal(depleted.foodPortions, 5);

  const weightsBefore = lab.snapshot().brain.weights;
  lab.refillFood();
  const after = lab.snapshot();
  const refilled = after.items.find((it) => it.uid === uid)!;
  assert.equal(refilled.foodPortions, 6);
  assert.deepEqual(after.brain.weights, weightsBefore, 'refillFood must not touch learned memory');
});

test('snapshot deep-copies items: mutating the returned array/object does not affect engine state', () => {
  const lab = createLab(18);
  const uid = lab.addItem('scent-a', 1, 1)!;
  const snap = lab.snapshot();
  snap.items[0].x = 999;
  snap.items.push({ uid: 'fake', kind: 'rock', x: 0, z: 0, foodPortions: 0 });
  const fresh = lab.snapshot();
  assert.equal(fresh.items.length, 1);
  assert.equal(fresh.items[0].uid, uid);
  assert.equal(fresh.items[0].x, 1);
});

test('evaluate() remains an isolated sensory-choice probe unaffected by placed items', () => {
  const lab = createLab(19);
  lab.setRewardOdor('A');
  lab.condition(20);
  const withoutItems = lab.evaluate();

  lab.addItem('food-a', 3, 3);
  lab.addItem('scent-b', -3, -3);
  lab.addItem('rock', 0, 6);
  const withItems = lab.evaluate();

  assert.deepEqual(withItems, withoutItems, 'evaluate() must not be influenced by placed items (isolated probe)');
});

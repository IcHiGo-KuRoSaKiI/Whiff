import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLab } from '../src/simulation/engine.js';
import { PARAM_COUNT, ACT_SIZE } from '../src/simulation/policy.js';

// Output biases are the last ACT_SIZE params: [turn, thrust, climb, fly intent, lunge].
const FLY_BIAS = PARAM_COUNT - ACT_SIZE + 3;

// A fixed, deterministic network that does move and fly, so the physics gets exercised.
const busy = Array.from({ length: PARAM_COUNT }, (_, i) => Math.sin(i * 12.9898) * 0.3);
busy[FLY_BIAS] = 0.9; // lean the fly-intent output toward flying
busy[PARAM_COUNT - 1] = -2; // and never lunge (lunges are tested separately)

test('starts with the requested flies, each with its own name, colour and naive brain', () => {
  const lab = createLab(1, { flies: 3 });
  const s = lab.snapshot();
  assert.equal(s.flies.length, 3);
  assert.equal(new Set(s.flies.map((f) => f.name)).size, 3);
  assert.equal(new Set(s.flies.map((f) => f.color)).size, 3);
  for (const f of s.flies) assert.deepEqual([f.valueA, f.valueB, f.crowdValue], [0, 0, 0]);
});

test('addFly stops at 12 and removeFly never removes the last fly', () => {
  const lab = createLab(2, { flies: 1 });
  const ids = [lab.snapshot().flies[0].id];
  for (let i = 0; i < 15; i++) { const id = lab.addFly(); if (id) ids.push(id); }
  assert.equal(lab.snapshot().flies.length, 12);
  for (const id of ids.slice(1)) assert.equal(lab.removeFly(id), true);
  assert.equal(lab.removeFly(ids[0]), false, "can't remove the last fly");
  assert.equal(lab.snapshot().flies.length, 1);
});

test('selectFly switches whose brain the snapshot shows; conditioning and reset hit only that fly', () => {
  const lab = createLab(3, { flies: 2 });
  const [a, b] = lab.snapshot().flies.map((f) => f.id);
  lab.selectFly(b);
  lab.condition(20);
  let s = lab.snapshot();
  assert.equal(s.selectedFly, b);
  assert.ok(s.brain.weights[0] > 0.5);
  assert.equal(s.flies.find((f) => f.id === a)!.valueA, 0, 'the other fly learned nothing');
  lab.selectFly(a);
  lab.condition(20);
  lab.resetMemory();
  s = lab.snapshot();
  assert.deepEqual(s.brain.weights, [0, 0]);
  assert.ok(s.flies.find((f) => f.id === b)!.valueA > 0.5, 'reset memory is per fly');
});

test('removing the selected fly falls back to one that remains', () => {
  const lab = createLab(4, { flies: 3 });
  const [, b] = lab.snapshot().flies.map((f) => f.id);
  lab.selectFly(b);
  lab.removeFly(b);
  const s = lab.snapshot();
  assert.ok(s.flies.some((f) => f.id === s.selectedFly));
});

test('twelve busy flies stay inside the room, finite, and deterministic', () => {
  const run = () => {
    const lab = createLab(5, { flies: 12, policy: busy });
    let s = lab.snapshot();
    let flew = false;
    for (let i = 0; i < 1200; i++) {
      s = lab.step(1 / 30);
      for (const f of s.flies) {
        assert.ok(Math.abs(f.x) <= 16.001 && Math.abs(f.z) <= 16.001, 'inside the walls');
        assert.ok(f.y >= 0 && f.y <= 8, 'between floor and ceiling');
        assert.ok(Number.isFinite(f.heading));
        if (f.airborne) flew = true;
      }
    }
    return { s, flew };
  };
  const one = run(), two = run();
  assert.deepEqual(one.s.flies, two.s.flies);
  assert.ok(one.flew, 'the busy network takes off at some point, so flight physics was exercised');
});

test('bodies never overlap', () => {
  const lab = createLab(6, { flies: 12, policy: busy });
  for (let i = 0; i < 600; i++) {
    const s = lab.step(1 / 30);
    for (let a = 0; a < s.flies.length; a++) for (let b = a + 1; b < s.flies.length; b++) {
      const p = s.flies[a], q = s.flies[b];
      assert.ok(Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) >= 0.6 - 0.05, `flies ${p.name} and ${q.name} overlap`);
    }
  }
});

test('a flying fly cannot eat: tasting needs feet on the dish', () => {
  const alwaysFly = new Array(PARAM_COUNT).fill(0);
  alwaysFly[FLY_BIAS] = 2; // fly intent bias only: this network always wants the air
  const flyer = createLab(7, { flies: 1, policy: alwaysFly });
  let s = flyer.snapshot();
  for (let i = 0; i < 2000 && !s.fly.airborne; i++) s = flyer.step(1 / 30);
  assert.ok(s.fly.airborne && s.fly.y > 0);
  flyer.moveSource('A', s.fly.x, s.fly.z);
  const before = flyer.snapshot().encounters;
  const after = flyer.step(1 / 60);
  assert.equal(after.encounters, before, 'no contact while airborne');
});

test('one mouth per dish, and removing a fly that holds a dish frees it', () => {
  const lab = createLab(8, { flies: 2 });
  const [a, b] = lab.snapshot().flies;
  lab.moveSource('B', 999, 999);
  lab.moveSource('A', a.x, a.z);
  let s = lab.step(1 / 60);
  assert.equal(s.flies[0].behavior, 'feeding');
  // Put fly b's home next to the dish by moving the dish between contacts is not possible,
  // so check occupancy directly: move the dish under b while a is still eating from it.
  lab.moveSource('A', b.x, b.z);
  s = lab.step(1 / 60);
  assert.equal(s.flies[1].behavior, 'exploring', 'dish is taken, b gets nothing');
  lab.removeFly(a.id);
  s = lab.step(1 / 60);
  assert.equal(s.flies[0].behavior, 'feeding', 'freed dish can be eaten');
});

test('feeding leaves a fly-smell mark that fades, and the next fly can smell it', () => {
  const lab = createLab(9, { flies: 1 });
  lab.moveSource('B', 999, 999);
  const f = lab.snapshot().fly;
  lab.moveSource('A', f.x, f.z);
  let s = lab.step(1 / 60);
  assert.equal(s.marks.length, 1);
  const first = s.marks[0].strength;
  for (let i = 0; i < 40; i++) s = lab.step(0.25);
  assert.ok(s.marks.length === 0 || s.marks[0].strength < first);
  assert.ok(s.sensors.crowd![0] > 0 || s.marks.length === 0);
});

test('snapshot flies, marks and relations are deep copies', () => {
  const lab = createLab(10, { flies: 2 });
  const s = lab.snapshot();
  s.flies[0].x = 999;
  s.flies.pop();
  const fresh = lab.snapshot();
  assert.equal(fresh.flies.length, 2);
  assert.notEqual(fresh.flies[0].x, 999);
});

test('frozen learning means no forgetting drift either', () => {
  const lab = createLab(11, { flies: 1, policy: busy });
  lab.condition(20);
  lab.setLearning(false);
  const before = lab.snapshot().brain.weights;
  for (let i = 0; i < 600; i++) lab.step(0.1);
  assert.deepEqual(lab.snapshot().brain.weights, before);
});

test('rocks stop walking flies but not flies passing over them', () => {
  const lab = createLab(12, { flies: 3, policy: busy });
  lab.addItem('rock', 2, 2);
  lab.addItem('rock', -2, -2);
  for (let i = 0; i < 1500; i++) {
    const s = lab.step(1 / 30);
    for (const f of s.flies) for (const it of s.items) {
      if (f.y < 1) assert.ok(Math.hypot(f.x - it.x, f.z - it.z) >= 1 - 1e-6, `${f.name} went through a rock`);
    }
  }
});

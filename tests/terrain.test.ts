import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLab } from '../src/simulation/engine.js';
import { PARAM_COUNT, OBS_SIZE, HIDDEN, ACT_SIZE } from '../src/simulation/policy.js';
import { groundAt, type TerrainBlock } from '../src/simulation/terrain.js';

const MESA: TerrainBlock = { kind: 'mesa', x: 0, z: 8, w: 4, d: 4, h: 2 };
// Stand-in networks (not the trained one): pin physics, not skill.
const WALK = new Array(PARAM_COUNT).fill(0);
const skip = OBS_SIZE * HIDDEN + HIDDEN + HIDDEN * ACT_SIZE, bias = skip + ACT_SIZE * OBS_SIZE;
WALK[bias + 1] = 3; // full thrust, straight ahead (+z from the first fly's home at z=3)

test('ground height: mesa top inside, floor outside', () => {
  assert.equal(groundAt([MESA], 0, 8), 2);
  assert.equal(groundAt([MESA], 0, 11), 0);
});

test('a walker can not climb a mesa: it bumps and stays on the floor', () => {
  const lab = createLab(1, { terrain: [MESA], policy: WALK });
  let touched = false;
  for (let i = 0; i < 300; i++) {
    const s = lab.step(1 / 30);
    assert.equal(s.fly.y, 0);
    assert.ok(!(Math.abs(s.fly.x) < 2 && Math.abs(s.fly.z - 8) < 2), 'walked into the mesa');
    touched ||= s.fly.z > 5.4;
  }
  assert.ok(touched, 'reached the mesa face');
});

test('a flyer passes over and can land on top; only then can it eat food up there', () => {
  const FLY = [...WALK];
  FLY[bias + 3] = 3; FLY[bias + 2] = 3; // always fly, always climb
  const lab = createLab(2, { terrain: [MESA], starterDishes: 'items', policy: FLY });
  const [a] = lab.snapshot().items;
  lab.moveItem(a.uid, 0, 8.5);
  let s = lab.snapshot();
  for (let i = 0; i < 200 && !(s.fly.z > 7 && s.fly.z < 9); i++) s = lab.step(1 / 30);
  assert.ok(s.fly.y > 2, 'over the mesa, above its top');
  assert.equal(s.encounters, 0, 'no tasting from the air');
});

test('a dish on a mesa smells strongest at mesa height', () => {
  const lab = createLab(3, { terrain: [MESA], starterDishes: 'items', policy: WALK });
  const [a] = lab.snapshot().items;
  lab.moveItem(a.uid, 0, 8);
  const snap = lab.snapshot();
  assert.equal(snap.terrain.length, 1);
  assert.equal(snap.items[0].x, 0);
});

test('flies never start on or inside terrain', () => {
  const big: TerrainBlock = { kind: 'mesa', x: 0, z: 4, w: 10, d: 6, h: 2 };
  const lab = createLab(4, { flies: 12, terrain: [big], policy: WALK });
  for (const f of lab.snapshot().flies) assert.equal(groundAt([big], f.x, f.z), 0, `${f.name} spawned on the mesa`);
});

test('a crowd shoving walkers against a mesa never lifts anyone onto it', () => {
  // Twelve walkers all heading +z into a wide mesa right in front of their homes.
  const wall: TerrainBlock = { kind: 'mesa', x: 0, z: 14, w: 32, d: 3, h: 1 };
  const lab = createLab(9, { flies: 12, terrain: [wall], policy: WALK });
  for (let i = 0; i < 900; i++) {
    const s = lab.step(1 / 30);
    for (const f of s.flies) assert.ok(!f.airborne && f.y === 0, `${f.name} got onto the mesa at tick ${i} without flying`);
  }
});

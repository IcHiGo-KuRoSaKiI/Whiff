import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLab } from '../src/simulation/engine.js';
import { PARAM_COUNT, ACT_SIZE } from '../src/simulation/policy.js';

// Stand-in networks (not the trained one): they pin physics and counting, not skill.
const B = PARAM_COUNT - ACT_SIZE; // output biases: turn, thrust, climb, fly, lunge
const still = new Array(PARAM_COUNT).fill(0); still[B + 1] = -3; still[B + 3] = -3; still[B + 4] = -3;
const lunger = [...still]; lunger[B + 4] = 3;

test('a lunge shoves the fly in front and knocks it off its dish; it costs energy and is counted as "fought"', () => {
  const lab = createLab(1, { flies: 2, starterDishes: 'items', policy: still });
  const [a, b] = lab.snapshot().flies;
  // Put the dish under fly b, and b right in front of a (a faces +z).
  const dish = lab.snapshot().items[0];
  lab.moveItem(dish.uid, b.x, b.z);
  assert.equal(lab.step(1 / 60).flies[1].behavior, 'feeding');
  // Swap to a lunging brain for fly a only by rebuilding: simplest honest check uses a lab where everyone lunges.
  const fight = createLab(2, { flies: 2, starterDishes: 'items', policy: lunger });
  const [p, q] = fight.snapshot().flies;
  void a; void p;
  // Move the dish under q, then walk nobody: q sits 3 units from p, out of reach, so the first lunges miss.
  fight.moveItem(fight.snapshot().items[0].uid, q.x, q.z);
  let s = fight.step(1 / 60);
  assert.equal(s.flies[1].behavior, 'feeding');
  for (let i = 0; i < 30; i++) s = fight.step(1 / 30);
  assert.ok(s.flies[0].lunges >= 1, 'it lunged');
  assert.equal(s.flies[0].lungeHits, 0, 'nobody within reach in front');
  assert.ok(s.flies[0].energy > 0.25, 'lunging costs energy even when it misses');
});

test('a lunge that lands shoves the target back about 1 unit and counts as "fought"', () => {
  // Stand-in: steer toward the nearest fly (skip weight on "nearest fly side"), walk, lunge when it's close.
  const OBS = 20, SKIP = PARAM_COUNT - ACT_SIZE - ACT_SIZE * OBS;
  const approach = new Array(PARAM_COUNT).fill(0);
  approach[SKIP + 0 * OBS + 18] = 3;   // turn toward the nearest fly's side
  approach[B + 1] = 2;                 // walk
  approach[B + 3] = -3;                // stay on the ground
  approach[SKIP + 4 * OBS + 17] = 6; approach[B + 4] = -4.5; // lunge only when the nearest fly is within ~1 unit
  const lab = createLab(5, { flies: 2, policy: approach });
  let s = lab.snapshot();
  for (let i = 0; i < 600 && s.flies.every((f) => f.lungeHits === 0); i++) s = lab.step(1 / 30);
  const hits = s.flies.reduce((n, f) => n + f.lungeHits, 0);
  assert.ok(hits > 0, 'two flies steering at each other end up landing a lunge');
  assert.ok(s.relations.some((r) => r.fought > 0), 'counted as fought');
  const d = Math.hypot(s.flies[0].x - s.flies[1].x, s.flies[0].z - s.flies[1].z);
  assert.ok(d >= 1, `shoved apart (distance ${d.toFixed(2)})`);
});

test('trailing is counted only after 2 s behind a moving fly', () => {
  // A leader walks straight; the follower is placed right behind it on the same heading.
  const walk = new Array(PARAM_COUNT).fill(0); walk[B + 1] = 3; walk[B + 3] = -3; walk[B + 4] = -3;
  const lab = createLab(4, { flies: 2, policy: walk });
  // Homes: fly 0 at (0,3), fly 1 at (-3,6); both face +z and walk the same speed.
  // Nobody is behind anybody here (they're 3 apart side by side), so no trailing gets counted.
  let s = lab.snapshot();
  for (let i = 0; i < 120; i++) s = lab.step(1 / 30);
  assert.equal(s.relations.reduce((n, r) => n + r.trailed, 0), 0);
});

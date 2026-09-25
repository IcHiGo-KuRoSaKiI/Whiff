// Satiety and the whole-brain link. The whole-brain model runs in a worker in
// the app; here we feed the engine synthetic readouts, which is exactly the
// interface the worker drives (applyWholeBrain), so these stay deterministic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLab as createRealLab } from '../src/simulation/engine.js';
import { PARAM_COUNT } from '../src/simulation/policy.js';

const WALKER = new Array(PARAM_COUNT).fill(0);
const createLab = (seed: number, opts: { satiety?: boolean } = {}) => createRealLab(seed, { policy: WALKER, ...opts });

/** Put the selected fly back home on a fresh sweet dish and let it touch down. */
function sitOnSugar(lab: ReturnType<typeof createLab>) {
  lab.setRewardOdor('A');
  lab.resetPosition();
  const { fly } = lab.snapshot();
  const uid = lab.addItem('food-a', fly.x, fly.z)!;
  lab.step(1 / 60);
  return uid;
}
const idle = (lab: ReturnType<typeof createLab>, seconds: number) => { for (let t = 0; t < seconds; t += 0.05) lab.step(0.05); };

test('satiety: a fly eats until full, refuses food while full, and eats again once hungry', () => {
  const lab = createLab(11);
  let meals = 0;
  for (let round = 0; round < 5; round++) {
    lab.clearItems(); sitOnSugar(lab);
    idle(lab, 2);
    meals = lab.snapshot().meals;
  }
  // Starts at hunger 0.6; each bite takes 0.25 off; full below 0.15 -> exactly two bites.
  assert.equal(meals, 2, 'two bites, then full');
  const me = lab.snapshot().flies.find((f) => f.id === lab.snapshot().selectedFly)!;
  assert.equal(me.full, true);
  assert.match(lab.snapshot().lastEvent, /full, not eating/);
  lab.clearItems(); // nothing to eat while it digests
  idle(lab, 32); // digest: hunger climbs back above 0.4
  lab.clearItems(); sitOnSugar(lab);
  assert.equal(lab.snapshot().meals, 3, 'hungry again, it eats');
});

test('satiety off keeps the old eat-every-time behaviour', () => {
  const lab = createLab(11, { satiety: false });
  for (let round = 0; round < 5; round++) { lab.clearItems(); sitOnSugar(lab); idle(lab, 2); }
  assert.equal(lab.snapshot().meals, 5);
});

test('linked fly: sugar is tasted, but the bite waits for MN9', () => {
  const lab = createLab(12);
  lab.linkWholeBrain(lab.snapshot().selectedFly);
  sitOnSugar(lab);
  const link = lab.wholeBrainLink()!;
  assert.equal(link.sugar, 1);
  assert.equal(link.bitter, 0);
  assert.equal(link.waitingForMn9, true);
  assert.equal(lab.snapshot().behavior, 'tasting');
  assert.equal(lab.snapshot().meals, 0, 'no bite before the brain decides');

  lab.applyWholeBrain({ mn9Hz: 5, gfLHz: 0, gfRHz: 0 }); // below threshold: still waiting
  lab.step(0.05);
  assert.equal(lab.snapshot().meals, 0);

  lab.applyWholeBrain({ mn9Hz: 80, gfLHz: 0, gfRHz: 0 }); // MN9 fires: proboscis out
  lab.step(0.05);
  assert.equal(lab.snapshot().meals, 1);
  assert.equal(lab.snapshot().behavior, 'feeding');
  assert.match(lab.snapshot().lastEvent, /MN9 fired/);
});

test('linked fly: if MN9 never fires there is no bite', () => {
  const lab = createLab(13);
  lab.linkWholeBrain(lab.snapshot().selectedFly);
  sitOnSugar(lab);
  lab.applyWholeBrain({ mn9Hz: 3, gfLHz: 0, gfRHz: 0 }); // e.g. bitter vetoed it
  idle(lab, 1.2);
  assert.equal(lab.snapshot().meals, 0);
  assert.match(lab.snapshot().lastEvent, /never fired/);
});

test('linked fly: the giant fibre aborts a meal and launches an escape', () => {
  const lab = createLab(14);
  lab.linkWholeBrain(lab.snapshot().selectedFly);
  sitOnSugar(lab);
  const heading0 = lab.snapshot().fly.heading;
  lab.applyWholeBrain({ mn9Hz: 0, gfLHz: 95, gfRHz: 70 });
  lab.step(0.05);
  assert.equal(lab.snapshot().behavior, 'escaping');
  assert.match(lab.snapshot().lastEvent, /Giant fibre fired/);
  lab.applyWholeBrain(null);
  idle(lab, 0.3);
  const s = lab.snapshot();
  assert.equal(s.fly.airborne, true, 'it takes off');
  assert.ok(s.fly.heading < heading0, 'looming on the left: it veers right (negative turn)');
  assert.equal(s.meals, 0);
});

test('pokes drive the looming input on the right side; unlinked labs ignore them', () => {
  const lab = createLab(15);
  lab.poke('left');
  assert.equal(lab.wholeBrainLink(), null);
  lab.linkWholeBrain(lab.snapshot().selectedFly);
  lab.poke('right');
  lab.step(0.05);
  const link = lab.wholeBrainLink()!;
  assert.equal(link.loomR, 1);
  assert.ok(link.loomL < 0.01);
  idle(lab, 1);
  assert.ok(lab.wholeBrainLink()!.loomR < 0.05, 'looming fades after the poke');
});

test('removing the linked fly unlinks it', () => {
  const lab = createLab(16, {});
  const second = lab.addFly()!;
  lab.linkWholeBrain(second);
  assert.equal(lab.wholeBrainLink()!.flyId, second);
  lab.removeFly(second);
  assert.equal(lab.wholeBrainLink(), null);
});

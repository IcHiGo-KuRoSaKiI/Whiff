import { test } from 'node:test';
import assert from 'node:assert/strict';
import wiring from '../src/simulation/mb-wiring.json';

test('extracted FlyWire circuit matches the expected counts', () => {
  const c = wiring.counts;
  assert.equal(c.orn, 1134);
  assert.equal(c.ornTypes, 53);
  assert.equal(c.upn, 139);
  assert.equal(c.kc, 2597);
  assert.equal(c.mbon, 48);
  assert.equal(c.dan, 165);
  assert.equal(c.ornPnEdges, 3243);
  assert.equal(wiring.pnKc.length / 3, 12729);
  assert.equal(wiring.kcMbon.length / 3, 23574);
  assert.equal(wiring.glomeruli.length, 53);
  assert.equal(wiring.glomeruli[wiring.da1], 'DA1', 'cVA needs its real receptor channel');
  assert.equal(wiring.kcApl.length, 2597);
  assert.equal(wiring.mbons.length, 48);
});

test('teacher clusters give the textbook valence for well-studied output neurons', () => {
  const sign = (t: string) => wiring.mbons.find((m) => m.type === t)!.sign;
  assert.equal(sign('MBON11'), 1, 'MBON11 (γ1pedc) is PPL1-taught, an approach neuron');
  assert.equal(sign('MBON01'), -1, 'MBON01 (γ5β′2a) is PAM-taught, an avoid neuron');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import policy from '../src/simulation/policy.json';
import { runEpisode } from '../scripts/episode.js';
import { PARAM_COUNT } from '../src/simulation/policy.js';

// Held-out seeds: never used in training (training draws < 800,000; validation uses 900,000+).
const HELD_OUT = [1_234_567, 2_345_678, 3_456_789, 4_567_890, 5_678_901, 6_789_012];
const mean = (params: ArrayLike<number>) => HELD_OUT.reduce((s, seed) => s + runEpisode(params, seed).bites, 0) / HELD_OUT.length;

test('the shipped movement network has the right shape', () => {
  assert.equal(policy.params.length, PARAM_COUNT);
});

test('the trained movement network finds more food than an untrained one on held-out worlds', () => {
  const trained = mean(policy.params);
  const zero = mean(new Array(PARAM_COUNT).fill(0));
  let r = 11;
  const rand = () => (r = (r * 16807) % 2147483647) / 2147483647;
  const random = mean(Array.from({ length: PARAM_COUNT }, () => (rand() * 2 - 1) * 0.3));
  console.log(`bites per fly per 40 s, held-out: trained ${trained.toFixed(2)}, all-zero ${zero.toFixed(2)}, random ${random.toFixed(2)}`);
  assert.ok(trained > zero && trained > random);
});

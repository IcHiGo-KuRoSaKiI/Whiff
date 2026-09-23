import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HIDDEN_SHAPES,
  START_PRESETS,
  anomalyThreshold,
  assignPileName,
  carving,
  countRgbColours,
  createPrototypes,
  createStartPreset,
  learnCompetitive,
  nearestDistance,
  percentile,
  quantizeRgb,
  revealedStream,
  scorePileNames,
  sunsetPicture,
  type Prototypes,
} from '../src/learning/competitive.js';

function trainedDefault(steps = 150): Prototypes {
  let protos = createPrototypes(3, 3);
  const next = revealedStream(3 * 31);
  for (let i = 0; i < steps; i++) protos = learnCompetitive(protos, next().pattern).after;
  return protos;
}

test('anomaly threshold is the requested percentile of nearest prototype distances', () => {
  const protos = trainedDefault();
  const next = revealedStream(7001);
  const normal = Array.from({ length: 300 }, () => next().pattern);
  const distances = normal.map((pattern) => nearestDistance(protos, pattern));
  assert.equal(anomalyThreshold(protos, normal, 0.95), percentile(distances, 0.95));
  assert.ok(normal.filter((pattern) => nearestDistance(protos, pattern) <= anomalyThreshold(protos, normal)).length >= 285);
  assert.equal(percentile([], 0.95), 0);
  assert.equal(percentile([3, 1, 2], -1), 1);
  assert.equal(percentile([3, 1, 2], 2), 3);
});

test('assigning a pile name keeps each name unique', () => {
  assert.deepEqual(assignPileName([0, 1, null], 2, 1), [0, null, 1]);
  assert.deepEqual(assignPileName([0, null, 1], 1, 2), [0, 2, 1]);
});

test('three pile names score 300 fresh patterns against hidden truth', () => {
  const protos = trainedDefault();
  let names: Array<number | null> = [null, null, null];
  HIDDEN_SHAPES.forEach((shape, hidden) => {
    const distances = protos.weights.map((w) => w.reduce((sum, wi, i) => sum + (shape.pixels[i] - wi) ** 2, 0));
    names = assignPileName(names, distances.indexOf(Math.min(...distances)), hidden);
  });
  const next = revealedStream(8101);
  const score = scorePileNames(protos, names, Array.from({ length: 300 }, () => next()));
  assert.equal(score.total, 300);
  assert.equal(score.correct, 300);
  assert.equal(score.accuracy, 1);
  assert.equal(scorePileNames(protos, names, []).accuracy, 0);
});

test('named starts deliberately produce a clean, merged, and dead-neuron run', () => {
  const outcomes = Object.fromEntries(START_PRESETS.map((preset) => {
    let protos = createStartPreset(preset.id);
    const next = revealedStream(93);
    const owners: number[] = [], hidden: number[] = [];
    for (let i = 0; i < 150; i++) {
      const sample = next();
      const step = learnCompetitive(protos, sample.pattern);
      protos = step.after;
      owners.push(step.winner);
      hidden.push(sample.hidden);
    }
    return [preset.id, carving(owners, hidden, 3)];
  }));
  assert.deepEqual([outcomes.good.dead, outcomes.good.merged, outcomes.good.split], [[], [], []]);
  assert.deepEqual(outcomes['same-shape'].merged, [0]);
  assert.deepEqual(outcomes['same-shape'].dead, []);
  assert.deepEqual(outcomes['far-away'].dead, [2]);
  assert.deepEqual(outcomes['far-away'].merged, [1]);
  assert.throws(() => createStartPreset('missing' as never), RangeError);
});

test('procedural sunset has measured colours and quantizes to every requested palette size', () => {
  const sunset = sunsetPicture();
  assert.deepEqual([sunset.width, sunset.height, sunset.pixels.length], [96, 64, 96 * 64 * 3]);
  assert.equal(countRgbColours(sunset.pixels), 1457);
  for (const colours of [3, 8, 16]) {
    const first = quantizeRgb(sunset, colours);
    const second = quantizeRgb(sunset, colours);
    assert.equal(first.sourceColours, 1457);
    assert.equal(first.outputColours, colours);
    assert.equal(first.palette.length, colours);
    assert.deepEqual(first, second, `${colours}-colour result must be deterministic`);
  }
});

test('RGB helpers reject malformed pictures and impossible palette requests', () => {
  assert.throws(() => sunsetPicture(1, 64), RangeError);
  assert.throws(() => countRgbColours([1, 2]), RangeError);
  const sunset = sunsetPicture(4, 4);
  assert.throws(() => quantizeRgb({ ...sunset, width: 3 }, 3), RangeError);
  assert.throws(() => quantizeRgb(sunset, 0), RangeError);
  assert.throws(() => quantizeRgb(sunset, 3, 0), RangeError);
});

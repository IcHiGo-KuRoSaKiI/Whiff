import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HIDDEN_SHAPES,
  anomalyThreshold,
  assignPileName,
  createPrototypes,
  learnCompetitive,
  nearestDistance,
  percentile,
  revealedStream,
  scorePileNames,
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

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeLayout, decodeWiring, mulberry32, WholeBrain } from '../src/simulation/whole-brain.js';
import type { BrainActivity, BrainGroup, BrainMeta, BrainWiring } from '../src/simulation/whole-brain-types.js';

const dir = new URL('../public/brain/', import.meta.url);
const readBuf = (name: string): ArrayBuffer => {
  const b = readFileSync(new URL(name, dir));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const meta = JSON.parse(readFileSync(new URL('brain-783.json', dir), 'utf8')) as BrainMeta;
const ref = JSON.parse(readFileSync(new URL('brain-783-ref.json', dir), 'utf8')) as {
  seconds: number;
  conditions: Record<string, { stim: Partial<Record<BrainGroup, number>>; mn9Hz: number[]; gfLHz: number[]; gfRHz: number[]; totalSpikes: number[] }>;
};
const wiring: BrainWiring = decodeWiring(readBuf('brain-783.bin'));

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Runs `seconds` of brain time in 100 ms windows; returns summed rates (Hz over the whole run) and spikes. */
function run(stim: Partial<Record<BrainGroup, number>>, seed: number, seconds = 1) {
  const brain = new WholeBrain(wiring, meta, seed);
  for (const [k, hz] of Object.entries(stim)) brain.setInput(k as BrainGroup, hz);
  const windows = Math.round(seconds * 10);
  const rate = { mn9: 0, gfL: 0, gfR: 0 };
  let total = 0;
  const t0 = performance.now();
  for (let w = 0; w < windows; w++) {
    const a = brain.step(100);
    rate.mn9 += a.rates.mn9 / windows;
    rate.gfL += a.rates.gfL / windows;
    rate.gfR += a.rates.gfR / windows;
    total += a.totalSpikes;
  }
  return { rate, total, ms: performance.now() - t0 };
}

/** Engine within 20% of the reference mean, or within `absHz` for small rates. */
function near(got: number, want: number, what: string, absHz = 5) {
  const tol = Math.max(0.2 * want, absHz);
  assert.ok(Math.abs(got - want) <= tol, `${what}: engine ${got.toFixed(1)} Hz vs reference ${want.toFixed(1)} Hz (tolerance ${tol.toFixed(1)})`);
}

test('wiring decodes to the counts in the meta', () => {
  assert.equal(wiring.N, meta.N);
  assert.equal(wiring.E, meta.E);
  assert.equal(wiring.rowStart.length, meta.N + 1);
  assert.equal(wiring.rowStart[meta.N], meta.E);
  let zeros = 0, neg = 0, maxPost = 0;
  for (let e = 0; e < wiring.E; e++) {
    if (wiring.weight[e] === 0) zeros++;
    if (wiring.weight[e] < 0) neg++;
    if (wiring.post[e] > maxPost) maxPost = wiring.post[e];
  }
  assert.equal(zeros, 0, 'every kept connection has >= 5 synapses');
  assert.ok(neg > 0 && neg < wiring.E, 'both excitatory and inhibitory connections');
  assert.ok(maxPost < meta.N);
  // Targets within each row are strictly ascending (delta coding round-trips).
  for (let i = 0; i < 2000; i++) {
    for (let e = wiring.rowStart[i] + 1; e < wiring.rowStart[i + 1]; e++) assert.ok(wiring.post[e] > wiring.post[e - 1]);
  }
});

test('wiring decoder rejects bad files', () => {
  const good = readBuf('brain-783.bin');
  const bad = good.slice(0);
  new Uint8Array(bad)[0] = 'X'.charCodeAt(0);
  assert.throws(() => decodeWiring(bad), /magic/);
  assert.throws(() => decodeWiring(good.slice(0, good.byteLength - 1)), /bytes/);
  assert.throws(() => decodeWiring(new ArrayBuffer(8)), /too short/);
});

test('layout decodes positions in [-1, 1] and valid codes', () => {
  const layout = decodeLayout(readBuf('brain-783-pos.bin'), meta);
  assert.equal(layout.N, meta.N);
  assert.equal(layout.xyz.length, meta.N * 3);
  let lo = Infinity, hi = -Infinity;
  for (const x of layout.xyz) { if (x < lo) lo = x; if (x > hi) hi = x; }
  assert.ok(lo >= -1 && hi <= 1, `positions span ${lo}..${hi}`);
  assert.ok(hi - lo > 1.5, 'positions use the box');
  for (const f of layout.flow) assert.ok(f <= 3);
  for (const c of layout.superClass) assert.ok(c < meta.superClasses.length || c === 255);
  assert.throws(() => decodeLayout(new ArrayBuffer(10), meta), /bytes/);
});

test('a brain with no input stays silent', () => {
  const brain = new WholeBrain(wiring, meta);
  const a = brain.step(500);
  assert.equal(a.totalSpikes, 0);
  assert.equal(a.spiked.length, 0);
  assert.equal(a.awake, 0);
  assert.equal(a.tMs, 500);
  for (const k of Object.keys(meta.groups) as BrainGroup[]) assert.equal(a.rates[k], 0);
});

test('every named group gets a rate', () => {
  const brain = new WholeBrain(wiring, meta);
  brain.setInput('sugarR', 200);
  const a = brain.step(100);
  assert.deepEqual(Object.keys(a.rates).sort(), Object.keys(meta.groups).sort());
  assert.ok(a.rates.sugarR > 100, `stimulated sugar neurons fire (${a.rates.sugarR} Hz)`);
  assert.equal(new Set(a.spiked).size, a.spiked.length, 'spiked indices are unique');
  assert.ok(a.awake > 0);
});

/**
 * A dense, line-by-line port of scripts/brain-ref.py's run() (every neuron,
 * every step, no event-driven shortcuts), using the same random numbers as the
 * engine. The engine's active/dormant bookkeeping must not change a single spike.
 */
function denseReference(stim: [BrainGroup, number][], seed: number, steps: number): Uint32Array {
  const p = meta.params, N = meta.N, dt = p.dtMs;
  const am = Math.exp(-dt / p.tauMembraneMs), ag = Math.exp(-dt / p.tauSynapseMs);
  const B = p.tauSynapseMs / (p.tauSynapseMs - p.tauMembraneMs);
  const v = new Float64Array(N).fill(p.v0), g = new Float64Array(N);
  const rfc = new Int32Array(N).fill(Math.round(p.refractoryMs / dt));
  for (const [k] of stim) for (const i of meta.groups[k]) rfc[i] = 0;
  const refLeft = new Int32Array(N);
  const delay = Math.round(p.delayMs / dt);
  const queue: number[][] = Array.from({ length: delay }, () => []);
  const counts = new Uint32Array(N);
  const rng = mulberry32(seed);
  for (let s = 0; s < steps; s++) {
    for (const pre of queue[s % delay]) {
      for (let e = wiring.rowStart[pre]; e < wiring.rowStart[pre + 1]; e++) g[wiring.post[e]] += p.wSynMv * wiring.weight[e];
    }
    for (const [k, hz] of stim) for (const i of meta.groups[k]) if (rng() < (hz * dt) / 1000) v[i] += p.poissonKickMv;
    for (let i = 0; i < N; i++) {
      if (refLeft[i] <= 0) {
        const u = v[i] - p.v0, gi = g[i];
        v[i] = p.v0 + u * am + gi * B * (ag - am);
        g[i] = gi * ag;
      } else refLeft[i]--;
    }
    const spk: number[] = [];
    for (let i = 0; i < N; i++) {
      if (v[i] > p.vThreshold) {
        spk.push(i); counts[i]++;
        v[i] = p.vReset; g[i] = 0; refLeft[i] = rfc[i];
      }
    }
    queue[s % delay] = spk;
  }
  return counts;
}

test('event-driven engine reproduces a dense step-everything simulation spike for spike', () => {
  for (const stim of [[['sugarR', 200], ['bitterR', 200]], [['lc4L', 100]]] as [BrainGroup, number][][]) {
    const steps = 1500; // 150 ms
    const want = denseReference(stim, 7, steps);
    const brain = new WholeBrain(wiring, meta, 7);
    for (const [k, hz] of stim) brain.setInput(k, hz);
    const got = new Uint32Array(meta.N);
    let total = 0;
    for (let w = 0; w < 3; w++) {
      const a = brain.step(50);
      total += a.totalSpikes;
      for (const i of a.spiked) got[i] = 1;
    }
    let wantTotal = 0, mismatched = 0;
    for (let i = 0; i < meta.N; i++) {
      wantTotal += want[i];
      if ((want[i] > 0 ? 1 : 0) !== got[i]) mismatched++;
    }
    assert.ok(wantTotal > 500, `${stim.map((s) => s[0])} drives the brain (${wantTotal} spikes)`);
    assert.equal(total, wantTotal, `${stim.map((s) => s[0])}: total spikes`);
    assert.equal(mismatched, 0, 'same neurons spiked');
  }
});

test('rates match the numpy reference (Shiu et al. model) for every condition', () => {
  const seeds = [1, 2, 3];
  for (const [name, c] of Object.entries(ref.conditions)) {
    const runs = seeds.map((s) => run(c.stim, s, ref.seconds));
    const got = { mn9: mean(runs.map((r) => r.rate.mn9)), gfL: mean(runs.map((r) => r.rate.gfL)), gfR: mean(runs.map((r) => r.rate.gfR)) };
    const total = mean(runs.map((r) => r.total));
    console.log(`  ${name.padEnd(20)} MN9 ${got.mn9.toFixed(1)} (ref ${mean(c.mn9Hz).toFixed(1)})  GF L/R ${got.gfL.toFixed(1)}/${got.gfR.toFixed(1)} ` +
      `(ref ${mean(c.gfLHz).toFixed(1)}/${mean(c.gfRHz).toFixed(1)})  spikes ${total.toFixed(0)} (ref ${mean(c.totalSpikes).toFixed(0)})`);
    near(got.mn9, mean(c.mn9Hz), `${name} MN9`);
    near(got.gfL, mean(c.gfLHz), `${name} GF left`);
    near(got.gfR, mean(c.gfRHz), `${name} GF right`);
    near(total, mean(c.totalSpikes), `${name} total spikes`, 50);
  }
});

test('bitter vetoes sugar-driven feeding', () => {
  const sugar = mean([1, 2].map((s) => run({ sugarR: 200 }, s).rate.mn9));
  const both = mean([1, 2].map((s) => run({ sugarR: 200, bitterR: 200 }, s).rate.mn9));
  assert.ok(sugar > 50, `sugar drives MN9 (${sugar} Hz)`);
  assert.ok(both < 0.25 * sugar, `bitter vetoes: ${both} Hz vs sugar alone ${sugar} Hz`);
});

test('looming on the left drives the giant fibres, left harder', () => {
  const r = run({ lc4L: 100 }, 1).rate;
  assert.ok(r.gfL > 40 && r.gfL > r.gfR, `GF L ${r.gfL} / R ${r.gfR}`);
  assert.equal(r.mn9, 0);
});

test('same seed, same brain; reset starts over', () => {
  const trace = (brain: WholeBrain) => {
    brain.setInput('sugarR', 200);
    brain.setInput('lc4L', 100);
    const out: BrainActivity[] = [];
    for (let w = 0; w < 3; w++) out.push(brain.step(100));
    return out.map((a) => ({ ...a, spiked: Array.from(a.spiked) }));
  };
  const a = new WholeBrain(wiring, meta, 42);
  const first = trace(a);
  assert.deepEqual(trace(new WholeBrain(wiring, meta, 42)), first);
  a.reset();
  assert.deepEqual(trace(a), first);
  assert.notDeepEqual(trace(new WholeBrain(wiring, meta, 43)).map((x) => x.totalSpikes), first.map((x) => x.totalSpikes));
});

test('inputs switch off, and the brain falls silent again', () => {
  const brain = new WholeBrain(wiring, meta);
  brain.setInput('sugarR', 200);
  assert.ok(brain.step(200).totalSpikes > 0);
  brain.setInput('sugarR', 0);
  brain.step(1000);
  const quiet = brain.step(100);
  assert.equal(quiet.totalSpikes, 0);
  assert.equal(quiet.awake, 0);
  assert.throws(() => brain.setInput('sugarR', -1));
  assert.throws(() => brain.setInput('nope' as BrainGroup, 10));
});

test('performance: ms per simulated second (target < 1000, i.e. faster than real time)', () => {
  for (const [name, stim] of [['sugar200', { sugarR: 200 }], ['sugar200_bitter200', { sugarR: 200, bitterR: 200 }], ['lc4L100', { lc4L: 100 }]] as const) {
    run(stim, 9, 0.2); // warm up the JIT
    const { ms } = run(stim, 1, 1);
    console.log(`  ${name.padEnd(20)} ${ms.toFixed(0)} ms per simulated second`);
    assert.ok(ms < 5000, `${name} took ${ms} ms`);
  }
});

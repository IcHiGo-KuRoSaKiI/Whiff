/**
 * The whole FlyWire v783 brain (138,639 neurons, 2.7M connections with >= 5
 * synapses) as the leaky integrate-and-fire model of Shiu et al. 2024.
 *
 * The same model as scripts/brain-ref.py, which is the yardstick:
 *   dv/dt = (v0 - v + g) / tau_m     dg/dt = -g / tau_syn   (both frozen while refractory)
 *   spike when v > v_th: v = v_reset, g = 0, refractory 2.2 ms
 *     (0 ms for neurons currently receiving Poisson input, as Shiu et al. do)
 *   each spike adds w_syn x (signed synapse count) to g of every target, 1.8 ms later
 *   Poisson input: each event adds w_syn x 250 straight onto v
 * The ODEs are linear, so they are integrated exactly at dt = 0.1 ms.
 *
 * What differs from the reference, and why it does not matter:
 *   - Event-driven. The brain is silent at rest (no input = no spikes), so a
 *     neuron is only touched when something happens to it. Three states:
 *       rest     v = v0, g = 0: nothing to do.
 *       active   stepped every dt, exactly as the reference does.
 *       dormant  perturbed, but provably unable to reach threshold before its
 *                next input (see `canFire`). Its (v, g) is stored with the step
 *                it is valid for and advanced in closed form (the n-step
 *                solution of the same linear map) only when the next input
 *                arrives. Same numbers, without integrating ~13,000 neurons
 *                that are merely decaying every 0.1 ms.
 *     A neuron within 1e-3 mV of rest (both |v - v0| and |g|) is snapped back to
 *     exactly v0, g = 0; that is 7,000x below the distance to threshold.
 *   - Its own seeded random numbers (mulberry32), so individual trials differ
 *     from numpy's; the firing rates agree statistically (tests/whole-brain.test.ts).
 *
 * Pure: no DOM, runs in Node (tests) and in a Web Worker (whole-brain.worker.ts).
 */

import type { BrainActivity, BrainGroup, BrainLayout, BrainMeta, BrainWiring } from './whole-brain-types';

const MAGIC = 'WFB1';
const HEADER_BYTES = 20;
/** A neuron within this many mV of rest (in both v and g) is put back to sleep. */
const REST_TOLERANCE_MV = 1e-3;

// ---------------------------------------------------------------- decoding

/** Reads one unsigned LEB128 varint; returns the value and advances `at[0]`. */
function readVarint(bytes: Uint8Array, at: { p: number }, end: number): number {
  let value = 0;
  let scale = 1; // multiply rather than shift: values may exceed 2^31
  for (;;) {
    if (at.p >= end) throw new Error('brain wiring: varint runs past the end of its stream');
    const b = bytes[at.p++];
    value += (b & 0x7f) * scale;
    if (b < 0x80) return value;
    scale *= 128;
    if (scale > 2 ** 49) throw new Error('brain wiring: varint too long');
  }
}

/**
 * Parses brain-783.bin (format in scripts/extract-brain.py): 'WFB1', N, E,
 * the two stream lengths, rowStart[N+1], then the delta-coded targets and the
 * zigzag-coded signed synapse counts, both LEB128.
 */
export function decodeWiring(buf: ArrayBuffer): BrainWiring {
  if (buf.byteLength < HEADER_BYTES) throw new Error(`brain wiring: file too short (${buf.byteLength} bytes)`);
  const bytes = new Uint8Array(buf);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== MAGIC) throw new Error(`brain wiring: bad magic '${magic}', expected '${MAGIC}'`);
  const view = new DataView(buf);
  const N = view.getUint32(4, true);
  const E = view.getUint32(8, true);
  const postBytes = view.getUint32(12, true);
  const weightBytes = view.getUint32(16, true);
  const rowBytes = (N + 1) * 4;
  const expected = HEADER_BYTES + rowBytes + postBytes + weightBytes;
  if (buf.byteLength !== expected) {
    throw new Error(`brain wiring: file is ${buf.byteLength} bytes, header says ${expected} (N=${N}, E=${E})`);
  }

  const rowStart = new Uint32Array(N + 1);
  for (let i = 0; i <= N; i++) rowStart[i] = view.getUint32(HEADER_BYTES + i * 4, true);
  if (rowStart[0] !== 0 || rowStart[N] !== E) {
    throw new Error(`brain wiring: rowStart runs ${rowStart[0]}..${rowStart[N]}, expected 0..${E}`);
  }

  const post = new Uint32Array(E);
  const at = { p: HEADER_BYTES + rowBytes };
  const postEnd = at.p + postBytes;
  for (let i = 0; i < N; i++) {
    const a = rowStart[i], b = rowStart[i + 1];
    if (b < a) throw new Error(`brain wiring: rowStart decreases at neuron ${i}`);
    let target = 0;
    for (let e = a; e < b; e++) {
      const d = readVarint(bytes, at, postEnd);
      target = e === a ? d : target + d; // first target absolute, then deltas
      if (target >= N) throw new Error(`brain wiring: edge ${e} targets neuron ${target} >= N`);
      post[e] = target;
    }
  }
  if (at.p !== postEnd) throw new Error(`brain wiring: post stream has ${postEnd - at.p} unread bytes`);

  const weight = new Int16Array(E);
  const weightEnd = at.p + weightBytes;
  for (let e = 0; e < E; e++) {
    const z = readVarint(bytes, at, weightEnd);
    const w = z % 2 === 0 ? z / 2 : -(z + 1) / 2; // zigzag
    if (w < -32768 || w > 32767) throw new Error(`brain wiring: weight ${w} of edge ${e} does not fit Int16`);
    weight[e] = w;
  }
  if (at.p !== weightEnd) throw new Error(`brain wiring: weight stream has ${weightEnd - at.p} unread bytes`);

  return { N, E, rowStart, post, weight };
}

/** Parses brain-783-pos.bin: Int16 xyz (scaled to +-32767), then Uint8 flow, then Uint8 super-class. */
export function decodeLayout(buf: ArrayBuffer, meta: BrainMeta): BrainLayout {
  const N = meta.N;
  const expected = N * 6 + N + N;
  if (buf.byteLength !== expected) {
    throw new Error(`brain layout: file is ${buf.byteLength} bytes, expected ${expected} for N=${N}`);
  }
  const view = new DataView(buf);
  const xyz = new Float32Array(N * 3);
  for (let k = 0; k < N * 3; k++) xyz[k] = view.getInt16(k * 2, true) / 32767;
  const flow = new Uint8Array(buf.slice(N * 6, N * 7));
  const superClass = new Uint8Array(buf.slice(N * 7, N * 8));
  return { N, xyz, flow, superClass };
}

// ---------------------------------------------------------------- simulation

/** mulberry32: a tiny, fast, seedable 32-bit generator. Returns [0, 1). Exported for the tests. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const enum Mode { Rest = 0, Active = 1, Dormant = 2 }

/** Powers am^n, ag^n are tabulated up to this many steps (410 ms); beyond, Math.pow. */
const POW_TABLE = 4096;

type Stim = { idx: Uint32Array; p: number };

export class WholeBrain {
  readonly N: number;
  readonly dtMs: number;

  private readonly wiring: BrainWiring;
  private readonly meta: BrainMeta;
  private readonly seed: number;
  private readonly groupNames: BrainGroup[];
  private readonly groupIdx: Uint32Array[];

  // Constants of the exact update (see brain-ref.py).
  private readonly v0: number;
  private readonly vReset: number;
  private readonly vTh: number;
  private readonly am: number;         // exp(-dt / tau_m)
  private readonly ag: number;         // exp(-dt / tau_syn)
  private readonly B: number;          // tau_syn / (tau_syn - tau_m)
  private readonly gToV: number;       // B * (ag - am): one step's carry from g into v
  private readonly kernelMax: number;  // max over n of B * (ag^n - am^n)
  private readonly kernelMin: number;  // min over n of the same
  private readonly wSyn: number;
  private readonly kick: number;
  private readonly refSteps: number;   // 22
  private readonly delaySteps: number; // 18
  private readonly amPow: Float64Array;
  private readonly agPow: Float64Array;

  // Per-neuron state. For dormant neurons v and g are valid at the start of step `since`.
  private readonly v: Float64Array;
  private readonly g: Float64Array;
  private readonly refLeft: Uint8Array;
  private readonly rfc: Uint8Array;      // refractory steps after a spike (0 while stimulated)
  private readonly mode: Uint8Array;
  private readonly since: Float64Array;  // dormant: step the stored state is valid for
  private readonly restAt: Float64Array; // dormant: step by which it is certainly back at rest
  private readonly active: Uint32Array;  // the active list, compacted every step
  private activeCount = 0;
  private readonly dormant: Uint32Array; // dormant list, swept (lazily) at the end of each window
  private readonly inDormantList: Uint8Array;
  private dormantCount = 0;

  // Spikes in flight: one list per step of the synaptic delay (a ring).
  private readonly ring: Uint32Array[];
  private readonly ringLen: Int32Array;

  // Per-window bookkeeping.
  private readonly counts: Uint32Array;
  private readonly spikedList: Uint32Array;
  private spikedCount = 0;

  // Poisson input: rate per group.
  private readonly inputHz = new Map<BrainGroup, number>();

  private rng: () => number;
  private stepIndex = 0;

  constructor(wiring: BrainWiring, meta: BrainMeta, seed = 1) {
    if (wiring.N !== meta.N || wiring.E !== meta.E) {
      throw new Error(`WholeBrain: wiring is N=${wiring.N} E=${wiring.E} but meta says N=${meta.N} E=${meta.E}`);
    }
    const p = meta.params;
    const N = (this.N = wiring.N);
    this.wiring = wiring;
    this.meta = meta;
    this.seed = seed;
    this.dtMs = p.dtMs;
    this.v0 = p.v0;
    this.vReset = p.vReset;
    this.vTh = p.vThreshold;
    this.am = Math.exp(-p.dtMs / p.tauMembraneMs);
    this.ag = Math.exp(-p.dtMs / p.tauSynapseMs);
    this.B = p.tauSynapseMs / (p.tauSynapseMs - p.tauMembraneMs);
    this.gToV = this.B * (this.ag - this.am);
    this.wSyn = p.wSynMv;
    this.kick = p.poissonKickMv;
    this.refSteps = Math.round(p.refractoryMs / p.dtMs);
    this.delaySteps = Math.round(p.delayMs / p.dtMs);
    if (this.refSteps > 255) throw new Error('WholeBrain: refractory period too long for Uint8 counters');
    if (this.delaySteps < 1) throw new Error('WholeBrain: synaptic delay must be at least one step');

    // Powers by repeated multiplication, i.e. the same numbers as stepping n times.
    this.amPow = new Float64Array(POW_TABLE);
    this.agPow = new Float64Array(POW_TABLE);
    this.amPow[0] = this.agPow[0] = 1;
    for (let n = 1; n < POW_TABLE; n++) {
      this.amPow[n] = this.amPow[n - 1] * this.am;
      this.agPow[n] = this.agPow[n - 1] * this.ag;
    }
    // How far a unit of g can push v later on (+0.157 here: 1 mV of g lifts v by
    // at most 0.157 mV, 9.2 ms later). Scanned until both powers are negligible.
    let kMax = 0, kMin = 0;
    for (let n = 0, a = 1, b = 1; a > 1e-12 || b > 1e-12; n++, a *= this.am, b *= this.ag) {
      const k = this.B * (b - a);
      if (k > kMax) kMax = k;
      if (k < kMin) kMin = k;
    }
    this.kernelMax = kMax;
    this.kernelMin = kMin;

    this.groupNames = Object.keys(meta.groups) as BrainGroup[];
    this.groupIdx = this.groupNames.map((k) => Uint32Array.from(meta.groups[k]));

    this.v = new Float64Array(N).fill(this.v0);
    this.g = new Float64Array(N);
    this.refLeft = new Uint8Array(N);
    this.rfc = new Uint8Array(N).fill(this.refSteps);
    this.mode = new Uint8Array(N);
    this.since = new Float64Array(N);
    this.restAt = new Float64Array(N);
    this.active = new Uint32Array(N);
    this.dormant = new Uint32Array(N);
    this.inDormantList = new Uint8Array(N);
    this.ring = Array.from({ length: this.delaySteps }, () => new Uint32Array(1024));
    this.ringLen = new Int32Array(this.delaySteps);
    this.counts = new Uint32Array(N);
    this.spikedList = new Uint32Array(N);
    this.rng = mulberry32(seed);
  }

  /** Brain time, ms. */
  get tMs(): number { return this.stepIndex * this.dtMs; }

  /** Current Poisson drive (Hz) of a group; 0 when off. */
  inputOf(group: BrainGroup): number { return this.inputHz.get(group) ?? 0; }

  /** Poisson drive (Hz per neuron) onto every neuron of a group; 0 switches it off. */
  setInput(group: BrainGroup, hz: number): void {
    if (!(group in this.meta.groups)) throw new Error(`WholeBrain: unknown group '${group}'`);
    if (!Number.isFinite(hz) || hz < 0) throw new Error(`WholeBrain: input rate must be a finite rate >= 0 Hz, got ${hz}`);
    if (hz === 0) this.inputHz.delete(group); else this.inputHz.set(group, hz);
    // Stimulated neurons have no refractory period (Shiu et al. set rfc = 0 for them).
    this.rfc.fill(this.refSteps);
    for (const [k] of this.inputHz) for (const i of this.meta.groups[k]) this.rfc[i] = 0;
  }

  /** Back to a silent brain at t = 0: all neurons at rest, no spikes in flight, inputs off, RNG reseeded. */
  reset(): void {
    this.v.fill(this.v0);
    this.g.fill(0);
    this.refLeft.fill(0);
    this.mode.fill(Mode.Rest);
    this.inDormantList.fill(0);
    this.activeCount = 0;
    this.dormantCount = 0;
    this.ringLen.fill(0);
    this.counts.fill(0);
    this.spikedCount = 0;
    this.inputHz.clear();
    this.rfc.fill(this.refSteps);
    this.rng = mulberry32(this.seed);
    this.stepIndex = 0;
  }

  /** Advances brain time by `ms` (rounded to whole 0.1 ms steps) and reports what fired. */
  step(ms: number): BrainActivity {
    // Clear the previous window's counts (only the neurons that spiked).
    for (let k = 0; k < this.spikedCount; k++) this.counts[this.spikedList[k]] = 0;
    this.spikedCount = 0;

    const steps = Math.max(0, Math.round(ms / this.dtMs));
    // Snapshot the inputs once per window so the per-step loop does no Map work.
    const stim: Stim[] = [];
    for (const [k, hz] of this.inputHz) stim.push({ idx: this.groupIdx[this.groupNames.indexOf(k)], p: (hz * this.dtMs) / 1000 });

    let total = 0;
    for (let s = 0; s < steps; s++) total += this.oneStep(stim);
    const awake = this.activeCount + this.sweepDormant();

    const windowMs = steps * this.dtMs;
    const rates = {} as Record<BrainGroup, number>;
    for (let gi = 0; gi < this.groupNames.length; gi++) {
      const idx = this.groupIdx[gi];
      let sum = 0;
      for (let k = 0; k < idx.length; k++) sum += this.counts[idx[k]];
      rates[this.groupNames[gi]] = idx.length && windowMs > 0 ? sum / idx.length / (windowMs / 1000) : 0;
    }
    return {
      tMs: this.tMs,
      windowMs,
      spiked: this.spikedList.slice(0, this.spikedCount),
      rates,
      totalSpikes: total,
      awake,
    };
  }

  /**
   * Makes neuron i active at the start of the current step: a dormant neuron
   * is first advanced in closed form over the steps it slept through.
   */
  private wake(i: number): void {
    const m = this.mode[i];
    if (m === Mode.Active) return;
    if (m === Mode.Dormant) {
      const s = this.stepIndex;
      if (s >= this.restAt[i]) {
        this.v[i] = this.v0;
        this.g[i] = 0;
      } else {
        const n = s - this.since[i];
        const an = n < POW_TABLE ? this.amPow[n] : Math.pow(this.am, n);
        const gn = n < POW_TABLE ? this.agPow[n] : Math.pow(this.ag, n);
        const gi = this.g[i];
        this.v[i] = this.v0 + (this.v[i] - this.v0) * an + gi * this.B * (gn - an);
        this.g[i] = gi * gn;
      }
    }
    this.mode[i] = Mode.Active;
    this.active[this.activeCount++] = i;
  }

  /**
   * Could this free (non-refractory) neuron cross threshold with no further
   * input? Without input, v - v0 after n steps is u*am^n + g*B*(ag^n - am^n),
   * which never exceeds max(u, 0) + g*kernelMax (g > 0) or max(u, 0) + g*kernelMin (g < 0).
   */
  private canFire(u: number, g: number): boolean {
    const bound = (u > 0 ? u : 0) + (g > 0 ? g * this.kernelMax : g * this.kernelMin);
    return bound > this.vTh - this.v0 - 1e-6;
  }

  /** Puts neuron i to sleep with state (u, g) valid at the start of step `from`. */
  private sleep(i: number, u: number, g: number, from: number): void {
    // A step by which both |v - v0| and |g| are certainly below tolerance:
    // |u_n| <= (|u| + |B||g|) * max(am, ag)^n and |g_n| = |g| ag^n.
    const au = Math.abs(u) + Math.abs(this.B * g);
    const ag = Math.abs(g);
    const slow = this.am > this.ag ? this.am : this.ag;
    const nu = au > REST_TOLERANCE_MV ? Math.ceil(Math.log(au / REST_TOLERANCE_MV) / -Math.log(slow)) : 0;
    const ng = ag > REST_TOLERANCE_MV ? Math.ceil(Math.log(ag / REST_TOLERANCE_MV) / -Math.log(this.ag)) : 0;
    this.v[i] = this.v0 + u;
    this.g[i] = g;
    this.mode[i] = Mode.Dormant;
    this.since[i] = from;
    this.restAt[i] = from + (nu > ng ? nu : ng);
    if (this.inDormantList[i] === 0) {
      this.inDormantList[i] = 1;
      this.dormant[this.dormantCount++] = i;
    }
  }

  /** Drops woken or rested neurons from the dormant list; returns how many still sleep (not at rest). */
  private sweepDormant(): number {
    const { dormant, mode, restAt, inDormantList } = this;
    const s = this.stepIndex;
    let kept = 0;
    for (let k = 0; k < this.dormantCount; k++) {
      const i = dormant[k];
      if (mode[i] === Mode.Dormant && s < restAt[i]) {
        dormant[kept++] = i;
        continue;
      }
      inDormantList[i] = 0;
      if (mode[i] === Mode.Dormant) { // decayed to rest while asleep
        mode[i] = Mode.Rest;
        this.v[i] = this.v0;
        this.g[i] = 0;
      }
    }
    this.dormantCount = kept;
    return kept;
  }

  /** One dt, in brain-ref.py's order. Returns the number of spikes. */
  private oneStep(stim: Stim[]): number {
    const { v, g, refLeft, rfc, mode, active, counts } = this;
    const { rowStart, post, weight } = this.wiring;
    const s = this.stepIndex;
    const slot = s % this.delaySteps;

    // 1. Synaptic input from the spikes of `delaySteps` steps ago.
    const due = this.ring[slot];
    const nDue = this.ringLen[slot];
    const wSyn = this.wSyn;
    for (let k = 0; k < nDue; k++) {
      const pre = due[k];
      for (let e = rowStart[pre], end = rowStart[pre + 1]; e < end; e++) {
        const j = post[e];
        if (mode[j] !== Mode.Active) this.wake(j);
        g[j] += wSyn * weight[e];
      }
    }

    // 2. Poisson drive straight onto v.
    for (let q = 0; q < stim.length; q++) {
      const { idx, p } = stim[q];
      for (let k = 0; k < idx.length; k++) {
        if (this.rng() < p) {
          const i = idx[k];
          if (mode[i] !== Mode.Active) this.wake(i);
          v[i] += this.kick;
        }
      }
    }

    // 3-5. Integrate free neurons / count down refractory ones, threshold,
    // reset, enqueue. Each neuron's update depends only on its own state, so
    // one pass per neuron equals brain-ref.py's whole-array phases.
    const { v0, vReset, vTh, am, ag, gToV } = this;
    let out = this.ring[slot]; // `due` has been consumed; reuse its slot
    let nOut = 0;
    let kept = 0;
    const n = this.activeCount;
    for (let k = 0; k < n; k++) {
      const i = active[k];
      let vi = v[i];
      let gi = g[i];
      if (refLeft[i] > 0) {
        refLeft[i]--; // v and g frozen
      } else {
        vi = v0 + (vi - v0) * am + gi * gToV;
        gi *= ag;
      }
      if (vi > vTh) {
        vi = vReset;
        gi = 0;
        refLeft[i] = rfc[i];
        if (nOut === out.length) {
          const bigger = new Uint32Array(out.length * 2);
          bigger.set(out);
          out = this.ring[slot] = bigger;
        }
        out[nOut++] = i;
        if (counts[i]++ === 0) this.spikedList[this.spikedCount++] = i;
      }
      const u = vi - v0;
      if (refLeft[i] > 0) {
        v[i] = vi; g[i] = gi;
        active[kept++] = i;
      } else if (Math.abs(u) < REST_TOLERANCE_MV && Math.abs(gi) < REST_TOLERANCE_MV) {
        v[i] = v0; g[i] = 0; mode[i] = Mode.Rest; // back to rest
      } else if (!this.canFire(u, gi)) {
        this.sleep(i, u, gi, s + 1);
      } else {
        v[i] = vi; g[i] = gi;
        active[kept++] = i;
      }
    }
    this.activeCount = kept;
    this.ringLen[slot] = nOut;
    this.stepIndex = s + 1;
    return nOut;
  }
}

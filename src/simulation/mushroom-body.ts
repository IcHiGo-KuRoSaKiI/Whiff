/**
 * The fly's smell-learning circuit, wired from FlyWire v783 (right
 * hemisphere): 53 receptor types → 139 uniglomerular projection neurons →
 * 2,597 Kenyon cells (with APL feedback inhibition) → 48 output neurons.
 *
 * Real: who connects to whom and with how many synapses; which dopamine
 * cluster (PAM reward / PPL1 punishment) synapses onto each output neuron.
 * Simplified: neurons are firing *rates* (not spikes), the antennal-lobe
 * local neurons are replaced by one divisive normalisation, and each
 * dopamine cluster is a single teaching signal. Scent A and B are made-up
 * odours mapped onto real glomeruli; cVA (the fly pheromone) goes through
 * its real receptor channel, DA1.
 *
 * The circuit only ever receives receptor activations. It never sees
 * positions, sources or who is rewarded.
 */

export interface MbonInfo { type: string; sign: 1 | -1; pam: number; ppl: number }
export interface MbWiring {
  glomeruli: string[];
  nPn: number;
  nKc: number;
  nMbon: number;
  pnGlomerulus: string[];
  ornPn: number[];
  pnKc: number[];
  kcMbon: number[];
  kcApl: number[];
  aplKc: number[];
  mbons: MbonInfo[];
  da1: number;
  counts: Record<string, number>;
}

/** Made-up odours, each driving its own handful of real glomeruli. */
export const ODOR_A_GLOMERULI = ['DM1', 'DM2', 'DM4', 'DP1m', 'VA2', 'DM6'];
export const ODOR_B_GLOMERULI = ['VM2', 'VC3', 'VM7d', 'VM5v', 'VM4'];
/**
 * Scent C is A's look-alike: it shares half of A's receptor types (DM1, DM4, VA2)
 * and adds three of its own (DL5, VA6, DC3), none shared with B, cVA (DA1) or
 * geosmin (DA2). Chosen so the input patterns overlap a lot, to show what the
 * Kenyon-cell expansion does with that overlap. Still made up, like A and B.
 */
export const ODOR_C_GLOMERULI = ['DM1', 'DM4', 'VA2', 'DL5', 'VA6', 'DC3'];
/** Geosmin, the smell of mould, uses its real receptor channel: Or56a → DA2 (Stensmyr et al. 2012). */
export const GEOSMIN_GLOMERULUS = 'DA2';

const RECEPTOR_HALF = 0.25; // concentration giving half-maximal receptor drive
const NORM_SIGMA = 0.5; // divisive normalisation (stand-in for antennal-lobe local neurons)
const KC_THRESHOLD = 0.18; // fraction of a KC's inputs that must be active
const APL_GAIN = 6; // strength of APL feedback inhibition
const APL_ITERATIONS = 6;
const LEARN_RATE = 0.9;
// Dopamine from the opposite cluster lets a depressed synapse of an active KC
// recover toward naive. A simplification of the bidirectional plasticity seen
// in some compartments; it is what makes reversal learning possible here.
const CROSS_RECOVERY = 0.6;
const RECOVERY_PER_SECOND = 1 / 900; // slow forgetting toward the naive synapse
const VALUE_LIMIT = 1.5;

/** Structure shared by every fly: wiring never changes, only synapse strengths do. */
class Circuit {
  readonly nGlom: number;
  readonly nPn: number;
  readonly nKc: number;
  readonly nMbon: number;
  readonly ornG: Int32Array; readonly ornP: Int32Array; readonly ornW: Float32Array;
  readonly pnKcP: Int32Array; readonly pnKcK: Int32Array; readonly pnKcW: Float32Array;
  readonly kmK: Int32Array; readonly kmM: Int32Array; readonly kmW0: Float32Array;
  /** Outgoing-edge index per presynaptic neuron, so a pass only walks synapses of neurons that fire. */
  readonly pnOut: Int32Array; readonly pnOutStart: Int32Array;
  readonly kcOut: Int32Array; readonly kcOutStart: Int32Array;
  readonly aplIn: Float32Array; readonly aplOut: Float32Array;
  readonly sign: Float32Array;
  readonly teacherIsPam: Uint8Array;
  readonly aGlom: Float32Array; readonly bGlom: Float32Array; readonly cGlom: Float32Array; readonly geoGlom: number;
  readonly da1: number;
  valueScale = new Float32Array(2); // [approach, avoid] read-out gains

  constructor(w: MbWiring, kcFraction = 1) {
    const kept = kcFraction < 1 ? keptKcIndices(w.nKc, kcFraction) : null;
    this.nGlom = w.glomeruli.length; this.nPn = w.nPn; this.nKc = kept?.length ?? w.nKc; this.nMbon = w.nMbon;
    [this.ornG, this.ornP, this.ornW] = split(w.ornPn);
    let pnKc = w.pnKc, kcMbon = w.kcMbon;
    if (kept) {
      const remap = new Int32Array(w.nKc); remap.fill(-1);
      kept.forEach((oldKc, newKc) => { remap[oldKc] = newKc; });
      pnKc = subsetKcEdges(w.pnKc, remap, 1);
      kcMbon = subsetKcEdges(w.kcMbon, remap, 0);
    }
    [this.pnKcP, this.pnKcK, this.pnKcW] = split(pnKc);
    let km: Float32Array;
    [this.kmK, this.kmM, km] = split(kcMbon);
    normalisePerPost(this.ornP, this.ornW, this.nPn);
    normalisePerPost(this.pnKcK, this.pnKcW, this.nKc);
    // Each output neuron's synapses are scaled so its naive drive is comparable across MBONs.
    normalisePerPost(this.kmM, km, this.nMbon);
    this.kmW0 = km;
    [this.pnOut, this.pnOutStart] = byPre(this.pnKcP, this.nPn);
    [this.kcOut, this.kcOutStart] = byPre(this.kmK, this.nKc);
    const kcApl = kept ? kept.map((k) => w.kcApl[k]) : w.kcApl;
    const aplKc = kept ? kept.map((k) => w.aplKc[k]) : w.aplKc;
    const meanIn = mean(kcApl), meanOut = mean(aplKc);
    this.aplIn = Float32Array.from(kcApl, (v) => v / (meanIn * this.nKc));
    this.aplOut = Float32Array.from(aplKc, (v) => v / meanOut);
    this.sign = Float32Array.from(w.mbons, (m) => m.sign);
    this.teacherIsPam = Uint8Array.from(w.mbons, (m) => (m.sign < 0 ? 1 : 0));
    this.aGlom = this.glomMask(w.glomeruli, ODOR_A_GLOMERULI);
    this.bGlom = this.glomMask(w.glomeruli, ODOR_B_GLOMERULI);
    this.cGlom = this.glomMask(w.glomeruli, ODOR_C_GLOMERULI);
    this.geoGlom = w.glomeruli.indexOf(GEOSMIN_GLOMERULUS);
    this.da1 = w.da1;
  }

  private glomMask(names: string[], chosen: string[]): Float32Array {
    const mask = new Float32Array(names.length);
    chosen.forEach((g, i) => {
      const idx = names.indexOf(g);
      // Slightly different sensitivities so the odour isn't a flat block of equal drive.
      if (idx >= 0) mask[idx] = 1 - i * 0.08;
    });
    return mask;
  }
}

function byPre(pre: Int32Array, nPre: number): [Int32Array, Int32Array] {
  const start = new Int32Array(nPre + 1);
  for (let e = 0; e < pre.length; e++) start[pre[e] + 1]++;
  for (let i = 0; i < nPre; i++) start[i + 1] += start[i];
  const fill = start.slice(0, nPre), order = new Int32Array(pre.length);
  for (let e = 0; e < pre.length; e++) order[fill[pre[e]]++] = e;
  return [order, start];
}

function split(flat: number[]): [Int32Array, Int32Array, Float32Array] {
  const n = flat.length / 3;
  const a = new Int32Array(n), b = new Int32Array(n), w = new Float32Array(n);
  for (let i = 0; i < n; i++) { a[i] = flat[3 * i]; b[i] = flat[3 * i + 1]; w[i] = flat[3 * i + 2]; }
  return [a, b, w];
}

function keptKcIndices(nKc: number, fraction: number): number[] {
  const kept: number[] = [];
  for (let k = 0; k < nKc; k++) {
    if (Math.floor(k * fraction) !== Math.floor((k - 1) * fraction)) kept.push(k);
  }
  if (kept.length === 0 && nKc > 0) kept.push(0);
  return kept;
}

function subsetKcEdges(flat: number[], remap: Int32Array, kcOffset: 0 | 1): number[] {
  const subset: number[] = [];
  for (let i = 0; i < flat.length; i += 3) {
    const kc = remap[flat[i + kcOffset]];
    if (kc < 0) continue;
    if (kcOffset === 0) subset.push(kc, flat[i + 1], flat[i + 2]);
    else subset.push(flat[i], kc, flat[i + 2]);
  }
  return subset;
}

/** Scale weights so every post-synaptic neuron's inputs sum to 1 (a weighted average). */
function normalisePerPost(post: Int32Array, w: Float32Array, nPost: number) {
  const total = new Float32Array(nPost);
  for (let i = 0; i < post.length; i++) total[post[i]] += w[i];
  for (let i = 0; i < post.length; i++) w[i] /= total[post[i]];
}

function mean(v: number[]) { return v.reduce((s, x) => s + x, 0) / v.length; }

const circuits = new WeakMap<MbWiring, Map<number, Circuit>>();
function circuitFor(w: MbWiring, kcFraction: number): Circuit {
  let variants = circuits.get(w);
  if (!variants) { variants = new Map(); circuits.set(w, variants); }
  let c = variants.get(kcFraction);
  if (!c) {
    c = new Circuit(w, kcFraction);
    variants.set(kcFraction, c);
    // Calibrate the value read-out once so a fully learned reference odour reads about ±1.
    // Each valence gets its own gain, so fully weakening one side reads ±1.
    const probe = new MushroomBody(w, kcFraction);
    const drive = [0, 0];
    for (const [a, b] of [[1, 0], [0, 1]]) {
      probe.run(probe.encode(a, b, 0));
      for (let e = 0; e < c.kmK.length; e++) drive[c.sign[c.kmM[e]] > 0 ? 0 : 1] += c.kmW0[e] * probe.kc[c.kmK[e]] / 2;
    }
    c.valueScale[0] = 1 / drive[0];
    c.valueScale[1] = 1 / drive[1];
  }
  return c;
}

export class MushroomBody {
  private readonly c: Circuit;
  readonly glom: Float32Array;
  readonly pn: Float32Array;
  readonly kc: Float32Array;
  readonly mbon: Float32Array;
  private readonly u: Float32Array;
  private readonly w: Float32Array;
  private active = 0;
  private lastValue = 0;

  constructor(wiring: MbWiring, kcFraction = 1) {
    const fraction = Number.isFinite(kcFraction) ? Math.max(0, Math.min(1, kcFraction)) : 1;
    this.c = circuitFor(wiring, fraction);
    this.glom = new Float32Array(this.c.nGlom);
    this.pn = new Float32Array(this.c.nPn);
    this.kc = new Float32Array(this.c.nKc);
    this.u = new Float32Array(this.c.nKc);
    this.mbon = new Float32Array(this.c.nMbon);
    this.w = Float32Array.from(this.c.kmW0);
  }

  get counts() { return { glomeruli: this.c.nGlom, pn: this.c.nPn, kc: this.c.nKc, mbon: this.c.nMbon }; }

  /** World → receptors: saturating receptor drive per glomerulus. Fills and returns `this.glom`. */
  encode(a: number, b: number, cva: number, c = 0, geosmin = 0): Float32Array {
    const sat = (x: number) => x / (x + RECEPTOR_HALF);
    const ra = sat(a), rb = sat(b), rcva = sat(cva), rc = sat(c);
    const g = this.glom;
    for (let i = 0; i < g.length; i++) g[i] = ra * this.c.aGlom[i] + rb * this.c.bGlom[i] + rc * this.c.cGlom[i];
    g[this.c.da1] += rcva;
    if (this.c.geoGlom >= 0) g[this.c.geoGlom] += sat(geosmin);
    return g;
  }

  /** One pass through the circuit. Returns the decoded learned value (≈ −1.5..1.5, 0 when naive). */
  run(glomIn: Float32Array = this.glom): number {
    const c = this.c;
    let total = 0;
    for (let i = 0; i < glomIn.length; i++) total += glomIn[i];
    const norm = 1 / (NORM_SIGMA + total / 5);
    this.pn.fill(0);
    for (let e = 0; e < c.ornG.length; e++) this.pn[c.ornP[e]] += c.ornW[e] * glomIn[c.ornG[e]] * norm;
    this.u.fill(0);
    for (let p = 0; p < this.pn.length; p++) {
      const a = this.pn[p];
      if (a === 0) continue;
      for (let j = c.pnOutStart[p]; j < c.pnOutStart[p + 1]; j++) { const e = c.pnOut[j]; this.u[c.pnKcK[e]] += c.pnKcW[e] * a; }
    }
    // APL: one inhibitory neuron fed by all KCs, feeding back onto all KCs. Settled by fixed-point iteration.
    let apl = 0;
    for (let it = 0; it < APL_ITERATIONS; it++) {
      let drive = 0;
      for (let k = 0; k < this.kc.length; k++) {
        const v = this.u[k] - KC_THRESHOLD - APL_GAIN * c.aplOut[k] * apl;
        this.kc[k] = v > 0 ? v : 0;
        drive += c.aplIn[k] * this.kc[k];
      }
      apl = 0.5 * apl + 0.5 * drive;
    }
    let active = 0;
    for (let k = 0; k < this.kc.length; k++) if (this.kc[k] > 0) active++;
    this.active = active / this.kc.length;
    this.mbon.fill(0);
    let approachLoss = 0, avoidLoss = 0;
    for (let kc = 0; kc < this.kc.length; kc++) {
      const k = this.kc[kc];
      if (k === 0) continue;
      for (let j = c.kcOutStart[kc]; j < c.kcOutStart[kc + 1]; j++) {
        const e = c.kcOut[j], m = c.kmM[e];
        this.mbon[m] += this.w[e] * k;
        // Decoder: learned value = how much the avoid side has been weakened minus how much the approach side has.
        if (c.sign[m] > 0) approachLoss += (c.kmW0[e] - this.w[e]) * k;
        else avoidLoss += (c.kmW0[e] - this.w[e]) * k;
      }
    }
    const value = avoidLoss * c.valueScale[1] - approachLoss * c.valueScale[0];
    this.lastValue = value > VALUE_LIMIT ? VALUE_LIMIT : value < -VALUE_LIMIT ? -VALUE_LIMIT : value;
    return this.lastValue;
  }

  /** Fraction of Kenyon cells active in the last run. */
  activeFraction(): number { return this.active; }
  value(): number { return this.lastValue; }

  /**
   * Dopamine teaching on the last run's KC activity. Surprise decides who fires:
   * better than predicted → PAM (reward) → weakens KC synapses onto avoid-MBONs;
   * worse than predicted → PPL1 (punishment) → weakens synapses onto approach-MBONs.
   */
  learn(reward: number, prediction: number): void {
    const error = reward - prediction;
    const pam = error > 0 ? error : 0, ppl = error < 0 ? -error : 0;
    if (pam === 0 && ppl === 0) return;
    const c = this.c;
    let peak = 0;
    for (let k = 0; k < this.kc.length; k++) if (this.kc[k] > peak) peak = this.kc[k];
    if (peak === 0) return;
    for (let kc = 0; kc < this.kc.length; kc++) for (let j = c.kcOutStart[kc]; j < c.kcOutStart[kc + 1]; j++) {
      const e = c.kcOut[j];
      const k = this.kc[kc];
      if (k === 0) continue;
      const pamTaught = c.teacherIsPam[c.kmM[e]] === 1;
      const own = pamTaught ? pam : ppl, other = pamTaught ? ppl : pam;
      const act = k / peak;
      if (own > 0) {
        const depress = LEARN_RATE * own * act;
        this.w[e] *= depress >= 1 ? 0 : 1 - depress;
      } else if (other > 0) {
        const r = Math.min(1, CROSS_RECOVERY * other * act);
        this.w[e] += (c.kmW0[e] - this.w[e]) * r;
      }
    }
  }

  /** Slow forgetting: synapses drift back toward their naive strength. */
  recover(dt: number): void {
    const r = Math.min(1, RECOVERY_PER_SECOND * dt);
    if (r <= 0) return;
    const w0 = this.c.kmW0;
    for (let e = 0; e < this.w.length; e++) this.w[e] += (w0[e] - this.w[e]) * r;
  }

  reset(): void { this.w.set(this.c.kmW0); this.lastValue = 0; }

  /** Learned value of a pure stimulus, without disturbing the live activity arrays' meaning for callers. */
  probe(a: number, b: number, cva: number, c = 0, geosmin = 0): number {
    return this.run(this.encode(a, b, cva, c, geosmin));
  }

  /** Summed MBON drive split by valence, for display. */
  valence(): { approach: number; avoid: number } {
    let approach = 0, avoid = 0;
    for (let m = 0; m < this.mbon.length; m++) {
      if (this.c.sign[m] > 0) approach += this.mbon[m]; else avoid += this.mbon[m];
    }
    return { approach, avoid };
  }

  /** Synapse weights, for copying learned state between engines in tests. */
  synapses(): Float32Array { return this.w; }
}

/**
 * Types for Whiff's whole-brain mode: the whole FlyWire v783 brain
 * (138,639 neurons, 2.7M connections with >= 5 synapses) as the spiking
 * leaky integrate-and-fire model of Shiu et al. 2024, run in a Web Worker.
 *
 * Data (built by scripts/extract-brain.py, formats documented there):
 *   /brain/brain-783.json      BrainMeta
 *   /brain/brain-783.bin       wiring (CSR by presynaptic neuron, varint-packed)
 *   /brain/brain-783-pos.bin   real positions + class codes
 *   /brain/brain-783-ref.json  reference rates from scripts/brain-ref.py (tests)
 *
 * What is wired to behaviour, and why only this (measured with the reference):
 *   taste  -> sugarR/sugarL/bitterR  -> MN9 (proboscis): the fly may only eat when MN9 fires.
 *            sugar 200 Hz -> MN9 ~110 Hz; + bitter 200 Hz -> ~6 Hz (bitter vetoes feeding).
 *   looming -> lc4/lplc2 (per side) -> giant fibre DNp01 -> escape take-off.
 *            LC4 left 100 Hz -> GF ~92 / 70 Hz.
 *   smell is NOT fed to the whole brain: in this model odour input runs away
 *   (~8,000 neurons, ~600k spikes/s, not lateralised), so smell stays on the
 *   mushroom-body rate model (mushroom-body.ts), which is also where learning lives.
 */

export interface BrainMeta {
  source: string;
  minSyn: number;
  N: number;
  E: number;
  bytes: { post: number; weight: number };
  params: {
    v0: number; vReset: number; vThreshold: number;
    tauMembraneMs: number; tauSynapseMs: number; refractoryMs: number;
    delayMs: number; wSynMv: number; poissonKickMv: number; dtMs: number;
  };
  bboxMicrons: { mid: [number, number, number]; half: number };
  missingPositions: number;
  flows: ['afferent', 'intrinsic', 'efferent', 'unknown'];
  superClasses: string[];
  /** Named neuron groups, as indices into the N neurons. */
  groups: Record<BrainGroup, number[]>;
  /** Right mushroom body in mushroom-body.ts order (kc[i] = whole-brain index of KC i). */
  mb: { kc: number[]; pn: number[]; mbon: number[] };
}

export type BrainGroup =
  | 'sugarR' | 'sugarL' | 'bitterR' | 'mn9'
  | 'lc4L' | 'lc4R' | 'lplc2L' | 'lplc2R' | 'gfL' | 'gfR'
  | 'dna02L' | 'dna02R' | 'mdnL' | 'mdnR';

/** Decoded wiring, ready to simulate. Edges of neuron i: [rowStart[i], rowStart[i+1]). */
export interface BrainWiring { N: number; E: number; rowStart: Uint32Array; post: Uint32Array; weight: Int16Array }

/** Positions in [-1, 1] (x right, y down, z depth; FlyWire frame), plus per-neuron codes. */
export interface BrainLayout { N: number; xyz: Float32Array; flow: Uint8Array; superClass: Uint8Array }

/** One simulated window (e.g. 100 ms of brain time). */
export interface BrainActivity {
  /** Brain time at the end of the window, ms. */
  tMs: number;
  windowMs: number;
  /** Spike count per neuron in this window is not sent; instead the indices that spiked (unique). */
  spiked: Uint32Array;
  /** Mean firing rate (Hz) of each named group over the window. */
  rates: Record<BrainGroup, number>;
  totalSpikes: number;
  /** Neurons not at rest (v != v0 or g != 0) at the end of the window. */
  awake: number;
}

/** Messages to the worker. */
export type BrainRequest =
  | { type: 'init'; base: string }                       // base URL of /brain/ files
  | { type: 'input'; group: BrainGroup; hz: number }      // Poisson drive onto a group (0 = off)
  | { type: 'step'; ms: number }                          // advance brain time, reply with 'activity'
  | { type: 'reset' };

/** Messages from the worker. */
export type BrainReply =
  | { type: 'ready'; meta: BrainMeta; loadMs: number }
  | { type: 'activity'; activity: BrainActivity; computeMs: number }
  | { type: 'error'; message: string };

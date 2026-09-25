/**
 * Main-thread client for the whole-brain worker (see simulation/whole-brain-types.ts).
 *
 * Owns pacing: one 'step' in flight at a time, brain time held to wall time when the
 * device is fast enough, and honest about it (realTimeFactor) when it is not.
 * Nothing here drives fly behaviour; setFlyInputs()/latest() are the hooks for that.
 */
import type { BrainActivity, BrainGroup, BrainMeta, BrainReply, BrainRequest } from './simulation/whole-brain-types';

export type FullBrainState = 'idle' | 'loading' | 'running' | 'paused' | 'error';

export interface FullBrainReadout {
  mn9Hz: number; gfLHz: number; gfRHz: number;
  /** Whole-brain spikes per second of brain time, last window. */
  spikesPerSec: number;
  awake: number;
  /** Brain ms simulated per wall ms (1 = real time). Smoothed. */
  realTimeFactor: number;
  tMs: number;
}

export interface FlyInputs { sugar?: number; bitter?: number; loomL?: number; loomR?: number }

type ActivityListener = (activity: BrainActivity, readout: FullBrainReadout) => void;
type StateListener = (state: FullBrainState, detail?: string) => void;

const SUGAR_HZ = 200, BITTER_HZ = 200, LOOM_HZ = 100;
/** Wall time we aim to spend per reply, so the picture updates often even on slow devices. */
const TARGET_WALL_MS = 120;

export class FullBrain {
  private worker: Worker | null = null;
  private stateValue: FullBrainState = 'idle';
  private metaValue: BrainMeta | null = null;
  private activityListeners = new Set<ActivityListener>();
  private stateListeners = new Set<StateListener>();
  private inputs = new Map<BrainGroup, number>();
  private readout: FullBrainReadout | null = null;
  private inFlight = false;
  private windowMs = 100;
  private sentAt = 0;
  private timer = 0;
  private paused = false;
  /** While a fly is linked, scrolling the panel away must not freeze the brain driving it. */
  private keepAwake = false;
  /** Two input layers, combined per group by max: the linked fly's senses, and the panel's demo buttons. */
  private flyLayer: Required<FlyInputs> = { sugar: 0, bitter: 0, loomL: 0, loomR: 0 };
  private demoLayer: Required<FlyInputs> = { sugar: 0, bitter: 0, loomL: 0, loomR: 0 };
  private ready: Promise<BrainMeta> | null = null;
  /** Wall time from start() to ready (download + decode), ms. */
  loadMs = 0;
  /** What the worker reports for its own load. */
  workerLoadMs = 0;

  get state(): FullBrainState { return this.stateValue; }
  get meta(): BrainMeta | null { return this.metaValue; }

  /** Spin up the worker and load the wiring. Resolves once the brain is running. */
  start(base = '/brain/'): Promise<BrainMeta> {
    if (this.ready) return this.ready;
    this.setState('loading');
    const startedAt = performance.now();
    this.ready = new Promise<BrainMeta>((resolve, reject) => {
      let worker: Worker;
      try {
        worker = new Worker(new URL('./simulation/whole-brain.worker.ts', import.meta.url), { type: 'module' });
      } catch (error) {
        const message = `Couldn't start the brain worker: ${(error as Error).message}`;
        this.fail(message); reject(new Error(message)); return;
      }
      this.worker = worker;
      worker.onmessage = (event: MessageEvent<BrainReply>) => {
        const reply = event.data;
        if (reply.type === 'ready') {
          this.metaValue = reply.meta; this.loadMs = performance.now() - startedAt; this.workerLoadMs = reply.loadMs;
          for (const [group, hz] of this.inputs) this.post({ type: 'input', group, hz });
          this.setState(this.paused ? 'paused' : 'running');
          resolve(reply.meta);
          this.pump();
        } else if (reply.type === 'activity') {
          this.handleActivity(reply.activity, reply.computeMs);
        } else if (reply.type === 'error') {
          this.fail(reply.message); reject(new Error(reply.message));
        }
      };
      worker.onerror = (event) => {
        event.preventDefault();
        const message = event.message || 'The brain worker failed to load. It may not be built into this version yet.';
        this.fail(message); reject(new Error(message));
      };
      worker.onmessageerror = () => { this.fail('The brain worker sent something unreadable.'); };
      this.post({ type: 'init', base });
    });
    this.ready.catch(() => { /* surfaced through onState */ });
    return this.ready;
  }

  /** Poisson drive onto one named group, in Hz (0 = off). */
  setInput(group: BrainGroup, hz: number): void {
    const value = Math.max(0, Math.round(hz));
    if ((this.inputs.get(group) ?? 0) === value) return;
    if (value) this.inputs.set(group, value); else this.inputs.delete(group);
    if (this.metaValue) this.post({ type: 'input', group, hz: value });
  }

  /** What the linked fly senses right now, each 0..1 (from lab.wholeBrainLink()). */
  setFlyInputs(inputs: FlyInputs): void { this.mergeLayer(this.flyLayer, inputs); }

  /** What the panel's demo buttons are feeding in, each 0..1. */
  setDemoInputs(inputs: FlyInputs): void { this.mergeLayer(this.demoLayer, inputs); }

  private mergeLayer(layer: Required<FlyInputs>, inputs: FlyInputs): void {
    const clamp = (v: number) => Math.max(0, Math.min(1, v));
    for (const k of ['sugar', 'bitter', 'loomL', 'loomR'] as const) if (inputs[k] !== undefined) layer[k] = clamp(inputs[k]!);
    // Behaviour-level inputs mapped onto the groups Shiu et al. used; each group gets the stronger layer.
    const f = this.flyLayer, d = this.demoLayer;
    this.setInput('sugarR', Math.max(f.sugar, d.sugar) * SUGAR_HZ);
    this.setInput('bitterR', Math.max(f.bitter, d.bitter) * BITTER_HZ);
    const l = Math.max(f.loomL, d.loomL) * LOOM_HZ, r = Math.max(f.loomR, d.loomR) * LOOM_HZ;
    this.setInput('lc4L', l); this.setInput('lplc2L', l); this.setInput('lc4R', r); this.setInput('lplc2R', r);
  }

  /** Demo drives off (a linked fly's own senses keep flowing). */
  rest(): void { this.setDemoInputs({ sugar: 0, bitter: 0, loomL: 0, loomR: 0 }); }

  /** Keep stepping even when the panel is off-screen (a fly in the room depends on it). */
  setKeepAwake(on: boolean): void {
    this.keepAwake = on;
    if (on) this.resume();
  }

  inputHz(group: BrainGroup): number { return this.inputs.get(group) ?? 0; }

  /** Last smoothed readout, or null before the first window. */
  latest(): FullBrainReadout | null { return this.readout; }

  onActivity(listener: ActivityListener): () => void {
    this.activityListeners.add(listener);
    return () => this.activityListeners.delete(listener);
  }

  onState(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  /** Stop stepping (the worker keeps its state). */
  pause(): void {
    if (this.keepAwake) return;
    this.paused = true; clearTimeout(this.timer);
    if (this.stateValue === 'running') this.setState('paused');
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    if (this.stateValue === 'paused') { this.setState('running'); this.pump(); }
  }

  /** Back to rest: membrane potentials and drives cleared. */
  reset(): void {
    this.setFlyInputs({ sugar: 0, bitter: 0, loomL: 0, loomR: 0 }); this.rest();
    this.readout = null; this.post({ type: 'reset' });
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.worker?.terminate(); this.worker = null;
    this.activityListeners.clear(); this.stateListeners.clear();
    this.stateValue = 'idle'; this.ready = null; this.metaValue = null;
  }

  // ---------------------------------------------------------------- internals
  private post(message: BrainRequest): void { this.worker?.postMessage(message); }

  private setState(state: FullBrainState, detail?: string): void {
    this.stateValue = state;
    for (const listener of this.stateListeners) listener(state, detail);
  }

  private fail(message: string): void {
    clearTimeout(this.timer);
    this.worker?.terminate(); this.worker = null; this.ready = null; this.inFlight = false;
    this.setState('error', message);
  }

  private pump(): void {
    if (this.inFlight || this.paused || !this.worker || !this.metaValue) return;
    this.inFlight = true; this.sentAt = performance.now();
    this.post({ type: 'step', ms: this.windowMs });
  }

  private handleActivity(activity: BrainActivity, computeMs: number): void {
    this.inFlight = false;
    const wall = Math.max(1, performance.now() - this.sentAt);
    const span = activity.windowMs || this.windowMs;
    // Smooth the rates a little: single neurons over 100 ms are lumpy.
    const k = Math.min(1, span / 250), prev = this.readout;
    const ema = (old: number | undefined, next: number) => old === undefined ? next : old + (next - old) * k;
    const rates = activity.rates;
    const cost = Math.max(computeMs, 1);
    const factorNow = span / Math.max(wall, cost);
    this.readout = {
      mn9Hz: ema(prev?.mn9Hz, rates.mn9 ?? 0),
      gfLHz: ema(prev?.gfLHz, rates.gfL ?? 0),
      gfRHz: ema(prev?.gfRHz, rates.gfR ?? 0),
      spikesPerSec: activity.totalSpikes / (span / 1000),
      awake: activity.awake,
      realTimeFactor: prev ? prev.realTimeFactor + (Math.min(1, factorNow) - prev.realTimeFactor) * .3 : Math.min(1, factorNow),
      tMs: activity.tMs,
    };
    for (const listener of this.activityListeners) listener(activity, this.readout);
    // Pacing: slow devices get shorter windows (smoother picture, same brain time per second);
    // fast ones wait so brain time never runs ahead of the clock.
    const msPerBrainMs = cost / span;
    this.windowMs = Math.max(20, Math.min(100, Math.round(TARGET_WALL_MS / msPerBrainMs / 10) * 10));
    const wait = Math.max(0, span - wall);
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.pump(), wait > 2 ? wait : 0);
  }
}

let shared: FullBrain | null = null;
/** One whole brain per page: it is big. */
export function fullBrain(): FullBrain { return shared ??= new FullBrain(); }

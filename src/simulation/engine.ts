/**
 * Whiff's world: a 32×32 floor with 8 units of sky, food dishes, scent
 * fields, rocks and up to 12 flies.
 *
 * Honest scope:
 * - Each fly's smell learning runs on the real FlyWire v783 mushroom-body
 *   wiring (see mushroom-body.ts): real connections, simplified rate neurons.
 * - Each fly's movement comes from a small ARTIFICIAL network (policy.ts)
 *   trained offline by reward. There are no scripted decisions: no "take off
 *   when bored", no "land near food", no "follow the crowd".
 * - This file is the environment. It is the only place that knows
 *   coordinates, which scent pays, and where other flies are. A fly's brain
 *   only ever receives its own senses: two antennae, crude "fly nearby"
 *   vision, touch, height, hunger and its own speed.
 */
import wiringJson from './mb-wiring.json';
import policyJson from './policy.json';
import { MushroomBody, type MbWiring } from './mushroom-body';
import { MovementPolicy, OBS_SIZE, PARAM_COUNT, type Action } from './policy';
import { applyWalls, stepBody, CEILING, FLY_SPEED, WALK_SPEED, WORLD_HALF, type Body } from './body';
import { blockTerrain, groundAt, type TerrainBlock } from './terrain';
import type {
  Behavior, BrainState, Evaluation, FlyView, LabEngine, LabOptions, LearningPoint, Odor,
  Relation, ScentMark, SensorInput, Snapshot, Source, Taste, WholeBrainLink, WholeBrainReadout, WorldItem, WorldItemKind,
} from './types.js';

export { WORLD_HALF, CEILING } from './body';

// ---------------------------------------------------------------------------
// Deterministic RNG (mulberry32). Same seed -> same stream, forever.
// ---------------------------------------------------------------------------
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return function rng(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Two-alternative choice; a genuine tie is broken by a seeded coin, never silently toward A. */
function choose(outputs: [number, number], tieBreakRoll: 0 | 1): 0 | 1 {
  if (outputs[0] > outputs[1]) return 0;
  if (outputs[1] > outputs[0]) return 1;
  return tieBreakRoll;
}

// ---------------------------------------------------------------------------
// World constants
// ---------------------------------------------------------------------------
const SENSOR_OFFSET_FORWARD = 0.35;
const SENSOR_OFFSET_LATERAL = 0.25;
const PLUME_SIGMA = 4; // horizontal spread of a scent dome
const PLUME_SIGMA_Y = 3; // scent thins out with height
const PLUME_PEAK = 1;
const CONTACT_RADIUS = 0.6;
const CONTACT_COOLDOWN = 1.2;
const HISTORY_LIMIT = 120;
const SENSOR_NOISE = 0.01;
const INITIAL_FOOD_PORTIONS = 6;
const FEEDING_DURATION = 1.6; // eating a bite takes time
const TASTING_DURATION = 0.45;
// --- Whole-brain link (one fly). Rates measured with scripts/brain-ref.py on FlyWire v783:
// sugar 100-200 Hz -> MN9 65-110 Hz, + bitter -> < 6 Hz; LC4/LPLC2 looming -> giant fibre 70-146 Hz.
/** MN9 (proboscis motor neuron) rate at which a linked fly commits to a bite. */
const MN9_BITE_HZ = 30;
/** Giant-fibre rate that launches an escape take-off. */
const GF_ESCAPE_HZ = 40;
/** How long a linked fly stands on a sweet dish waiting for its brain to decide. */
const LINK_TASTE_WINDOW = 0.9;
const ESCAPE_DURATION = 0.7;
const ESCAPE_COOLDOWN = 2.5;
/** Looming = closing speed / distance (1/s); this much saturates the detectors. */
const LOOM_FULL = 3;
const LOOM_RANGE = 6;
const POKE_DURATION = 0.4;
const HUNGER_RATE = 0.01; // per second
const BITE_SATIATION = 0.25;
/** Satiety: a fly this un-hungry is full and won't eat; it's hungry again above HUNGRY_AGAIN (hysteresis). */
const FULL_BELOW = 0.15;
const HUNGRY_AGAIN = 0.4;
/** A full fly that tastes food wanders off for this long before it tries a dish again. */
const FULL_COOLDOWN = 6;
const REGROW_INTERVAL = 20;
const MAX_FLIES = 12;
const FLY_SEPARATION = 0.6; // bodies can't overlap closer than this
const VISION_RANGE = 5;
const CVA_FLY_PEAK = 0.5; // every fly gives off a little cVA
const CVA_FLY_SIGMA = 1.5;
const CVA_MARK_PEAK = 0.8; // flies leave cVA where they eat
const CVA_MARK_SIGMA = 2;
const CVA_MARK_TAU = 30; // seconds
const MAX_MARKS = 40;
const FOLLOW_WINDOW = 20; // "ate where X had just eaten" if X ate there within this many seconds
const CROWD_PAIR_COOLDOWN = 1.5;
// Seeing other flies: nearest one within this range (crude compound-eye vision, not occluded by terrain).
const SIGHT_RANGE = 6;
// Lunge: a physical shove, loosely after the lunging/fencing males do over food (Chan & Kravitz 2007).
// Whether it ever pays is left to training; it always costs energy.
const LUNGE_THRESHOLD = 0.5;
const LUNGE_REACH = 1.0;
const LUNGE_SHOVE = 1.0;
const LUNGE_ENERGY = 0.3;
const LUNGE_COOLDOWN = 1.0;
// Trailing: within 2 units behind a moving fly, continuously, for 2 s = one "trailed" bout.
const TRAIL_RANGE = 2;
const TRAIL_BOUT = 2;

// --- Placeable world items -------------------------------------------------
const MAX_ITEMS = 16;
const ITEM_BOUND = 15;
const ITEM_MIN_SEPARATION = 1.5;
const ROCK_RADIUS = 0.7;
const ROCK_TOP = 1.0; // flies above this height pass over rocks
const FLY_RADIUS = 0.3;
const ROCK_BLOCK_DISTANCE = ROCK_RADIUS + FLY_RADIUS;
const UID_FORMAT = /^item-[1-9]\d*$/;
const MAX_UID_NUMBER = Number.MAX_SAFE_INTEGER;
const VALID_KINDS: WorldItemKind[] = ['food-a', 'food-b', 'food-c', 'scent-a', 'scent-b', 'scent-c', 'rock'];

const FLY_STYLES: [string, string][] = [
  ['Pip', '#d9822b'], ['Mo', '#3f8f6b'], ['Zuri', '#7a5cc4'], ['Kiki', '#d45a78'],
  ['Taro', '#2f7fb8'], ['Bo', '#9a7b2f'], ['Nia', '#c2402f'], ['Rex', '#4d6b2a'],
  ['Lulu', '#b8649f'], ['Ozzy', '#5b6f86'], ['Fen', '#2e9c9c'], ['Juno', '#a3642c'],
];
const HOMES: [number, number][] = [
  [0, 3], [-3, 6], [3, 6], [0, -6], [-6, 0], [6, 0],
  [-10, 8], [10, -8], [-10, -10], [10, 10], [-4, -12], [4, 12],
];

const WIRING = wiringJson as unknown as MbWiring;
const MBON_SIGNS = WIRING.mbons.map((m) => m.sign);
const MBON_TYPES = WIRING.mbons.map((m) => m.type);

export interface CircuitView {
  glomeruli: string[]; glom: Float32Array; pn: Float32Array; kc: Float32Array; mbon: Float32Array;
  mbonSign: number[]; mbonTypes: string[]; obs: Float32Array;
}
export type WhiffLab = LabEngine & {
  advance(dt: number): void; circuit(): CircuitView;
  moveItem(uid: string, x: number, z: number): boolean;
  editItem(uid: string, change: { kind?: WorldItemKind; foodPortions?: number; taste?: Taste }): boolean;
};
export type BrainTier = { name: 'full' | 'lite' | 'minimal'; kcFraction: number; hz: number; maxFlies: number };
const SHIPPED_POLICY = (policyJson as { params: number[] }).params;
// Never let a stale policy.json take the app down: a shape mismatch falls back to a
// do-nothing network (tests/policy.test.ts fails loudly on the mismatch instead).
const DEFAULT_POLICY = SHIPPED_POLICY.length === PARAM_COUNT ? SHIPPED_POLICY : new Array(PARAM_COUNT).fill(0);

function itemOdorOf(kind: WorldItemKind): Odor | null {
  switch (kind) {
    case 'food-a': case 'scent-a': return 'A';
    case 'food-b': case 'scent-b': return 'B';
    case 'food-c': case 'scent-c': return 'C';
    case 'rock': return null;
  }
}
function itemIsFood(kind: WorldItemKind): boolean {
  return kind === 'food-a' || kind === 'food-b' || kind === 'food-c';
}

type Dish = { foodPortions: number; x: number; z: number };

interface Fly {
  id: string; slot: number; name: string; color: string;
  body: Body;
  mb: MushroomBody;
  action: Action;
  obs: Float32Array;
  brainClock: number;
  prevValue: number;
  sensors: SensorInput;
  outputs: [number, number];
  kcActive: number;
  valence: { approach: number; avoid: number };
  learned: [number, number, number, number]; // value of A, B, cVA, C
  learnedClock: number;
  touch: number;
  hunger: number;
  energy: number;
  meals: number;
  encounters: number;
  trial: number;
  history: LearningPoint[];
  conditionExposures: number;
  behavior: Behavior;
  stopRemaining: number;
  stopTotal: number;
  cooldownRemaining: number;
  eatingFrom: Dish | null;
  last: { prediction: number; error: number; reward: number };
  lungeCooldown: number;
  lunges: number;
  lungeHits: number;
  knockOffs: number;
  /** What the feet are tasting while stopped on a dish (drives the whole brain's taste neurons). */
  tasting: 'sugar' | 'bitter' | null;
  /** Full: won't eat until hunger climbs back above HUNGRY_AGAIN. */
  full: boolean;
  /** Linked fly on a sweet dish: the bite waits for MN9. */
  pendingBite: (Dish & { taste?: Taste }) | null;
  escapeRemaining: number;
  escapeCooldown: number;
  escapeTurn: number;
  /** Looming drive per eye, 0..1, and last distance to each other fly (for closing speed). */
  loom: [number, number];
  loomPrev: Map<string, number>;
}

class Lab implements LabEngine {
  private readonly rng: () => number;
  private readonly policy: MovementPolicy;
  private readonly regrow: boolean;
  private readonly satiety: boolean;
  private readonly kcFraction: number;
  private readonly brainDt: number;
  private readonly maxFlies: number;
  private sources: Source[] = [
    // Equal distance from the first fly's start, so only learned value can break the tie.
    { id: 'A', x: -7, z: -1, foodPortions: INITIAL_FOOD_PORTIONS },
    { id: 'B', x: 7, z: -1, foodPortions: INITIAL_FOOD_PORTIONS },
  ];
  private items: WorldItem[] = [];
  private nextItemUid = 1;
  private flies: Fly[] = [];
  private nextFlyId = 1;
  private selected = '';
  /** The fly whose sensing drives the whole-brain model, and the model's latest readout. */
  private linked: string | null = null;
  private readout: WholeBrainReadout | null = null;
  private pokeLeft = 0;
  private pokeRight = 0;
  private time = 0;
  private rewardOdor: Odor = 'A';
  private learning = true;
  private lastEvent = 'Simulation ready.';
  private marks: ScentMark[] = [];
  private lastFeeder = new Map<Dish, { fly: string; time: number }>();
  private relations = new Map<string, Relation>();
  private crowdCooldown = new Map<string, number>();
  private trailTime = new Map<string, number>();
  private recentLunges: { x: number; z: number; time: number; hit: boolean }[] = [];
  private regrowClock = 0;
  private terrain: TerrainBlock[] = [];

  constructor(seed: number, opts: LabOptions & { policy?: ArrayLike<number> } = {}) {
    this.rng = makeRng(seed >>> 0);
    this.policy = new MovementPolicy(opts.policy ?? DEFAULT_POLICY);
    this.regrow = !!opts.regrow;
    this.satiety = opts.satiety ?? true;
    this.terrain = (opts.terrain ?? []).filter((t) => [t.x, t.z, t.w, t.d, t.h].every(Number.isFinite) && t.w > 0 && t.d > 0 && t.h > 0).map((t) => ({ ...t }));
    if (opts.starterDishes === 'items') {
      // Starter dishes as ordinary objects: same smell, same food, but movable, editable and removable.
      for (const src of this.sources) this.items.push({ uid: `item-${this.nextItemUid++}`, kind: src.id === 'A' ? 'food-a' : 'food-b', x: src.x, z: src.z, foodPortions: INITIAL_FOOD_PORTIONS, taste: src.id === this.rewardOdor ? 'sugar' : 'bitter' });
      this.sources = [];
    }
    const requestedFraction = opts.brain?.kcFraction ?? 1;
    const requestedHz = opts.brain?.hz ?? 10;
    const requestedMaxFlies = opts.maxFlies ?? MAX_FLIES;
    this.kcFraction = clamp(Number.isFinite(requestedFraction) ? requestedFraction : 1, 0.25, 1);
    const brainHz = clamp(Number.isFinite(requestedHz) ? requestedHz : 10, 4, 10);
    this.brainDt = 1 / brainHz;
    this.maxFlies = clamp(Math.floor(Number.isFinite(requestedMaxFlies) ? requestedMaxFlies : MAX_FLIES), 1, MAX_FLIES);
    const n = clamp(Math.floor(opts.flies ?? 1), 1, this.maxFlies);
    for (let i = 0; i < n; i++) this.addFly();
    this.selected = this.flies[0].id;
    this.lastEvent = 'Simulation ready.';
  }

  // -------------------------------------------------------------------------
  // Flies
  // -------------------------------------------------------------------------
  addFly(): string | null {
    if (this.flies.length >= this.maxFlies) {
      this.lastEvent = `That's the max: ${this.maxFlies} flies.`;
      return null;
    }
    const used = new Set(this.flies.map((f) => f.slot));
    let slot = 0;
    while (used.has(slot)) slot++;
    const [name, color] = FLY_STYLES[slot];
    const fly: Fly = {
      id: `fly-${this.nextFlyId++}`, slot, name, color,
      body: { x: 0, y: 0, z: 0, heading: 0, speed: 0, vy: 0, airborne: false, airtime: 0 },
      mb: new MushroomBody(WIRING, this.kcFraction),
      action: [0, 0, 0, 0, 0],
      obs: new Float32Array(OBS_SIZE),
      brainClock: 0, prevValue: 0,
      sensors: { left: [0, 0], right: [0, 0], crowd: [0, 0] },
      outputs: [0, 0], kcActive: 0, valence: { approach: 0, avoid: 0 },
      learned: [0, 0, 0, 0], learnedClock: 0,
      touch: 0, hunger: 0.6, energy: 0, meals: 0, encounters: 0, trial: 0, history: [],
      conditionExposures: 0, behavior: 'exploring', stopRemaining: 0, stopTotal: 0,
      cooldownRemaining: 0, eatingFrom: null, last: { prediction: 0, error: 0, reward: 0 },
      lungeCooldown: 0, lunges: 0, lungeHits: 0, knockOffs: 0,
      tasting: null, full: false, pendingBite: null, escapeRemaining: 0, escapeCooldown: 0, escapeTurn: 0, loom: [0, 0], loomPrev: new Map(),
    };
    this.flies.push(fly);
    this.sendHome(fly);
    this.refreshPassive(fly);
    this.lastEvent = `${name} joined. Fresh brain, knows nothing yet.`;
    return fly.id;
  }

  removeFly(id: string): boolean {
    const fly = this.flies.find((f) => f.id === id);
    if (!fly || this.flies.length <= 1) {
      this.lastEvent = fly ? "Can't remove the last fly." : `No fly with id "${id}".`;
      return false;
    }
    this.flies = this.flies.filter((f) => f !== fly);
    fly.eatingFrom = null;
    if (this.linked === id) this.linkWholeBrain(null);
    for (const key of [...this.relations.keys()]) if (key.split('>').includes(id)) this.relations.delete(key);
    for (const key of [...this.trailTime.keys()]) if (key.split('>').includes(id)) this.trailTime.delete(key);
    if (this.selected === id) this.selected = this.flies[0].id;
    this.lastEvent = `${fly.name} left the room.`;
    return true;
  }

  selectFly(id: string): void {
    if (this.flies.some((f) => f.id === id)) this.selected = id;
  }

  private ground(x: number, z: number): number { return this.terrain.length ? groundAt(this.terrain, x, z) : 0; }

  private get fly(): Fly {
    return this.flies.find((f) => f.id === this.selected) ?? this.flies[0];
  }

  private sendHome(fly: Fly): void {
    const [hx, hz] = HOMES[fly.slot];
    Object.assign(fly.body, { x: hx, y: 0, z: hz, heading: 0, speed: 0, vy: 0, airborne: false, airtime: 0 });
    const clear = (x: number, z: number) => this.ground(x, z) === 0 && this.ground(x + 0.5, z) === 0 && this.ground(x - 0.5, z) === 0 && this.ground(x, z + 0.5) === 0 && this.ground(x, z - 0.5) === 0 && this.items.every((it) => it.kind !== 'rock' || Math.hypot(it.x - x, it.z - z) >= ROCK_BLOCK_DISTANCE);
    if (!clear(hx, hz)) {
      search: for (let r = 1; r <= 12; r++) for (let a = 0; a < 24; a++) {
        const x = hx + Math.sin(a * Math.PI / 12) * r, z = hz + Math.cos(a * Math.PI / 12) * r;
        if (Math.abs(x) <= WORLD_HALF && Math.abs(z) <= WORLD_HALF && clear(x, z)) { fly.body.x = x; fly.body.z = z; break search; }
      }
    }
    fly.cooldownRemaining = 0;
    fly.behavior = 'exploring';
    fly.stopRemaining = 0;
    fly.stopTotal = 0;
    fly.eatingFrom = null;
  }

  // -------------------------------------------------------------------------
  // Sensing (environment side)
  // -------------------------------------------------------------------------
  private odourAt(px: number, py: number, pz: number, odor: Odor): number {
    let total = 0;
    // Each smell is a dome sitting on its dish's own ground (a mesa top, or the floor).
    const dome = (sx: number, sz: number) => {
      const dx = px - sx, dz = pz - sz, dy = py - this.ground(sx, sz);
      return PLUME_PEAK * Math.exp(-(dx * dx + dz * dz) / (2 * PLUME_SIGMA * PLUME_SIGMA)) * Math.exp(-(dy * dy) / (2 * PLUME_SIGMA_Y * PLUME_SIGMA_Y));
    };
    for (const s of this.sources) if (s.id === odor) total += dome(s.x, s.z);
    for (const it of this.items) if (itemOdorOf(it.kind) === odor) total += dome(it.x, it.z);
    return total;
  }

  private cvaAt(px: number, py: number, pz: number, self: Fly): number {
    let total = 0;
    for (const f of this.flies) {
      if (f === self) continue; // flies don't smell their own cVA here
      const dx = px - f.body.x, dy = py - f.body.y, dz = pz - f.body.z;
      total += CVA_FLY_PEAK * Math.exp(-(dx * dx + dy * dy + dz * dz) / (2 * CVA_FLY_SIGMA * CVA_FLY_SIGMA));
    }
    for (const m of this.marks) {
      const dx = px - m.x, dz = pz - m.z, dy = py - this.ground(m.x, m.z);
      const vertical = Math.exp(-(dy * dy) / (2 * PLUME_SIGMA_Y * PLUME_SIGMA_Y));
      total += m.strength * CVA_MARK_PEAK * vertical * Math.exp(-(dx * dx + dz * dz) / (2 * CVA_MARK_SIGMA * CVA_MARK_SIGMA));
    }
    return total;
  }

  private sense(fly: Fly): SensorInput {
    const b = fly.body;
    const fwdX = Math.sin(b.heading), fwdZ = Math.cos(b.heading);
    const rightX = Math.cos(b.heading), rightZ = -Math.sin(b.heading);
    const lx = b.x + fwdX * SENSOR_OFFSET_FORWARD - rightX * SENSOR_OFFSET_LATERAL;
    const lz = b.z + fwdZ * SENSOR_OFFSET_FORWARD - rightZ * SENSOR_OFFSET_LATERAL;
    const rx = b.x + fwdX * SENSOR_OFFSET_FORWARD + rightX * SENSOR_OFFSET_LATERAL;
    const rz = b.z + fwdZ * SENSOR_OFFSET_FORWARD + rightZ * SENSOR_OFFSET_LATERAL;
    const jitter = () => 1 + (this.rng() - 0.5) * 2 * SENSOR_NOISE;
    const read = (x: number, z: number, odor: Odor) => Math.max(0, this.odourAt(x, b.y, z, odor) * jitter());
    fly.sensors = {
      left: [read(lx, lz, 'A'), read(lx, lz, 'B')],
      right: [read(rx, rz, 'A'), read(rx, rz, 'B')],
      crowd: [Math.max(0, this.cvaAt(lx, b.y, lz, fly) * jitter()), Math.max(0, this.cvaAt(rx, b.y, rz, fly) * jitter())],
      // Only sample C when something smells of C, so A/B worlds keep the exact same noise stream.
      c: this.items.some((it) => itemOdorOf(it.kind) === 'C') ? [read(lx, lz, 'C'), read(rx, rz, 'C')] : [0, 0],
    };
    return fly.sensors;
  }

  /** Runs both antennae through the fly's mushroom body. Fills outputs/kcActive/valence. */
  private feel(fly: Fly): void {
    const s = fly.sensors, c = s.crowd ?? [0, 0], sc = s.c ?? [0, 0];
    const vl = fly.mb.run(fly.mb.encode(s.left[0], s.left[1], c[0], sc[0]));
    const vr = fly.mb.run(fly.mb.encode(s.right[0], s.right[1], c[1], sc[1]));
    fly.outputs = [vl, vr];
    fly.kcActive = fly.mb.activeFraction();
    fly.valence = fly.mb.valence();
  }

  private refreshLearned(fly: Fly): void {
    fly.learned = [fly.mb.probe(1, 0, 0), fly.mb.probe(0, 1, 0), fly.mb.probe(0, 0, 1), fly.mb.probe(0, 0, 0, 1)];
    fly.learnedClock = 0;
  }

  private refreshPassive(fly: Fly): void {
    this.sense(fly);
    this.refreshLearned(fly);
    this.feel(fly); // last, so the live circuit arrays show what the antennae smell
  }

  // -------------------------------------------------------------------------
  // The brain tick: senses → mushroom body → movement network
  // -------------------------------------------------------------------------
  private observe(fly: Fly): Float32Array {
    const o = fly.obs, b = fly.body, s = fly.sensors, c = s.crowd ?? [0, 0];
    // Encoders present each sense as a strength plus a left-vs-right comparison,
    // the way fly brains compare their two antennae.
    const mean = (fly.outputs[0] + fly.outputs[1]) / 2;
    const sc = s.c ?? [0, 0];
    const left = s.left[0] + s.left[1] + sc[0], right = s.right[0] + s.right[1] + sc[1];
    o[0] = mean;
    o[1] = clamp((fly.outputs[1] - fly.outputs[0]) * 10, -1, 1);
    o[2] = clamp((mean - fly.prevValue) * 5, -1, 1);
    o[3] = (left + right) / 2 / ((left + right) / 2 + 0.25);
    o[4] = clamp(((right - left) / (right + left + 0.02)) * 3, -1, 1);
    o[5] = o[6] = o[7] = o[8] = 0;
    const fwdX = Math.sin(b.heading), fwdZ = Math.cos(b.heading);
    for (const other of this.flies) {
      if (other === fly) continue;
      const dx = other.body.x - b.x, dy = other.body.y - b.y, dz = other.body.z - b.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d >= VISION_RANGE || d < 1e-6) continue;
      const bearing = Math.atan2(dx * fwdZ - dz * fwdX, dx * fwdX + dz * fwdZ); // + is to the fly's right
      const sector = Math.abs(bearing) <= Math.PI / 4 ? 5 : Math.abs(bearing) >= (3 * Math.PI) / 4 ? 7 : bearing > 0 ? 6 : 8;
      o[sector] = Math.min(1, o[sector] + (1 - d / VISION_RANGE));
    }
    o[9] = fly.touch;
    const here = this.ground(b.x, b.z);
    o[10] = (b.y - here) / CEILING;
    o[11] = clamp(b.vy / 2, -1, 1);
    o[12] = b.airborne ? 1 : 0;
    o[13] = fly.hunger;
    o[14] = b.speed / FLY_SPEED;
    const cva = (c[0] + c[1]) / 2;
    o[15] = cva / (cva + 0.25);
    // New sense: is the ground in front higher (a wall or mesa edge) or lower (a drop)?
    o[16] = clamp((this.ground(b.x + fwdX * 1.2, b.z + fwdZ * 1.2) - here) / 2, -1, 1);
    // Seeing the nearest other fly: how close, which side, and whether it's eating.
    let nearest: Fly | null = null, nd = SIGHT_RANGE, nSide = 0;
    for (const other of this.flies) {
      if (other === fly) continue;
      const dx = other.body.x - b.x, dy = other.body.y - b.y, dz = other.body.z - b.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < nd && d > 1e-6) { nd = d; nearest = other; nSide = (dx * fwdZ - dz * fwdX) / d; }
    }
    o[17] = nearest ? 1 - nd / SIGHT_RANGE : 0;
    o[18] = nearest ? nSide : 0;
    o[19] = nearest && nearest.behavior === 'feeding' ? 1 : 0;
    fly.prevValue = mean;
    return o;
  }

  private brainTick(fly: Fly): void {
    if (this.learning) {
      fly.mb.recover(this.brainDt);
      fly.learnedClock += this.brainDt;
      if (fly.learnedClock >= 1) this.refreshLearned(fly);
    }
    this.sense(fly);
    this.feel(fly);
    this.policy.act(this.observe(fly), fly.action);
    fly.touch *= 0.5;
  }

  // -------------------------------------------------------------------------
  // Contacts, rewards, learning
  // -------------------------------------------------------------------------
  private recordTrial(fly: Fly, reward: number): void {
    fly.trial += 1;
    fly.history.push({ trial: fly.trial, a: fly.learned[0], b: fly.learned[1], reward });
    if (fly.history.length > HISTORY_LIMIT) fly.history.shift();
  }

  private occupied(dish: Dish, by: Fly): boolean {
    return this.flies.some((f) => f !== by && f.eatingFrom === dish);
  }

  private checkContact(fly: Fly): boolean {
    if (fly.cooldownRemaining > 0 || fly.stopRemaining > 0 || fly.body.airborne) return false;
    const b = fly.body;
    const near = (d: Dish) => Math.hypot(b.x - d.x, b.z - d.z) <= CONTACT_RADIUS && Math.abs(b.y - this.ground(d.x, d.z)) < 0.3;
    for (const s of this.sources) {
      if (Number.isFinite(s.x) && near(s) && !this.occupied(s, fly)) return this.contact(fly, s.id, s);
    }
    for (const it of this.items) {
      if (itemIsFood(it.kind) && near(it) && !this.occupied(it, fly)) return this.contact(fly, itemOdorOf(it.kind)!, it);
    }
    return false;
  }

  /** Tasting food: the one place a reward exists. It reaches the brain only as dopamine. */
  private contact(fly: Fly, odor: Odor, dish: Dish & { taste?: Taste }): boolean {
    // The dish's own taste decides the reward; dishes without one follow the reward-odour rule.
    const isRewardOdor = (dish.taste ?? (odor === this.rewardOdor ? 'sugar' : 'bitter')) === 'sugar';
    const hasFood = dish.foodPortions > 0;
    // A full fly still tastes, but sugar isn't a reward to it (fed flies barely learn from sugar;
    // Krashes & Waddell 2008) and it won't eat. Bitter is still bad.
    const full = fly.full;
    const reward = isRewardOdor ? (hasFood && !full ? 1 : 0) : -0.5;
    const fed = isRewardOdor && hasFood && !full;

    // What the fly smells with its whole head at the moment of tasting.
    const s = fly.sensors, c = s.crowd ?? [0, 0], sc = s.c ?? [0, 0];
    const prediction = fly.mb.run(fly.mb.encode((s.left[0] + s.right[0]) / 2, (s.left[1] + s.right[1]) / 2, (c[0] + c[1]) / 2, (sc[0] + sc[1]) / 2));
    if (this.learning) fly.mb.learn(reward, prediction);
    fly.last = { prediction, error: reward - prediction, reward };
    this.refreshLearned(fly);
    this.feel(fly);
    this.recordTrial(fly, reward);
    fly.encounters += 1;
    fly.cooldownRemaining = CONTACT_COOLDOWN;
    fly.eatingFrom = dish;
    fly.body.speed = 0;
    fly.tasting = isRewardOdor ? 'sugar' : 'bitter';

    if (fed && fly.id === this.linked) {
      // The whole brain decides: stand here tasting sugar until the real MN9 fires (or give up).
      fly.pendingBite = dish;
      fly.behavior = 'tasting';
      fly.stopTotal = fly.stopRemaining = LINK_TASTE_WINDOW;
      this.lastEvent = `${fly.name} · Tasting sugar on odour ${odor}: waiting for its MN9 (proboscis) neuron to fire. Reward ${reward.toFixed(2)}, prediction error ${(reward - prediction).toFixed(3)}.`;
      return true;
    }
    if (fed) {
      this.bite(fly, dish);
      this.lastEvent = `${fly.name} · Contact with odour ${odor} (rewarded odour): fed, reward ${reward.toFixed(2)}, prediction error ${(reward - prediction).toFixed(3)}.`;
    } else {
      fly.behavior = 'tasting';
      fly.stopTotal = fly.stopRemaining = TASTING_DURATION;
      const note = isRewardOdor ? (full && hasFood ? 'full, not eating' : 'no food left') : 'bitter odour';
      if (full && isRewardOdor && hasFood) fly.cooldownRemaining = FULL_COOLDOWN; // wander off for a while
      this.lastEvent = `${fly.name} · Contact with odour ${odor} (${note}): reward ${reward.toFixed(2)}, prediction error ${(reward - prediction).toFixed(3)}.`;
    }
    return true;
  }

  /** Taking a bite: food off the dish, hunger down, a feeding pause. */
  private bite(fly: Fly, dish: Dish): void {
    dish.foodPortions -= 1;
    fly.meals += 1;
    fly.hunger = Math.max(0, fly.hunger - BITE_SATIATION);
    if (this.satiety && fly.hunger < FULL_BELOW) fly.full = true;
    fly.behavior = 'feeding';
    fly.stopTotal = fly.stopRemaining = FEEDING_DURATION;
    fly.eatingFrom = dish;
    this.depositMark(dish.x, dish.z);
    const prev = this.lastFeeder.get(dish);
    if (prev && prev.fly !== fly.id && this.time - prev.time <= FOLLOW_WINDOW && this.flies.some((f) => f.id === prev.fly)) {
      this.relation(fly.id, prev.fly).ateAfter += 1;
    }
    this.lastFeeder.set(dish, { fly: fly.id, time: this.time });
  }

  // -------------------------------------------------------------------------
  // Whole-brain link
  // -------------------------------------------------------------------------
  linkWholeBrain(flyId: string | null): void {
    const next = flyId && this.flies.some((f) => f.id === flyId) ? flyId : null;
    if (next === this.linked) return;
    const prev = this.flies.find((f) => f.id === this.linked);
    if (prev) { prev.pendingBite = null; prev.loom = [0, 0]; prev.loomPrev.clear(); }
    this.linked = next;
    this.readout = null;
    this.pokeLeft = this.pokeRight = 0;
  }

  wholeBrainLink(): WholeBrainLink | null {
    const fly = this.flies.find((f) => f.id === this.linked);
    if (!fly) return null;
    const onDish = fly.stopRemaining > 0 && fly.behavior !== 'escaping';
    return {
      flyId: fly.id, name: fly.name,
      sugar: onDish && fly.tasting === 'sugar' ? 1 : 0,
      bitter: onDish && fly.tasting === 'bitter' ? 1 : 0,
      loomL: fly.loom[0], loomR: fly.loom[1],
      waitingForMn9: fly.pendingBite !== null,
    };
  }

  applyWholeBrain(readout: WholeBrainReadout | null): void {
    this.readout = readout && [readout.mn9Hz, readout.gfLHz, readout.gfRHz].every(Number.isFinite) ? { ...readout } : null;
  }

  poke(side: 'left' | 'right'): void {
    if (!this.linked) return;
    if (side === 'left') this.pokeLeft = POKE_DURATION; else this.pokeRight = POKE_DURATION;
  }

  /** Looming per eye for the linked fly: other flies closing in fast, plus pokes. Only expansion rate, never positions. */
  private senseLooming(fly: Fly, dt: number): void {
    const b = fly.body, decay = Math.exp(-dt / 0.15);
    let left = fly.loom[0] * decay, right = fly.loom[1] * decay;
    const lx = Math.cos(b.heading), lz = -Math.sin(b.heading); // unit vector to the fly's left (positive turn)
    for (const other of this.flies) {
      if (other === fly) continue;
      const dx = other.body.x - b.x, dz = other.body.z - b.z, dy = other.body.y - b.y;
      const d = Math.hypot(dx, dy, dz);
      const prev = fly.loomPrev.get(other.id);
      fly.loomPrev.set(other.id, d);
      if (prev === undefined || d > LOOM_RANGE || d < 1e-3) continue;
      const closing = (prev - d) / dt;
      if (closing <= 0) continue;
      const loom = Math.min(1, closing / d / LOOM_FULL);
      if (dx * lx + dz * lz >= 0) left = Math.max(left, loom); else right = Math.max(right, loom);
    }
    if (this.pokeLeft > 0) { left = 1; this.pokeLeft = Math.max(0, this.pokeLeft - dt); }
    if (this.pokeRight > 0) { right = 1; this.pokeRight = Math.max(0, this.pokeRight - dt); }
    fly.loom = [left, right];
  }

  /** Applies the latest whole-brain readout to the linked fly: bite on MN9, escape on the giant fibre. */
  private obeyWholeBrain(fly: Fly): void {
    const r = this.readout;
    if (!r) return;
    const gf = Math.max(r.gfLHz, r.gfRHz);
    if (gf >= GF_ESCAPE_HZ && fly.escapeCooldown <= 0 && fly.escapeRemaining <= 0) {
      // Giant fibre: abort whatever it was doing and launch away from the looming side.
      fly.pendingBite = null;
      fly.eatingFrom = null;
      fly.stopRemaining = fly.stopTotal = 0;
      fly.tasting = null;
      fly.behavior = 'escaping';
      fly.escapeRemaining = ESCAPE_DURATION;
      fly.escapeCooldown = ESCAPE_COOLDOWN;
      fly.escapeTurn = r.gfLHz >= r.gfRHz ? -1 : 1; // looming on the left: turn right (positive turn = left)
      this.lastEvent = `${fly.name} · Giant fibre fired (L ${r.gfLHz.toFixed(0)} / R ${r.gfRHz.toFixed(0)} Hz): escape take-off.`;
      return;
    }
    const dish = fly.pendingBite;
    if (dish && r.mn9Hz >= MN9_BITE_HZ) {
      fly.pendingBite = null;
      if (dish.foodPortions > 0) {
        this.bite(fly, dish);
        this.lastEvent = `${fly.name} · MN9 fired at ${r.mn9Hz.toFixed(0)} Hz: proboscis out, it takes a bite.`;
      }
    }
  }

  private depositMark(x: number, z: number): void {
    this.marks.push({ x, z, strength: 1 });
    if (this.marks.length > MAX_MARKS) this.marks.shift();
  }

  /**
   * A lunge is physics plus a cost: the nearest fly in front within reach gets
   * shoved back; if it was eating, it's knocked off the dish. Nothing decides
   * *when* to lunge except the movement network's lunge output.
   */
  private lunge(fly: Fly): void {
    fly.lungeCooldown = LUNGE_COOLDOWN;
    fly.energy += LUNGE_ENERGY;
    fly.lunges += 1;
    const b = fly.body, fx = Math.sin(b.heading), fz = Math.cos(b.heading);
    let target: Fly | null = null, best = LUNGE_REACH;
    for (const other of this.flies) {
      if (other === fly || other.body.airborne) continue;
      const dx = other.body.x - b.x, dz = other.body.z - b.z, d = Math.hypot(dx, dz);
      if (d < best && d > 1e-6 && (dx * fx + dz * fz) / d > 0.5 && Math.abs(other.body.y - b.y) < 0.5) { best = d; target = other; }
    }
    this.recentLunges.push({ x: b.x + fx * 0.5, z: b.z + fz * 0.5, time: this.time, hit: !!target });
    if (!target) return;
    fly.lungeHits += 1;
    const t = target.body, dx = t.x - b.x, dz = t.z - b.z, d = Math.hypot(dx, dz) || 1;
    const px = t.x, pz = t.z;
    t.x += (dx / d) * LUNGE_SHOVE; t.z += (dz / d) * LUNGE_SHOVE;
    applyWalls(t);
    if (this.terrain.length) blockTerrain(this.terrain, t, px, pz, FLY_RADIUS);
    target.touch = 1;
    if (target.stopRemaining > 0) {
      target.stopRemaining = 0; target.stopTotal = 0; target.behavior = 'exploring';
      target.eatingFrom = null; target.cooldownRemaining = CONTACT_COOLDOWN;
      fly.knockOffs += 1;
    }
    this.relation(fly.id, target.id).fought += 1;
  }

  /** Counts trailing bouts: A within 2 units behind a moving B, continuously for 2 s. Measured, never steered. */
  private countTrailing(dt: number): void {
    for (const a of this.flies) for (const bFly of this.flies) {
      if (a === bFly) continue;
      const key = `${a.id}>${bFly.id}`, B = bFly.body, A = a.body;
      const dx = A.x - B.x, dz = A.z - B.z, d = Math.hypot(dx, dz);
      const behind = B.speed > 0.3 && d < TRAIL_RANGE && d > 1e-6 && (dx * Math.sin(B.heading) + dz * Math.cos(B.heading)) / d < -0.5;
      const prev = this.trailTime.get(key) ?? 0;
      if (!behind) { if (prev) this.trailTime.delete(key); continue; }
      const now = prev + dt;
      this.trailTime.set(key, now);
      if (prev < TRAIL_BOUT && now >= TRAIL_BOUT) this.relation(a.id, bFly.id).trailed += 1;
    }
  }

  private relation(from: string, to: string): Relation {
    const key = `${from}>${to}`;
    let r = this.relations.get(key);
    if (!r) { r = { from, to, ateAfter: 0, bumped: 0, trailed: 0, fought: 0 }; this.relations.set(key, r); }
    return r;
  }

  // -------------------------------------------------------------------------
  // Physics
  // -------------------------------------------------------------------------
  private applyRockCollisions(fly: Fly): void {
    const b = fly.body;
    if (!Number.isFinite(b.x) || !Number.isFinite(b.z)) return;
    for (let pass = 0; pass < 4; pass++) {
      let corrected = false;
      for (const it of this.items) {
        if (it.kind !== 'rock') continue;
        const rockGround = this.ground(it.x, it.z);
        if (b.y >= rockGround + ROCK_TOP || b.y < rockGround - 0.3) continue; // over it, or below its ledge
        const dx = b.x - it.x, dz = b.z - it.z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        if (dist < ROCK_BLOCK_DISTANCE && dist > 1e-6) {
          const nx = dx / dist, nz = dz / dist;
          b.x = it.x + nx * ROCK_BLOCK_DISTANCE;
          b.z = it.z + nz * ROCK_BLOCK_DISTANCE;
          const vx = Math.sin(b.heading), vz = Math.cos(b.heading);
          const dot = vx * nx + vz * nz;
          b.heading = Math.atan2(vx - 2 * dot * nx, vz - 2 * dot * nz);
          fly.touch = 1;
          corrected = true;
        } else if (dist <= 1e-6) {
          b.x = it.x + ROCK_BLOCK_DISTANCE;
          corrected = true;
        }
      }
      if (!corrected) break;
    }
  }

  /** Bodies can't overlap. A fly that's eating holds its spot; others get pushed. */
  private applyFlyCollisions(): void {
    for (let i = 0; i < this.flies.length; i++) {
      for (let j = i + 1; j < this.flies.length; j++) {
        const a = this.flies[i], c = this.flies[j];
        const dx = c.body.x - a.body.x, dy = c.body.y - a.body.y, dz = c.body.z - a.body.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d >= FLY_SEPARATION) continue;
        const nx = d > 1e-6 ? dx / d : 1, nz = d > 1e-6 ? dz / d : 0;
        const overlap = FLY_SEPARATION - d;
        const aHolds = a.stopRemaining > 0, cHolds = c.stopRemaining > 0;
        const shareA = aHolds && !cHolds ? 0 : cHolds && !aHolds ? 1 : 0.5;
        a.body.x -= nx * overlap * shareA; a.body.z -= nz * overlap * shareA;
        c.body.x += nx * overlap * (1 - shareA); c.body.z += nz * overlap * (1 - shareA);
        a.touch = c.touch = 1;
        const noteCrowd = (bumper: Fly, eater: Fly) => {
          const key = `${bumper.id}>${eater.id}`;
          if ((this.crowdCooldown.get(key) ?? 0) > this.time) return;
          this.crowdCooldown.set(key, this.time + CROWD_PAIR_COOLDOWN);
          this.relation(bumper.id, eater.id).bumped += 1;
        };
        if (cHolds && !aHolds) noteCrowd(a, c);
        if (aHolds && !cHolds) noteCrowd(c, a);
      }
    }
  }

  advance(dt: number): void {
    const safeDt = Number.isFinite(dt) ? dt : 0;
    const clampedDt = clamp(safeDt, 0, 0.25);
    // A zero-length step is a true no-op: nothing moves and no RNG is consumed.
    if (clampedDt <= 0) return;
    this.time += clampedDt;

    for (const m of this.marks) m.strength *= Math.exp(-clampedDt / CVA_MARK_TAU);
    this.marks = this.marks.filter((m) => m.strength > 0.02);
    if (this.regrow) {
      this.regrowClock += clampedDt;
      if (this.regrowClock >= REGROW_INTERVAL) {
        this.regrowClock -= REGROW_INTERVAL;
        for (const s of this.sources) s.foodPortions = Math.min(INITIAL_FOOD_PORTIONS, s.foodPortions + 1);
        for (const it of this.items) if (itemIsFood(it.kind)) it.foodPortions = Math.min(INITIAL_FOOD_PORTIONS, it.foodPortions + 1);
      }
    }

    for (const fly of this.flies) {
      fly.hunger = Math.min(1, fly.hunger + HUNGER_RATE * clampedDt);
      if (fly.full && fly.hunger > HUNGRY_AGAIN) fly.full = false;
      if (fly.cooldownRemaining > 0) fly.cooldownRemaining = Math.max(0, fly.cooldownRemaining - clampedDt);
      if (fly.escapeCooldown > 0) fly.escapeCooldown = Math.max(0, fly.escapeCooldown - clampedDt);
      if (fly.id === this.linked) { this.senseLooming(fly, clampedDt); this.obeyWholeBrain(fly); }
      if (fly.stopRemaining > 0) {
        // Eating takes time: the body stays put, senses stay live.
        fly.body.speed = 0;
        fly.stopRemaining = Math.max(0, fly.stopRemaining - clampedDt);
        fly.brainClock -= clampedDt;
        if (fly.brainClock <= 0) { this.sense(fly); this.feel(fly); fly.brainClock += this.brainDt; }
        if (fly.stopRemaining <= 0) {
          if (fly.pendingBite) {
            fly.pendingBite = null;
            this.lastEvent = `${fly.name} · Its MN9 never fired: no bite this time.`;
          }
          fly.tasting = null;
          fly.behavior = 'exploring';
          fly.stopTotal = 0;
          fly.eatingFrom = null;
          fly.cooldownRemaining = CONTACT_COOLDOWN;
        }
        continue;
      }
      // Flies taste with their feet: standing on a dish is a contact (not mid-escape).
      if (fly.escapeRemaining <= 0 && this.checkContact(fly)) continue;
      fly.brainClock -= clampedDt;
      if (fly.brainClock <= 0) {
        this.brainTick(fly);
        fly.brainClock += this.brainDt;
        if (fly.brainClock <= 0) fly.brainClock = this.brainDt;
      }
      if (fly.escapeRemaining > 0) {
        // Giant-fibre escape overrides the movement network: jump, climb, veer away.
        fly.action[0] = fly.escapeTurn; fly.action[1] = 1; fly.action[2] = 1; fly.action[3] = 1; fly.action[4] = -1;
        fly.escapeRemaining = Math.max(0, fly.escapeRemaining - clampedDt);
        if (fly.escapeRemaining <= 0) fly.behavior = 'exploring';
      }
      const b = fly.body, prevX = b.x, prevZ = b.z;
      fly.energy += stepBody(b, fly.action, clampedDt, this.ground(prevX, prevZ)) * clampedDt;
      const before = b.heading;
      applyWalls(b);
      if (b.heading !== before) fly.touch = 1;
      if (this.terrain.length) {
        if (blockTerrain(this.terrain, b, prevX, prevZ, FLY_RADIUS)) fly.touch = 1;
        const g = this.ground(b.x, b.z);
        if (!b.airborne) b.y = g; // walking off a mesa edge drops you to the floor below
        else if (b.y < g) b.y = g;
      }
      this.applyRockCollisions(fly);
      if (fly.lungeCooldown > 0) fly.lungeCooldown = Math.max(0, fly.lungeCooldown - clampedDt);
      if (fly.action[4] > LUNGE_THRESHOLD && fly.lungeCooldown <= 0 && !b.airborne) this.lunge(fly);
    }
    this.applyFlyCollisions();
    this.countTrailing(clampedDt);
    this.recentLunges = this.recentLunges.filter((l) => this.time - l.time < 0.6);
    // Shoves from other flies must not push anyone through a wall or onto terrain.
    for (const fly of this.flies) {
      applyWalls(fly.body);
      if (!this.terrain.length) continue;
      const b = fly.body;
      if (blockTerrain(this.terrain, b, b.x, b.z, FLY_RADIUS)) fly.touch = 1;
      if (!b.airborne && fly.stopRemaining <= 0) b.y = this.ground(b.x, b.z);
    }
  }

  step(dt: number): Snapshot {
    this.advance(dt);
    return this.snapshot();
  }

  // -------------------------------------------------------------------------
  // Read-out
  // -------------------------------------------------------------------------
  /**
   * Live, read-only view of the selected fly's circuit (right antenna's last
   * pass) for the inspector. Arrays are the engine's own buffers: read, never write.
   */
  circuit(): CircuitView {
    const mb = this.fly.mb;
    return { glomeruli: WIRING.glomeruli, glom: mb.glom, pn: mb.pn, kc: mb.kc, mbon: mb.mbon, mbonSign: MBON_SIGNS, mbonTypes: MBON_TYPES, obs: this.fly.obs };
  }
  private brainOf(fly: Fly): BrainState {
    const s = fly.sensors;
    return {
      sensory: [s.left[0], s.left[1], s.right[0], s.right[1]],
      weights: [fly.learned[0], fly.learned[1]],
      outputs: [...fly.outputs] as [number, number],
      prediction: fly.last.prediction,
      reward: fly.last.reward,
      error: fly.last.error,
      crowdValue: fly.learned[2],
      valueC: fly.learned[3],
      kcActive: fly.kcActive,
      mbon: { ...fly.valence },
      motor: [...fly.action] as [number, number, number, number, number],
    };
  }

  private viewOf(fly: Fly): FlyView {
    const b = fly.body;
    return {
      id: fly.id, name: fly.name, color: fly.color,
      x: b.x, y: b.y, z: b.z, heading: b.heading, speed: b.speed, airborne: b.airborne,
      behavior: fly.behavior,
      feedingProgress: fly.stopTotal > 0 ? clamp((fly.stopTotal - fly.stopRemaining) / fly.stopTotal, 0, 1) : 0,
      meals: fly.meals, hunger: fly.hunger, full: fly.full, energy: fly.energy,
      lunges: fly.lunges, lungeHits: fly.lungeHits, knockOffs: fly.knockOffs,
      valueA: fly.learned[0], valueB: fly.learned[1], valueC: fly.learned[3], crowdValue: fly.learned[2],
    };
  }

  snapshot(): Snapshot {
    const fly = this.fly;
    const s = fly.sensors;
    const ids = new Set(this.flies.map((f) => f.id));
    return {
      time: this.time,
      fly: { x: fly.body.x, y: fly.body.y, z: fly.body.z, heading: fly.body.heading, speed: fly.body.speed, airborne: fly.body.airborne },
      sources: this.sources.map((src) => ({ ...src })),
      sensors: { left: [...s.left] as [number, number], right: [...s.right] as [number, number], crowd: [...(s.crowd ?? [0, 0])] as [number, number], c: [...(s.c ?? [0, 0])] as [number, number] },
      brain: this.brainOf(fly),
      trial: fly.trial,
      rewardOdor: this.rewardOdor,
      learning: this.learning,
      history: fly.history.map((h) => ({ ...h })),
      lastEvent: this.lastEvent,
      encounters: fly.encounters,
      behavior: fly.behavior,
      feedingProgress: fly.stopTotal > 0 ? clamp((fly.stopTotal - fly.stopRemaining) / fly.stopTotal, 0, 1) : 0,
      meals: fly.meals,
      totalMeals: this.flies.reduce((sum, f) => sum + f.meals, 0),
      items: this.items.map((it) => ({ ...it })),
      flies: this.flies.map((f) => this.viewOf(f)),
      selectedFly: fly.id,
      marks: this.marks.map((m) => ({ ...m })),
      relations: [...this.relations.values()].filter((r) => ids.has(r.from) && ids.has(r.to)).map((r) => ({ ...r })),
      terrain: this.terrain.map((t) => ({ ...t })),
      lunges: this.recentLunges.map((l) => ({ ...l })),
    };
  }

  // -------------------------------------------------------------------------
  // Experimenter controls
  // -------------------------------------------------------------------------
  setLearning(enabled: boolean): void {
    this.learning = enabled;
    this.lastEvent = enabled ? 'Learning enabled.' : 'Learning frozen: weights will not change.';
  }

  setRewardOdor(odor: Odor): void {
    this.rewardOdor = odor;
    // Dishes with their own taste follow along: the ones that smell of `odor` become sugar, the rest bitter.
    for (const it of this.items) if (itemIsFood(it.kind) && it.taste) it.taste = itemOdorOf(it.kind) === odor ? 'sugar' : 'bitter';
    this.lastEvent = `Reward reassigned to odour ${odor} (environment only; learned weights unchanged).`;
  }

  condition(trials = 20, pair?: { sugar: Odor; bitter: Odor }): Snapshot {
    const requested = Number.isFinite(trials) ? Math.floor(trials) : 0;
    const safeTrials = clamp(requested, 0, 10_000);
    const fly = this.fly;
    // Default pairing keeps the classic A/B alternation (A first) and the reward-odour rule.
    const valid = pair && pair.sugar !== pair.bitter && ['A', 'B', 'C'].includes(pair.sugar) && ['A', 'B', 'C'].includes(pair.bitter);
    const order: Odor[] = valid ? [pair!.sugar, pair!.bitter] : ['A', 'B'];
    const sugar: Odor = valid ? pair!.sugar : this.rewardOdor;
    for (let i = 0; i < safeTrials; i++) {
      // Balanced, alternating exposures on a persistent counter (first, second, first, ... across calls).
      const odor: Odor = order[fly.conditionExposures % 2];
      fly.conditionExposures += 1;
      const reward = odor === sugar ? 1 : -0.5;
      const a = odor === 'A' ? PLUME_PEAK : 0, b = odor === 'B' ? PLUME_PEAK : 0, c = odor === 'C' ? PLUME_PEAK : 0;
      // The odour is presented to both antennae at the reference concentration.
      fly.sensors = { left: [a, b], right: [a, b], crowd: [0, 0], c: [c, c] };
      const prediction = fly.mb.run(fly.mb.encode(a, b, 0, c));
      if (this.learning) fly.mb.learn(reward, prediction);
      fly.last = { prediction, error: reward - prediction, reward };
      this.refreshLearned(fly);
      this.recordTrial(fly, reward);
    }
    this.feel(fly);
    this.lastEvent = this.learning
      ? `Completed ${safeTrials} balanced conditioning trials: dopamine teaching in ${fly.name}'s mushroom body.`
      : `Conditioning requested (${safeTrials} trials) but learning is frozen: weights unchanged.`;
    return this.snapshot();
  }

  resetMemory(): void {
    const fly = this.fly;
    fly.mb.reset();
    fly.history = [];
    fly.trial = 0;
    fly.conditionExposures = 0;
    fly.encounters = 0;
    fly.last = { prediction: 0, error: 0, reward: 0 };
    // Keep the current physical reading; only recompute what it means to a naive brain.
    this.feel(fly);
    this.refreshLearned(fly);
    this.lastEvent = `Memory reset for ${fly.name}: learned synapses back to naive. Reward assignment kept.`;
  }

  resetPosition(): void {
    for (const fly of this.flies) {
      this.sendHome(fly);
      this.refreshPassive(fly);
    }
    this.lastEvent = 'Flies back at their start spots.';
  }

  swapSources(): void {
    if (this.sources.length >= 2) {
      const [first, second] = this.sources;
      [first.x, second.x] = [second.x, first.x];
      [first.z, second.z] = [second.z, first.z];
    } else {
      // Starter dishes live as items: swap the first A food with the first B food.
      const a = this.items.find((it) => it.kind === 'food-a'), b = this.items.find((it) => it.kind === 'food-b');
      if (a && b) { [a.x, b.x] = [b.x, a.x]; [a.z, b.z] = [b.z, a.z]; }
    }
    for (const fly of this.flies) this.refreshPassive(fly);
    this.lastEvent = 'Source locations swapped.';
  }

  moveSource(id: Odor, x: number, z: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      this.lastEvent = `Ignored moveSource(${id}, ...): coordinates must be finite.`;
      return;
    }
    const cx = clamp(x, -WORLD_HALF, WORLD_HALF), cz = clamp(z, -WORLD_HALF, WORLD_HALF);
    const source = this.sources.find((s) => s.id === id);
    if (source) { source.x = cx; source.z = cz; }
    for (const fly of this.flies) this.refreshPassive(fly);
    this.lastEvent = `Source ${id} moved to (${cx.toFixed(1)}, ${cz.toFixed(1)}).`;
  }

  refillFood(): void {
    for (const s of this.sources) s.foodPortions = INITIAL_FOOD_PORTIONS;
    for (const it of this.items) if (itemIsFood(it.kind)) it.foodPortions = INITIAL_FOOD_PORTIONS;
    this.lastEvent = 'Food dishes refilled. Learned memory unchanged.';
  }

  // -------------------------------------------------------------------------
  // Items
  // -------------------------------------------------------------------------
  addItem(kind: WorldItemKind, x: number, z: number): string | null {
    if (!VALID_KINDS.includes(kind)) { this.lastEvent = `Ignored addItem: invalid kind "${String(kind)}".`; return null; }
    if (!Number.isFinite(x) || !Number.isFinite(z)) { this.lastEvent = 'Ignored addItem: coordinates must be finite.'; return null; }
    if (this.items.length >= MAX_ITEMS) { this.lastEvent = `Ignored addItem: maximum of ${MAX_ITEMS} placed items reached.`; return null; }
    const cx = clamp(x, -ITEM_BOUND, ITEM_BOUND), cz = clamp(z, -ITEM_BOUND, ITEM_BOUND);
    const conflict = this.placementConflict(kind, cx, cz);
    if (conflict) { this.lastEvent = `Ignored addItem: ${conflict}.`; return null; }
    const uid = `item-${this.nextItemUid++}`;
    const item: WorldItem = { uid, kind, x: cx, z: cz, foodPortions: itemIsFood(kind) ? INITIAL_FOOD_PORTIONS : 0 };
    if (itemIsFood(kind)) item.taste = itemOdorOf(kind) === this.rewardOdor ? 'sugar' : 'bitter';
    this.items.push(item);
    for (const fly of this.flies) this.refreshPassive(fly);
    this.lastEvent = `Placed ${kind} item at (${cx.toFixed(1)}, ${cz.toFixed(1)}).`;
    return uid;
  }

  private placementConflict(kind: WorldItemKind, cx: number, cz: number, ignore?: WorldItem): string | null {
    const dist = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);
    for (const it of this.items) if (it !== ignore && dist(cx, cz, it.x, it.z) < ITEM_MIN_SEPARATION) return 'overlaps an existing item';
    if (kind === 'rock') {
      for (const f of this.flies) {
        if (f.body.y < ROCK_TOP && dist(cx, cz, f.body.x, f.body.z) < ROCK_BLOCK_DISTANCE) return 'rock would overlap the fly';
      }
      for (const s of this.sources) if (dist(cx, cz, s.x, s.z) < ITEM_MIN_SEPARATION) return 'rock would overlap a base dish';
    }
    return null;
  }

  /** Moves an item. Same bounds and spacing rules as placing it; refused moves change nothing. */
  moveItem(uid: string, x: number, z: number): boolean {
    const item = this.items.find((it) => it.uid === uid);
    if (!item) { this.lastEvent = `Ignored moveItem: no item with uid "${uid}".`; return false; }
    if (!Number.isFinite(x) || !Number.isFinite(z)) { this.lastEvent = 'Ignored moveItem: coordinates must be finite.'; return false; }
    const cx = clamp(x, -ITEM_BOUND, ITEM_BOUND), cz = clamp(z, -ITEM_BOUND, ITEM_BOUND);
    const conflict = this.placementConflict(item.kind, cx, cz, item);
    if (conflict) { this.lastEvent = `Ignored moveItem: ${conflict}.`; return false; }
    item.x = cx; item.z = cz;
    // A fly eating from a dish that just moved away loses it.
    for (const fly of this.flies) if (fly.eatingFrom === item && Math.hypot(fly.body.x - cx, fly.body.z - cz) > CONTACT_RADIUS) fly.eatingFrom = null;
    for (const fly of this.flies) this.refreshPassive(fly);
    this.lastEvent = `Moved ${item.kind} to (${cx.toFixed(1)}, ${cz.toFixed(1)}).`;
    return true;
  }

  /**
   * Changes an item's portions and/or which scent it carries (food stays food,
   * scent stays scent; rocks can't change). Never touches memory.
   */
  editItem(uid: string, change: { kind?: WorldItemKind; foodPortions?: number; taste?: Taste }): boolean {
    const item = this.items.find((it) => it.uid === uid);
    if (!item) { this.lastEvent = `Ignored editItem: no item with uid "${uid}".`; return false; }
    if (change.kind !== undefined) {
      const family = (k: WorldItemKind) => (k === 'rock' ? 'rock' : k.startsWith('food') ? 'food' : 'scent');
      if (!VALID_KINDS.includes(change.kind) || family(change.kind) !== family(item.kind)) { this.lastEvent = 'Ignored editItem: can only swap A and B within food or within scent.'; return false; }
    }
    if (change.foodPortions !== undefined) {
      const n = change.foodPortions;
      if (!itemIsFood(change.kind ?? item.kind) || !Number.isInteger(n) || n < 0 || n > INITIAL_FOOD_PORTIONS) { this.lastEvent = `Ignored editItem: food portions must be an integer in 0..${INITIAL_FOOD_PORTIONS}.`; return false; }
    }
    if (change.taste !== undefined && (!itemIsFood(change.kind ?? item.kind) || (change.taste !== 'sugar' && change.taste !== 'bitter'))) { this.lastEvent = 'Ignored editItem: only food has a taste (sugar or bitter).'; return false; }
    if (change.kind !== undefined) item.kind = change.kind;
    if (change.taste !== undefined) item.taste = change.taste;
    if (change.foodPortions !== undefined) item.foodPortions = change.foodPortions;
    for (const fly of this.flies) this.refreshPassive(fly);
    this.lastEvent = `Edited ${item.uid}: ${item.kind}${itemIsFood(item.kind) ? `, ${item.foodPortions} portions` : ''}.`;
    return true;
  }

  removeItem(uid: string): void {
    const item = this.items.find((it) => it.uid === uid);
    if (!item) { this.lastEvent = `Ignored removeItem: no item with uid "${uid}".`; return; }
    this.items = this.items.filter((it) => it !== item);
    for (const fly of this.flies) {
      if (fly.eatingFrom === item) fly.eatingFrom = null;
      this.refreshPassive(fly);
    }
    this.lastEvent = `Removed item ${uid}.`;
  }

  clearItems(): void {
    const removed = new Set<Dish>(this.items);
    this.items = [];
    for (const fly of this.flies) {
      if (fly.eatingFrom && removed.has(fly.eatingFrom)) fly.eatingFrom = null;
      this.refreshPassive(fly);
    }
    this.lastEvent = 'Cleared all placed items.';
  }

  restoreItem(item: WorldItem): string | null {
    if (!item || typeof item !== 'object') { this.lastEvent = 'Ignored restoreItem: item must be an object.'; return null; }
    const { uid, kind, x, z, foodPortions } = item;
    if (!VALID_KINDS.includes(kind)) { this.lastEvent = `Ignored restoreItem: invalid kind "${String(kind)}".`; return null; }
    if (!Number.isFinite(x) || !Number.isFinite(z)) { this.lastEvent = 'Ignored restoreItem: coordinates must be finite.'; return null; }
    if (x < -ITEM_BOUND || x > ITEM_BOUND || z < -ITEM_BOUND || z > ITEM_BOUND) {
      this.lastEvent = `Ignored restoreItem: coordinates must lie within [-${ITEM_BOUND},${ITEM_BOUND}].`;
      return null;
    }
    if (!Number.isFinite(foodPortions)) { this.lastEvent = 'Ignored restoreItem: foodPortions must be finite.'; return null; }
    if (itemIsFood(kind)) {
      if (!Number.isInteger(foodPortions) || foodPortions < 0 || foodPortions > INITIAL_FOOD_PORTIONS) {
        this.lastEvent = `Ignored restoreItem: foodPortions for ${kind} must be an integer in 0..${INITIAL_FOOD_PORTIONS}.`;
        return null;
      }
    } else if (foodPortions !== 0) {
      this.lastEvent = `Ignored restoreItem: foodPortions for non-food kind "${kind}" must be 0.`;
      return null;
    }
    if (!UID_FORMAT.test(uid)) { this.lastEvent = `Ignored restoreItem: uid "${String(uid)}" is not a well-formed item uid.`; return null; }
    const restoredNumber = Number(uid.slice('item-'.length));
    if (!Number.isSafeInteger(restoredNumber) || restoredNumber > MAX_UID_NUMBER) {
      this.lastEvent = `Ignored restoreItem: uid "${uid}" numeric suffix is out of range.`;
      return null;
    }
    if (this.items.some((it) => it.uid === uid)) { this.lastEvent = `Ignored restoreItem: uid "${uid}" already exists.`; return null; }
    if (this.items.length >= MAX_ITEMS) { this.lastEvent = `Ignored restoreItem: maximum of ${MAX_ITEMS} placed items reached.`; return null; }
    const conflict = this.placementConflict(kind, x, z);
    if (conflict) { this.lastEvent = `Ignored restoreItem: ${conflict}.`; return null; }
    const restored: WorldItem = { uid, kind, x, z, foodPortions };
    if (itemIsFood(kind) && (item.taste === 'sugar' || item.taste === 'bitter')) restored.taste = item.taste;
    this.items.push(restored);
    if (restoredNumber >= this.nextItemUid) this.nextItemUid = restoredNumber + 1;
    for (const fly of this.flies) this.refreshPassive(fly);
    this.lastEvent = `Restored ${kind} item ${uid} at (${x.toFixed(1)}, ${z.toFixed(1)}).`;
    return uid;
  }

  // -------------------------------------------------------------------------
  // Held-out memory probe
  // -------------------------------------------------------------------------
  /**
   * Scent-choice probe (not navigation): the selected fly's mushroom body is
   * asked which of two novel A/B concentrations is worth more, learning
   * frozen; a naive mushroom body with the same wiring is the baseline.
   * Only display activity is touched, never synapses.
   */
  evaluate(): Evaluation {
    const seeds = [101, 202, 303, 404, 505];
    const trialsPerSeed = 40;
    const fly = this.fly;
    const naive = new MushroomBody(WIRING, this.kcFraction);
    const good = this.rewardOdor;
    const probe = (mb: MushroomBody, odor: Odor, conc: number) => mb.probe(odor === 'A' ? conc : 0, odor === 'B' ? conc : 0, 0, odor === 'C' ? conc : 0);
    // One forced choice per rival smell: the sugar smell vs each of the others.
    const rivals = (['A', 'B', 'C'] as Odor[]).filter((o) => o !== good);
    const pairs = rivals.map((rival) => {
      let trained = 0, baseline = 0, total = 0;
      for (const seedValue of seeds) {
        const evalRng = makeRng(seedValue);
        for (let t = 0; t < trialsPerSeed; t++) {
          const cGood = (0.4 + evalRng() * 0.6) * (1 + (evalRng() - 0.5) * 2 * SENSOR_NOISE);
          const cRival = (0.4 + evalRng() * 0.6) * (1 + (evalRng() - 0.5) * 2 * SENSOR_NOISE);
          const tie: 0 | 1 = evalRng() < 0.5 ? 0 : 1;
          if (choose([probe(fly.mb, good, cGood), probe(fly.mb, rival, cRival)], tie) === 0) trained += 1;
          if (choose([probe(naive, good, cGood), probe(naive, rival, cRival)], tie) === 0) baseline += 1;
          total += 1;
        }
      }
      return { rival, trainedSuccess: trained / total, baselineSuccess: baseline / total, total };
    });
    this.feel(fly);
    // Headline score stays the classic A-vs-B choice (or the first rival when C is the sugar smell).
    const head = pairs.find((p) => p.rival === (good === 'A' ? 'B' : good === 'B' ? 'A' : 'A'))!;
    return {
      trials: head.total,
      trainedSuccess: head.trainedSuccess,
      baselineSuccess: head.baselineSuccess,
      seeds: seeds.length,
      pairs: pairs.map(({ rival, trainedSuccess, baselineSuccess }) => ({ rival, trainedSuccess, baselineSuccess })),
      description: 'Scent-choice probe (not navigation): held-out, frozen, forced two-alternative choice between the sugar smell and each rival at novel concentrations, read from the selected fly\'s mushroom body, across 5 deterministic seeds; a naive mushroom body with the same wiring is the control.',
    };
  }

}

export type { Lab };

/** Mean wall-clock cost of one full-circuit mushroom-body pass. */
export function benchmarkBrain(): number {
  const brain = new MushroomBody(WIRING);
  const stimuli = Array.from({ length: 45 }, (_, i) => [
    0.2 + ((i * 17) % 37) / 37,
    0.1 + ((i * 11) % 29) / 37,
    ((i * 7) % 13) / 20,
  ] as const);
  for (let i = 0; i < 5; i++) brain.probe(...stimuli[i]);
  const start = performance.now();
  for (let i = 5; i < 45; i++) brain.probe(...stimuli[i]);
  return (performance.now() - start) / 40;
}

export function pickBrainTier(msPerPass: number, isPhone: boolean): BrainTier {
  if (msPerPass <= 0.2 && !isPhone) return { name: 'full', kcFraction: 1, hz: 10, maxFlies: 12 };
  if (msPerPass <= 0.2) return { name: 'lite', kcFraction: 0.6, hz: 10, maxFlies: 12 };
  if (msPerPass <= 0.5) return { name: 'lite', kcFraction: 0.6, hz: 8, maxFlies: 10 };
  return { name: 'minimal', kcFraction: 0.35, hz: 5, maxFlies: 8 };
}

export function createLab(seed?: number, opts?: LabOptions & { policy?: ArrayLike<number> }): WhiffLab {
  return new Lab(seed ?? Math.floor(Math.random() * 1_000_000), opts);
}
export { WALK_SPEED, FLY_SPEED };

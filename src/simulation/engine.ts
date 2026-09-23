/**
 * Scent-learning simulation engine.
 *
 * Honest scope: this is a simplified associative circuit and a kinematic
 * chemotaxis heuristic. It is NOT the FlyWire connectome and NOT a learned
 * locomotion policy. Only scent *value* (how good an odour is) is learned,
 * via a two-channel delta-rule associative memory. Steering itself is a
 * fixed heuristic that reacts to local concentration differences and to the
 * learned scent values — it is never handed positions, source identities,
 * reward identity, or any visual state. The environment (this file) is the
 * only place that knows coordinates and reward assignment; the "policy"
 * (the part that decides which way to turn and what to predict) only ever
 * sees a `SensorInput`, its own weights, elapsed time, and its own RNG.
 */
import type {
  BrainState,
  Evaluation,
  LabEngine,
  LearningPoint,
  Odor,
  SensorInput,
  Snapshot,
  Source,
  WorldItem,
  WorldItemKind,
} from './types.js';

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

/**
 * Picks index 0 or 1 from a two-alternative output pair. On a genuine tie
 * (outputs[0] === outputs[1], e.g. any all-zero-weight/naive comparison)
 * the choice is resolved by the supplied seeded coin flip rather than
 * defaulting to 0 via `>=`, so a structural tie never silently reads as a
 * deterministic preference for A.
 */
function choose(outputs: [number, number], tieBreakRoll: 0 | 1): 0 | 1 {
  if (outputs[0] > outputs[1]) return 0;
  if (outputs[1] > outputs[0]) return 1;
  return tieBreakRoll;
}

// ---------------------------------------------------------------------------
// World constants
// ---------------------------------------------------------------------------
const WORLD_HALF = 8; // x,z in [-8,8]
const SENSOR_OFFSET_FORWARD = 0.35; // antennae sit slightly ahead of centre
const SENSOR_OFFSET_LATERAL = 0.25; // and slightly to each side
const PLUME_SIGMA = 2.6; // gaussian plume spread
const PLUME_PEAK = 1.0; // concentration at the source centre
const CONTACT_RADIUS = 0.6; // distance at which a source counts as "touched"
const CONTACT_COOLDOWN = 1.2; // seconds; prevents reward farming by idling on a source
const DISPERSE_TURN = Math.PI * 0.65; // sharp turn-away after feeding
const BASE_SPEED = 1.6;
const LEARNING_RATE = 0.35;
const HISTORY_LIMIT = 120;
const SENSOR_NOISE = 0.01; // small stochastic jitter on raw concentration reads
const INITIAL_FOOD_PORTIONS = 6; // each dish starts with this many portions
const FEEDING_DURATION = 1.6; // seconds the fly stops (speed 0) after a rewarded, fed contact
const TASTING_DURATION = 0.45; // seconds the fly stops (speed 0) after a bitter or empty contact

// --- Placeable world items -------------------------------------------------
const MAX_ITEMS = 16;
const ITEM_BOUND = 7; // placed items are clamped to [-7,7], tighter than the world wall at WORLD_HALF
const ITEM_MIN_SEPARATION = 1.5; // minimum distance between a rock/item and rocks/items/fly/base dishes
const ROCK_RADIUS = 0.7;
const FLY_RADIUS = 0.3;
const ROCK_BLOCK_DISTANCE = ROCK_RADIUS + FLY_RADIUS; // physical collision distance, environment-side only

/**
 * Fixed (non-learned) basis that expands the 4 raw sensory readings
 * (leftA, leftB, rightA, rightB) into 12 "hidden" activations. This is a
 * static nonlinear feature expansion, not a trained layer — the only
 * learned parameters in the whole circuit are the two scalar weights in
 * BrainState.weights. The expansion exists so the inspector has real,
 * meaningful (non-fabricated) intermediate activity to show, derived
 * deterministically from sensory input alone.
 */
function computeHidden(sensory: number[]): number[] {
  const [la, lb, ra, rb] = sensory;
  const raw = [
    la, lb, ra, rb, // pass-through channels
    la + ra, // total A concentration
    lb + rb, // total B concentration
    la - ra, // A left-right gradient
    lb - rb, // B left-right gradient
    la * ra, // A bilateral coincidence
    lb * rb, // B bilateral coincidence
    la + lb + ra + rb, // total odour load
    (la - lb) + (ra - rb), // A-vs-B contrast
  ];
  return raw.map((v) => Math.tanh(v));
}

/** Aggregate per-odour drive from the hidden layer, used by the delta rule. */
function aggregateDrive(hidden: number[]): [number, number] {
  // hidden[4] = total A concentration (tanh), hidden[5] = total B concentration (tanh)
  return [hidden[4], hidden[5]];
}

/**
 * Pure associative-memory step: given sensory input, current weights and an
 * optional externally-delivered reward, compute hidden activity, predicted
 * scent values, prediction error, and (if reward is provided and learning is
 * enabled) the updated weights. This single function is used both for live
 * contact rewards and for controlled conditioning trials, so conditioning
 * can never be a hardcoded weight assignment — it runs the same math.
 */
export function predictAndLearn(
  sensory: number[],
  weights: [number, number],
  odorIndex: 0 | 1 | null,
  reward: number | null,
  learn: boolean,
): { hidden: number[]; outputs: [number, number]; prediction: number; error: number; weights: [number, number] } {
  const hidden = computeHidden(sensory);
  const [driveA, driveB] = aggregateDrive(hidden);
  const outputs: [number, number] = [
    clamp(weights[0] * driveA, -1, 1),
    clamp(weights[1] * driveB, -1, 1),
  ];

  let prediction = 0;
  let error = 0;
  let nextWeights: [number, number] = [weights[0], weights[1]];

  if (odorIndex !== null) {
    const drive = odorIndex === 0 ? driveA : driveB;
    prediction = weights[odorIndex] * drive;
    if (reward !== null) {
      error = reward - prediction;
      if (learn) {
        const updated = clamp(weights[odorIndex] + LEARNING_RATE * error * drive, -1, 1);
        nextWeights = [...weights] as [number, number];
        nextWeights[odorIndex] = updated;
      }
    }
  }

  return { hidden, outputs, prediction, error, weights: nextWeights };
}

// ---------------------------------------------------------------------------
// Sensing: concentration field sampled at a world point for a single odour.
// ---------------------------------------------------------------------------
function gaussianConcentration(px: number, pz: number, sx: number, sz: number): number {
  const dx = px - sx;
  const dz = pz - sz;
  const d2 = dx * dx + dz * dz;
  return PLUME_PEAK * Math.exp(-d2 / (2 * PLUME_SIGMA * PLUME_SIGMA));
}

function concentrationAt(px: number, pz: number, sources: Source[], items: WorldItem[], odor: Odor): number {
  let total = 0;
  for (const s of sources) {
    if (s.id === odor) total += gaussianConcentration(px, pz, s.x, s.z);
  }
  for (const it of items) {
    const itemOdor = itemOdorOf(it.kind);
    if (itemOdor === odor) total += gaussianConcentration(px, pz, it.x, it.z);
  }
  return total;
}

/** Maps a placeable item kind to the odour channel it contributes, or null
 * for items (rocks) that contribute no scent at all. */
function itemOdorOf(kind: WorldItemKind): Odor | null {
  switch (kind) {
    case 'food-a':
    case 'scent-a':
      return 'A';
    case 'food-b':
    case 'scent-b':
      return 'B';
    case 'rock':
      return null;
  }
}

/** True for item kinds that participate in contact/reward/depletion like a
 * base dish. Scent-only items and rocks never do. */
function itemIsFood(kind: WorldItemKind): boolean {
  return kind === 'food-a' || kind === 'food-b';
}

/**
 * Environment-side sensing: computes bilateral sensor readings for both
 * odour channels at the fly's current pose. This is the ONLY function that
 * is allowed to know both world positions and produce the SensorInput the
 * policy will see — everything downstream of this receives SensorInput
 * only.
 */
function sense(
  fx: number,
  fz: number,
  heading: number,
  sources: Source[],
  items: WorldItem[],
  rng: () => number,
): SensorInput {
  const fwdX = Math.sin(heading);
  const fwdZ = Math.cos(heading);
  const rightX = Math.cos(heading);
  const rightZ = -Math.sin(heading);

  const leftX = fx + fwdX * SENSOR_OFFSET_FORWARD - rightX * SENSOR_OFFSET_LATERAL;
  const leftZ = fz + fwdZ * SENSOR_OFFSET_FORWARD - rightZ * SENSOR_OFFSET_LATERAL;
  const rightPX = fx + fwdX * SENSOR_OFFSET_FORWARD + rightX * SENSOR_OFFSET_LATERAL;
  const rightPZ = fz + fwdZ * SENSOR_OFFSET_FORWARD + rightZ * SENSOR_OFFSET_LATERAL;

  const jitter = () => 1 + (rng() - 0.5) * 2 * SENSOR_NOISE;

  const leftA = Math.max(0, concentrationAt(leftX, leftZ, sources, items, 'A') * jitter());
  const leftB = Math.max(0, concentrationAt(leftX, leftZ, sources, items, 'B') * jitter());
  const rightA = Math.max(0, concentrationAt(rightPX, rightPZ, sources, items, 'A') * jitter());
  const rightB = Math.max(0, concentrationAt(rightPX, rightPZ, sources, items, 'B') * jitter());

  return { left: [leftA, leftB], right: [rightA, rightB] };
}

/**
 * Chemotaxis locomotion heuristic. Pure function of SensorInput, learned
 * weights, and an exploration RNG — never sees positions or source
 * identity. Learned weights bias which odour gradient is worth steering
 * toward (or away from); the turning behaviour itself is a fixed heuristic
 * (klinotaxis + exploration), not something that is trained.
 *
 * The bilateral difference is normalised by the local total concentration
 * (a Weber-fraction-style ratio) so the turn signal stays meaningful far
 * from a source, where the raw left/right difference is tiny even though
 * the *relative* difference is still informative. This is a design choice
 * for this toy simulation, not a claim about real insect olfaction.
 *
 * Exported (not just used internally) so tests can exercise the exact
 * movement policy directly: same sensors + weights + rng must produce the
 * same turn, and a stronger right-side concentration with a positive
 * corresponding weight must produce a positive (rightward, under this
 * heading convention) turn bias.
 */
export function chemotaxisSteer(
  sensors: SensorInput,
  weights: [number, number],
  rng: () => number,
): number {
  const totalA = sensors.right[0] + sensors.left[0];
  const totalB = sensors.right[1] + sensors.left[1];
  const gradA = (sensors.right[0] - sensors.left[0]) / (totalA + 0.05);
  const gradB = (sensors.right[1] - sensors.left[1]) / (totalB + 0.05);

  // Learned preference scales how strongly each gradient pulls the turn.
  // Positive weight -> steer toward higher concentration (approach).
  // Negative weight -> steer toward lower concentration (avoid).
  const drive = weights[0] * gradA + weights[1] * gradB;

  const turnGain = 5;
  const explore = (rng() - 0.5) * 0.35;
  return clamp(drive * turnGain, -1.4, 1.4) + explore;
}

// ---------------------------------------------------------------------------
// Engine implementation
// ---------------------------------------------------------------------------
interface FlyPose {
  x: number;
  z: number;
  heading: number;
  speed: number;
}

function defaultSources(): Source[] {
  return [
    { id: 'A', x: -4, z: -2, foodPortions: INITIAL_FOOD_PORTIONS },
    { id: 'B', x: 4, z: 2, foodPortions: INITIAL_FOOD_PORTIONS },
  ];
}

class Lab implements LabEngine {
  private readonly baseSeed: number;
  private rng: () => number;

  private sources: Source[] = defaultSources();
  private items: WorldItem[] = [];
  private nextItemUid = 1;
  private fly: FlyPose = { x: 0, z: 3, heading: 0, speed: BASE_SPEED };
  private weights: [number, number] = [0, 0];
  private time = 0;
  private trial = 0;
  private rewardOdor: Odor = 'A';
  private learning = true;
  private history: LearningPoint[] = [];
  private lastEvent = 'Simulation ready.';
  private encounters = 0;
  private cooldownRemaining = 0;
  private disperseRemaining = 0;
  private disperseHeading = 0;
  private meals = 0;
  // Post-contact stop: while stopRemaining > 0 the fly is fully halted
  // (speed 0, no heading/position change, sensors still live) in either
  // 'feeding' (rewarded contact with food left) or 'tasting' (bitter, or
  // rewarded-but-empty) behaviour. stopTotal is the duration for THIS stop,
  // used to compute feedingProgress (0..1) from elapsed time.
  private behavior: 'exploring' | 'feeding' | 'tasting' = 'exploring';
  private stopRemaining = 0;
  private stopTotal = 0;
  // Persistent controlled-exposure counter for condition(): distinct from
  // `trial` (the running trial/history counter used by both condition()
  // and live contacts) so that alternation between odour A and B survives
  // across separate condition() calls/batches instead of resetting to A
  // every time (parity on a local loop index would restart at A each call).
  private conditionExposures = 0;
  private lastSensors: SensorInput = { left: [0, 0], right: [0, 0] };
  // `lastBrain` mixes two distinct things on purpose: `outputs`/`hidden`/
  // `sensory` are always the CURRENT passive read-out (recomputed from the
  // live sensors with the current weights, no reward involved), while
  // `prediction`/`error`/`reward` are a snapshot of the LAST trial (contact
  // or controlled exposure) that actually delivered a reward and updated
  // weights. They are not resampled together: prediction/error describe
  // history, outputs/hidden describe now.
  private lastBrain: {
    sensory: number[];
    hidden: number[];
    outputs: [number, number];
    prediction: number;
    error: number;
    reward: number;
  } = { sensory: [0, 0, 0, 0], hidden: new Array(12).fill(0), outputs: [0, 0], prediction: 0, error: 0, reward: 0 };

  constructor(seed = 1) {
    this.baseSeed = seed >>> 0;
    this.rng = makeRng(this.baseSeed);
    this.refreshPassiveState();
  }

  private odorIndex(odor: Odor): 0 | 1 {
    return odor === 'A' ? 0 : 1;
  }

  /** Samples fresh sensors from the current pose AND caches them, so that
   * `snapshot()` can report the exact same reading that fed the brain
   * this tick instead of re-sampling (and re-consuming the RNG). */
  private currentSensors(): SensorInput {
    this.lastSensors = sense(this.fly.x, this.fly.z, this.fly.heading, this.sources, this.items, this.rng);
    return this.lastSensors;
  }

  /**
   * Refreshes `lastSensors` AND the passive brain read-out (hidden/outputs,
   * computed with the CURRENT weights, no reward) from the fly's current
   * pose. Called immediately after any change to pose or source layout
   * (constructor, resetPosition, swapSources, moveSource) so the inspector
   * never shows a stale sensory reading or brain activity left over from
   * before the change, even while the simulation is paused and step() is
   * not being called. This does not touch `prediction`/`error`/`reward`,
   * which remain the last actual trial's outcome (see the `lastBrain`
   * field comment) rather than being invented for a non-trial refresh.
   */
  private refreshPassiveState(): void {
    const sensors = this.currentSensors();
    const sensory = this.flattenSensors(sensors);
    const passive = predictAndLearn(sensory, this.weights, null, null, false);
    this.lastBrain = {
      ...this.lastBrain,
      sensory,
      hidden: passive.hidden,
      outputs: passive.outputs,
    };
  }

  private applyBoundary(): void {
    // Heading 0 points +z; velocity direction is (sin(h), cos(h)) for (x,z).
    // A wall perpendicular to x (at x = ±WORLD_HALF) must negate the
    // x-component of velocity while keeping the z-component, which maps to
    // heading -> -heading. A wall perpendicular to z negates the
    // z-component while keeping x, which maps to heading -> PI - heading.
    if (this.fly.x > WORLD_HALF) {
      this.fly.x = WORLD_HALF;
      this.fly.heading = -this.fly.heading;
    } else if (this.fly.x < -WORLD_HALF) {
      this.fly.x = -WORLD_HALF;
      this.fly.heading = -this.fly.heading;
    }
    if (this.fly.z > WORLD_HALF) {
      this.fly.z = WORLD_HALF;
      this.fly.heading = Math.PI - this.fly.heading;
    } else if (this.fly.z < -WORLD_HALF) {
      this.fly.z = -WORLD_HALF;
      this.fly.heading = Math.PI - this.fly.heading;
    }
  }

  /**
   * Physical obstacle response for rocks: pure environment-side collision
   * geometry, never fed to sensing or the steering policy (rocks carry no
   * odour and are absent from SensorInput entirely — see `itemOdorOf`).
   * When the fly's centre ends up closer to a rock's centre than
   * ROCK_BLOCK_DISTANCE (rock radius + fly radius), it is pushed back out
   * along the rock-to-fly direction to exactly that distance and its
   * heading is reflected across the contact normal, mirroring the wall
   * bounce in `applyBoundary` so the fly visibly deflects off rocks instead
   * of clipping through them.
   */
  private applyRockCollisions(): void {
    if (!Number.isFinite(this.fly.x) || !Number.isFinite(this.fly.z)) return;
    for (const it of this.items) {
      if (it.kind !== 'rock') continue;
      if (!Number.isFinite(it.x) || !Number.isFinite(it.z)) continue;
      const dx = this.fly.x - it.x;
      const dz = this.fly.z - it.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist < ROCK_BLOCK_DISTANCE && dist > 1e-6) {
        const nx = dx / dist;
        const nz = dz / dist;
        this.fly.x = it.x + nx * ROCK_BLOCK_DISTANCE;
        this.fly.z = it.z + nz * ROCK_BLOCK_DISTANCE;
        // Reflect the heading's direction vector across the contact normal
        // (n): v' = v - 2*(v.n)*n, then convert back to a heading.
        const vx = Math.sin(this.fly.heading);
        const vz = Math.cos(this.fly.heading);
        const dot = vx * nx + vz * nz;
        const rvx = vx - 2 * dot * nx;
        const rvz = vz - 2 * dot * nz;
        this.fly.heading = Math.atan2(rvx, rvz);
      } else if (dist <= 1e-6) {
        // Degenerate exact-centre overlap (should not occur given placement
        // validation, but guarded so a pathological state can't divide by
        // zero): push along a fixed axis.
        this.fly.x = it.x + ROCK_BLOCK_DISTANCE;
      }
    }
  }

  /**
   * Shared trial-recording helper used by BOTH live reward contacts
   * (checkContacts) and controlled conditioning exposures (condition()), so
   * every actual reward encounter — live or controlled — increments the
   * same trial counter and appends to the same bounded history. This keeps
   * the trial/history stream a true record of "did a reward-carrying
   * update happen", not just of one code path.
   */
  private recordTrial(reward: number): void {
    this.trial += 1;
    const point: LearningPoint = {
      trial: this.trial,
      a: this.weights[0],
      b: this.weights[1],
      reward,
    };
    this.history.push(point);
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
  }

  private checkContacts(sensory: number[]): boolean {
    if (this.cooldownRemaining > 0) return false;
    if (this.stopRemaining > 0) return false; // already stopped feeding/tasting; no further contacts
    if (!sensory.every((v) => Number.isFinite(v))) return false;
    if (!Number.isFinite(this.fly.x) || !Number.isFinite(this.fly.z)) return false;
    for (const s of this.sources) {
      if (!Number.isFinite(s.x) || !Number.isFinite(s.z)) continue;
      const dx = this.fly.x - s.x;
      const dz = this.fly.z - s.z;
      if (Math.sqrt(dx * dx + dz * dz) <= CONTACT_RADIUS) {
        return this.applyContactReward(sensory, s.id, s);
      }
    }
    // Food items are independent of base dishes but follow the exact same
    // contact/reward/depletion rule keyed off the item's own odour kind.
    for (const it of this.items) {
      if (!itemIsFood(it.kind)) continue;
      if (!Number.isFinite(it.x) || !Number.isFinite(it.z)) continue;
      const dx = this.fly.x - it.x;
      const dz = this.fly.z - it.z;
      if (Math.sqrt(dx * dx + dz * dz) <= CONTACT_RADIUS) {
        const odor: Odor = it.kind === 'food-a' ? 'A' : 'B';
        return this.applyContactReward(sensory, odor, it);
      }
    }
    return false;
  }

  /**
   * Shared reward/taste/depletion application for a single contact, used by
   * both base-dish sources and food-kind world items: same odour identity,
   * same reward rule, same feeding/tasting stop, applied to whichever
   * object (Source or WorldItem, both of which carry `id`/`kind`-derived
   * odour and `foodPortions`) was actually touched.
   */
  private applyContactReward(sensory: number[], odor: Odor, portionHolder: { foodPortions: number; x: number; z: number }): boolean {
    const idx = this.odorIndex(odor);
    const isRewardOdor = odor === this.rewardOdor;
    const hasFood = portionHolder.foodPortions > 0;
    // Rewarded odour with food left: real +1 reward and a meal. Rewarded
    // odour with no food left: the scent (scented substrate, no
    // nutrient) still carries a real 0 reward through the same update,
    // so the fly can still *learn* that this patch stopped paying off,
    // but nothing is eaten. Bitter (non-rewarded) odour is always -0.5
    // and never consumes food, food or no food.
    const reward = isRewardOdor ? (hasFood ? 1 : 0) : -0.5;
    const fed = isRewardOdor && hasFood;

    const result = predictAndLearn(sensory, this.weights, idx, reward, this.learning);
    this.weights = result.weights;
    this.lastBrain = {
      sensory,
      hidden: result.hidden,
      outputs: result.outputs,
      prediction: result.prediction,
      error: result.error,
      reward,
    };
    // Record this contact as a trial regardless of whether learning is
    // frozen: a frozen trial still counts as an exposure (weights just
    // don't move), matching condition()'s freeze behaviour.
    this.recordTrial(reward);
    this.encounters += 1;
    this.cooldownRemaining = CONTACT_COOLDOWN;

    if (fed) {
      portionHolder.foodPortions -= 1;
      this.meals += 1;
      this.behavior = 'feeding';
      this.stopTotal = FEEDING_DURATION;
      this.stopRemaining = FEEDING_DURATION;
      this.lastEvent = `Contact with odour ${odor} (rewarded odour): fed, reward ${reward.toFixed(2)}, prediction error ${result.error.toFixed(3)}.`;
    } else {
      this.behavior = 'tasting';
      this.stopTotal = TASTING_DURATION;
      this.stopRemaining = TASTING_DURATION;
      const tasteNote = isRewardOdor ? 'no food left' : 'bitter odour';
      this.lastEvent = `Contact with odour ${odor} (${tasteNote}): reward ${reward.toFixed(2)}, prediction error ${result.error.toFixed(3)}.`;
    }
    // Dispersal (ballistic turn-away) is queued now but only takes
    // effect once the stop finishes and speed resumes (see step()).
    this.disperseRemaining = 1.5;
    this.disperseHeading = this.fly.heading + Math.PI + (this.rng() - 0.5) * DISPERSE_TURN;
    return true;
  }

  private flattenSensors(sensors: SensorInput): number[] {
    return [sensors.left[0], sensors.left[1], sensors.right[0], sensors.right[1]];
  }

  step(dt: number): Snapshot {
    // Guard against nonfinite/negative/huge dt (e.g. a stray NaN from a
    // caller's frame-time calculation) so it can never poison time, pose,
    // or the RNG-consuming steer call. NaN fails every comparison, so
    // clamp() alone would let it through as NaN; coerce to 0 first.
    const safeDt = Number.isFinite(dt) ? dt : 0;
    const clampedDt = clamp(safeDt, 0, 0.25);
    this.time += clampedDt;
    if (this.cooldownRemaining > 0) this.cooldownRemaining = Math.max(0, this.cooldownRemaining - clampedDt);

    if (this.stopRemaining > 0) {
      // Feeding/tasting stop: speed 0, no position or heading change, no
      // further contacts. Sensors stay live/correct (resampled at the
      // fly's unchanged pose) and feedingProgress advances 0..1 over the
      // stop's total duration.
      this.fly.speed = 0;
      this.stopRemaining = Math.max(0, this.stopRemaining - clampedDt);
      const endSensors = this.currentSensors();
      const sensory = this.flattenSensors(endSensors);
      const passive = predictAndLearn(sensory, this.weights, null, null, false);
      this.lastBrain = {
        sensory,
        hidden: passive.hidden,
        outputs: passive.outputs,
        prediction: this.lastBrain.prediction,
        error: this.lastBrain.error,
        reward: this.lastBrain.reward,
      };
      if (this.stopRemaining <= 0) {
        this.behavior = 'exploring';
        this.stopTotal = 0;
        this.fly.speed = BASE_SPEED;
        // The fly hasn't moved during the stop, so it is still sitting
        // exactly on the source. Re-arm the contact cooldown so dispersal
        // has time to actually turn the fly away before contact-checking
        // resumes, instead of immediately re-triggering another feed/taste
        // on the very next tick.
        this.cooldownRemaining = CONTACT_COOLDOWN;
      }
      return this.snapshot();
    }

    // Steering uses the sensor reading from the START of this tick (the
    // policy's only input besides its own weights/rng/time).
    const steeringSensors = this.currentSensors();

    if (this.disperseRemaining > 0) {
      // Ballistic dispersal after feeding: fixed heuristic, not learned.
      this.disperseRemaining = Math.max(0, this.disperseRemaining - clampedDt);
      const turnToward = this.disperseHeading - this.fly.heading;
      this.fly.heading += clamp(turnToward, -2.5, 2.5) * clampedDt * 2;
    } else {
      const turn = chemotaxisSteer(steeringSensors, this.weights, this.rng);
      this.fly.heading += turn * clampedDt;
    }

    this.fly.x += Math.sin(this.fly.heading) * this.fly.speed * clampedDt;
    this.fly.z += Math.cos(this.fly.heading) * this.fly.speed * clampedDt;
    this.applyBoundary();
    this.applyRockCollisions();

    // Re-sample once at the fly's final pose for this tick. This single
    // reading is what both contact-checking and the displayed brain state
    // use, so `snapshot().sensors` always matches `snapshot().brain.sensory`.
    const endSensors = this.currentSensors();
    const sensory = this.flattenSensors(endSensors);
    // At dt=0 nothing moved and no time passed, so a contact must not be
    // registered even if the fly happens to already be sitting inside the
    // radius (avoids double-crediting the same instant on repeated
    // zero-length calls).
    const contacted = clampedDt > 0 && this.checkContacts(sensory);
    if (contacted) {
      // A contact that starts a feeding/tasting stop takes effect on the
      // NEXT tick (this tick already moved before contact was detected at
      // the final pose); halt speed immediately so a caller reading the
      // snapshot right after this step sees the stopped state.
      this.fly.speed = 0;
    }

    if (!contacted) {
      // Passive brain read-out (no reward) so the inspector always reflects
      // the live sensors between contacts.
      const passive = predictAndLearn(sensory, this.weights, null, null, false);
      this.lastBrain = {
        sensory,
        hidden: passive.hidden,
        outputs: passive.outputs,
        prediction: this.lastBrain.prediction,
        error: this.lastBrain.error,
        reward: this.lastBrain.reward,
      };
    }

    return this.snapshot();
  }

  snapshot(): Snapshot {
    const sensors = this.lastSensors;
    const brain: BrainState = {
      sensory: [...this.lastBrain.sensory],
      hidden: [...this.lastBrain.hidden],
      // Display current value estimates; prediction/error retain the
      // pre-update prediction from the last reward encounter.
      outputs: [
        clamp(this.weights[0] * this.lastBrain.hidden[4], -1, 1),
        clamp(this.weights[1] * this.lastBrain.hidden[5], -1, 1),
      ],
      weights: [...this.weights] as [number, number],
      prediction: this.lastBrain.prediction,
      reward: this.lastBrain.reward,
      error: this.lastBrain.error,
    };
    return {
      time: this.time,
      fly: { x: this.fly.x, z: this.fly.z, heading: this.fly.heading, speed: this.fly.speed },
      sources: this.sources.map((s) => ({ ...s })),
      sensors: { left: [...sensors.left] as [number, number], right: [...sensors.right] as [number, number] },
      brain,
      trial: this.trial,
      rewardOdor: this.rewardOdor,
      learning: this.learning,
      history: this.history.map((h) => ({ ...h })),
      lastEvent: this.lastEvent,
      encounters: this.encounters,
      behavior: this.behavior,
      feedingProgress: this.stopTotal > 0 ? clamp((this.stopTotal - this.stopRemaining) / this.stopTotal, 0, 1) : 0,
      meals: this.meals,
      items: this.items.map((it) => ({ ...it })),
    };
  }

  setLearning(enabled: boolean): void {
    this.learning = enabled;
    this.lastEvent = enabled ? 'Learning enabled.' : 'Learning frozen: weights will not change.';
  }

  setRewardOdor(odor: Odor): void {
    this.rewardOdor = odor;
    this.lastEvent = `Reward reassigned to odour ${odor} (environment only; learned weights unchanged).`;
  }

  condition(trials = 20): Snapshot {
    // Validate the trial count: must be a finite, positive integer, and
    // bounded so a bad caller (e.g. Infinity, or a huge accidental value)
    // can't spin the loop forever or exhaust memory via history growth.
    // History itself is separately bounded by HISTORY_LIMIT (see
    // recordTrial), but the loop bound is capped independently.
    const MAX_TRIALS_PER_CALL = 10_000;
    const requested = Number.isFinite(trials) ? Math.floor(trials) : 0;
    const safeTrials = clamp(requested, 0, MAX_TRIALS_PER_CALL);

    for (let i = 0; i < safeTrials; i++) {
      // Balanced, alternating, controlled exposure: odour alternates A/B on
      // a PERSISTENT counter (`conditionExposures`), not on this call's
      // local loop index `i`. Using `i` would restart every condition()
      // call at odour A, so two separate condition(1) calls would always
      // both present A instead of alternating A, B, A, B, ... across calls.
      const odor: Odor = this.conditionExposures % 2 === 0 ? 'A' : 'B';
      this.conditionExposures += 1;
      const idx = this.odorIndex(odor);
      const reward = odor === this.rewardOdor ? 1 : -0.5;

      // Synthetic but honest sensory pattern for a controlled exposure: the
      // fly is presented the odour bilaterally at a fixed reference
      // concentration, run through the exact same sensory encoding used
      // during free exploration (gaussian concentration at contact range).
      const refConc = gaussianConcentration(0, 0, 0, 0); // = PLUME_PEAK, at zero distance
      const sensory: number[] = idx === 0 ? [refConc, 0, refConc, 0] : [0, refConc, 0, refConc];
      // Controlled conditioning presents the odour bilaterally, so the
      // sensory bars the inspector shows must reflect THIS stimulus, not
      // a stale free-exploration reading left over from the last step().
      // sensory = [leftA, leftB, rightA, rightB].
      this.lastSensors = { left: [sensory[0], sensory[1]], right: [sensory[2], sensory[3]] };

      const result = predictAndLearn(sensory, this.weights, idx, reward, !this.frozen);
      this.weights = result.weights;
      this.recordTrial(reward);

      this.lastBrain = {
        sensory,
        hidden: result.hidden,
        outputs: result.outputs,
        prediction: result.prediction,
        error: result.error,
        reward,
      };
    }
    this.lastEvent = this.frozen
      ? `Conditioning requested (${safeTrials} trials) but learning is frozen: weights unchanged.`
      : `Completed ${safeTrials} balanced conditioning trials via the reward-prediction update.`;
    return this.snapshot();
  }

  /** Mirrors `learning`; kept as a private getter so intent reads clearly at call sites. */
  private get frozen(): boolean {
    return !this.learning;
  }

  resetMemory(): void {
    this.weights = [0, 0];
    this.history = [];
    this.trial = 0;
    this.conditionExposures = 0;
    this.encounters = 0;
    // Preserve the CURRENT physical sensory reading (the fly hasn't moved)
    // and recompute passive brain activity from it using the now-zeroed
    // weights, instead of blanking sensory/hidden/outputs to placeholder
    // zeros. A weights-only reset should not make the inspector claim the
    // fly senses nothing.
    const sensory = [...this.lastBrain.sensory];
    const passive = predictAndLearn(sensory, this.weights, null, null, false);
    this.lastBrain = {
      sensory,
      hidden: passive.hidden,
      outputs: passive.outputs,
      prediction: 0,
      error: 0,
      reward: 0,
    };
    this.lastEvent = 'Memory reset: learned weights and history cleared. Reward assignment kept.';
  }

  resetPosition(): void {
    this.fly = { x: 0, z: 3, heading: 0, speed: BASE_SPEED };
    // A rock may have been added at the start while the fly was elsewhere.
    // Reset to nearby clear ground rather than teleporting inside it.
    const clear=(x:number,z:number)=>this.items.every(it=>it.kind!=='rock'||Math.hypot(it.x-x,it.z-z)>=ROCK_BLOCK_DISTANCE);
    if(!clear(0,3)){
      search: for(let r=1;r<=12;r++)for(let a=0;a<24;a++){
        const x=Math.sin(a*Math.PI/12)*r,z=3+Math.cos(a*Math.PI/12)*r;
        if(Math.abs(x)<=WORLD_HALF&&Math.abs(z)<=WORLD_HALF&&clear(x,z)){this.fly.x=x;this.fly.z=z;break search;}
      }
    }
    this.cooldownRemaining = 0;
    this.disperseRemaining = 0;
    this.behavior = 'exploring';
    this.stopRemaining = 0;
    this.stopTotal = 0;
    this.refreshPassiveState();
    this.lastEvent = 'Fly position reset.';
  }

  swapSources(): void {
    if (this.sources.length >= 2) {
      const [first, second] = this.sources;
      const fx = first.x;
      const fz = first.z;
      first.x = second.x;
      first.z = second.z;
      second.x = fx;
      second.z = fz;
    }
    this.refreshPassiveState();
    this.lastEvent = 'Source locations swapped.';
  }

  moveSource(id: Odor, x: number, z: number): void {
    // Reject nonfinite input outright rather than clamping it: clamp(NaN, ..)
    // evaluates to NaN (Math.min/Math.max propagate NaN), so a bad caller
    // could otherwise plant a NaN source position that poisons every
    // subsequent concentration read, steering decision, and fly position.
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      this.lastEvent = `Ignored moveSource(${id}, ...): coordinates must be finite.`;
      return;
    }
    const clampedX = clamp(x, -WORLD_HALF, WORLD_HALF);
    const clampedZ = clamp(z, -WORLD_HALF, WORLD_HALF);
    const source = this.sources.find((s) => s.id === id);
    if (source) {
      source.x = clampedX;
      source.z = clampedZ;
    }
    this.refreshPassiveState();
    this.lastEvent = `Source ${id} moved to (${clampedX.toFixed(1)}, ${clampedZ.toFixed(1)}).`;
  }

  refillFood(): void {
    // Restores each dish's portions only; does not touch weights, history,
    // meals, or an in-progress feeding/tasting stop (so refilling mid-stop
    // cannot restart or duplicate the reward already delivered at contact).
    for (const s of this.sources) s.foodPortions = INITIAL_FOOD_PORTIONS;
    for (const it of this.items) {
      if (itemIsFood(it.kind)) it.foodPortions = INITIAL_FOOD_PORTIONS;
    }
    this.lastEvent = 'Food dishes refilled. Learned memory unchanged.';
  }

  /**
   * Places a new world item. Validates kind and coordinates, enforces the
   * MAX_ITEMS cap, clamps to [-ITEM_BOUND, ITEM_BOUND], and refuses
   * placements that would overlap (< ITEM_MIN_SEPARATION) an existing rock
   * or item, or that would put a rock within ROCK_BLOCK_DISTANCE of the
   * fly or a base dish (so a rock can never be dropped already
   * overlapping something it would otherwise need to push out of the way).
   * Returns the new item's uid, or null if the placement was refused.
   * Never touches weights/history — placement carries no reward semantics.
   */
  addItem(kind: WorldItemKind, x: number, z: number): string | null {
    const validKinds: WorldItemKind[] = ['food-a', 'food-b', 'scent-a', 'scent-b', 'rock'];
    if (!validKinds.includes(kind)) {
      this.lastEvent = `Ignored addItem: invalid kind "${String(kind)}".`;
      return null;
    }
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      this.lastEvent = 'Ignored addItem: coordinates must be finite.';
      return null;
    }
    if (this.items.length >= MAX_ITEMS) {
      this.lastEvent = `Ignored addItem: maximum of ${MAX_ITEMS} placed items reached.`;
      return null;
    }
    const cx = clamp(x, -ITEM_BOUND, ITEM_BOUND);
    const cz = clamp(z, -ITEM_BOUND, ITEM_BOUND);

    const dist = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);

    for (const it of this.items) {
      if (dist(cx, cz, it.x, it.z) < ITEM_MIN_SEPARATION) {
        this.lastEvent = 'Ignored addItem: overlaps an existing item.';
        return null;
      }
    }
    if (kind === 'rock') {
      if (dist(cx, cz, this.fly.x, this.fly.z) < ROCK_BLOCK_DISTANCE) {
        this.lastEvent = 'Ignored addItem: rock would overlap the fly.';
        return null;
      }
      for (const s of this.sources) {
        if (dist(cx, cz, s.x, s.z) < ITEM_MIN_SEPARATION) {
          this.lastEvent = 'Ignored addItem: rock would overlap a base dish.';
          return null;
        }
      }
    }

    const uid = `item-${this.nextItemUid++}`;
    const foodPortions = itemIsFood(kind) ? INITIAL_FOOD_PORTIONS : 0;
    this.items.push({ uid, kind, x: cx, z: cz, foodPortions });
    // Placement changes the sensed field (food/scent items contribute
    // odour) and can change rock geometry, so refresh sensors/passive brain
    // read-out immediately, even while paused and step() is not running.
    this.refreshPassiveState();
    this.lastEvent = `Placed ${kind} item at (${cx.toFixed(1)}, ${cz.toFixed(1)}).`;
    return uid;
  }

  /** Removes a single item by uid. No-op (with an event note) if not found.
   * Never touches weights/history/memory. */
  removeItem(uid: string): void {
    const before = this.items.length;
    this.items = this.items.filter((it) => it.uid !== uid);
    if (this.items.length === before) {
      this.lastEvent = `Ignored removeItem: no item with uid "${uid}".`;
      return;
    }
    this.refreshPassiveState();
    this.lastEvent = `Removed item ${uid}.`;
  }

  /** Removes all placed items. Never touches weights/history/memory. */
  clearItems(): void {
    this.items = [];
    this.refreshPassiveState();
    this.lastEvent = 'Cleared all placed items.';
  }

  /**
   * Honest held-out evaluation. This is a SCENT-CHOICE PROBE, not a
   * navigation-success test: numerical reliability across many seeds is far
   * easier to guarantee for a forced two-alternative choice than for
   * simulated free navigation, and dressing the former up as the latter
   * would be a false claim. On each probe trial the trained weights (and,
   * separately, naive zero weights as a baseline) are asked to predict
   * which of two odour presentations is better; the predicted scent value
   * (weight * drive) picks the choice. No live simulation state is
   * mutated: evaluation runs on private snapshots of the weights only, and
   * learning is force-frozen for the duration.
   */
  evaluate(): Evaluation {
    const seeds = [101, 202, 303, 404, 505];
    const trialsPerSeed = 40;
    const trainedWeights: [number, number] = [...this.weights] as [number, number];
    const naiveWeights: [number, number] = [0, 0];
    const rewardOdor = this.rewardOdor;

    let trainedCorrect = 0;
    let baselineCorrect = 0;
    let total = 0;

    for (const seedValue of seeds) {
      const evalRng = makeRng(seedValue);
      for (let t = 0; t < trialsPerSeed; t++) {
        // Novel concentrations and small sensor noise per trial, independent
        // of any training data (no train/test overlap: this RNG stream and
        // these seeds are never used by condition() or live stepping).
        const concA = 0.4 + evalRng() * 0.6;
        const concB = 0.4 + evalRng() * 0.6;
        const noiseA = 1 + (evalRng() - 0.5) * 2 * SENSOR_NOISE;
        const noiseB = 1 + (evalRng() - 0.5) * 2 * SENSOR_NOISE;
        const sensory = [concA * noiseA, concB * noiseB, concA * noiseA, concB * noiseB];

        // Both the trained and the naive (all-zero-weight) policy actually
        // run through the same forward pass here — the naive result is not
        // skipped in favour of a separate coin-flip. With zero weights,
        // naiveResult.outputs is always [0, 0]: a real, structural tie, not
        // an edge case to special-case away. A plain `>= ` comparison would
        // resolve every tie to choice A, which silently makes the untrained
        // baseline "always pick A" (100%, or 0%, depending on rewardOdor)
        // instead of chance. Both trained and naive ties are broken with
        // the SAME seeded draw from evalRng so the tie-break itself cannot
        // bias trained vs naive against each other.
        const trainedResult = predictAndLearn(sensory, trainedWeights, null, null, false);
        const naiveResult = predictAndLearn(sensory, naiveWeights, null, null, false);
        const tieBreakRoll = evalRng() < 0.5 ? 0 : 1;

        const correctChoice: 0 | 1 = rewardOdor === 'A' ? 0 : 1;

        const trainedChoice: 0 | 1 = choose(trainedResult.outputs, tieBreakRoll);
        const baselineChoice: 0 | 1 = choose(naiveResult.outputs, tieBreakRoll);

        if (trainedChoice === correctChoice) trainedCorrect += 1;
        if (baselineChoice === correctChoice) baselineCorrect += 1;
        total += 1;
      }
    }

    return {
      trials: total,
      trainedSuccess: total > 0 ? trainedCorrect / total : 0,
      baselineSuccess: total > 0 ? baselineCorrect / total : 0,
      seeds: seeds.length,
      description:
        'Scent-choice probe (not navigation): held-out, frozen-weight, forced two-alternative choice between novel A/B concentrations across 5 deterministic seeds; does not mutate live simulation state.',
    };
  }
}

export function createLab(seed?: number): LabEngine {
  return new Lab(seed ?? Math.floor(Math.random() * 1_000_000));
}

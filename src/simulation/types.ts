/** World state belongs to the environment. A fly's brain sees its own senses only. */
import type { TerrainBlock } from './terrain';
export type { TerrainBlock };
export type Odor = 'A' | 'B' | 'C';
/** What a food tastes like when a fly eats it: sugar pays (+1 while bites last), bitter hurts (−0.5). */
export type Taste = 'sugar' | 'bitter';
export interface Source { id: Odor; x: number; z: number; foodPortions: number; }

/**
 * Placeable world items, independent of the two base dishes in `sources`.
 * 'food-a'/'food-b' behave like a base dish of the matching odour (finite
 * portions, contact reward/taste/depletion via the existing rule).
 * 'scent-a'/'scent-b' contribute odour to the sensed field but never take
 * part in contact/reward/depletion. 'rock' contributes no odour at all and
 * is a pure physical obstacle handled by environment collision response.
 */
export type WorldItemKind = 'food-a' | 'food-b' | 'food-c' | 'scent-a' | 'scent-b' | 'scent-c' | 'rock';
export interface WorldItem {
  uid: string;
  kind: WorldItemKind;
  x: number;
  z: number;
  foodPortions: number;
  /** Food only. When missing, the old rule applies: the smell picked as "reward odour" is sugar, others bitter. */
  taste?: Taste;
}
/** Antenna readings: [scent A, scent B] per side, plus the fly pheromone cVA per side. */
export interface SensorInput { left: [number, number]; right: [number, number]; crowd?: [number, number]; /** Scent C, [left, right]. */ c?: [number, number]; }
export interface BrainState {
  /** [leftA, leftB, rightA, rightB] */
  sensory: number[];
  /** Learned value of pure A and pure B, read from the mushroom body at a reference concentration. */
  weights: [number, number];
  /** What the fly feels right now: learned value at its [left, right] antenna. */
  outputs: [number, number];
  prediction: number; reward: number; error: number;
  /** Learned value of the fly pheromone cVA. */
  crowdValue: number;
  /** Learned value of scent C (A's look-alike). */
  valueC: number;
  /** Fraction of the 2,597 Kenyon cells active right now. */
  kcActive: number;
  /** Summed output-neuron drive split by the valence their dopamine teachers give them. */
  mbon: { approach: number; avoid: number };
  /** Last movement-network output: [turn, thrust, climb, fly intent, lunge]. */
  motor: [number, number, number, number, number];
}
export interface LearningPoint { trial: number; a: number; b: number; reward: number; }
export type Behavior = 'exploring' | 'feeding' | 'tasting' | 'escaping';
/**
 * Full-brain link (one fly at a time): what that fly is sensing, as drive
 * strengths 0..1 for real neuron groups in the whole-brain model
 * (sugar/bitter taste neurons, left/right looming detectors).
 */
export interface WholeBrainLink { flyId: string; name: string; sugar: number; bitter: number; loomL: number; loomR: number; waitingForMn9: boolean }
/** Firing rates read back from the whole-brain model: MN9 (proboscis) and the giant fibres (escape). */
export interface WholeBrainReadout { mn9Hz: number; gfLHz: number; gfRHz: number }
export interface FlyView {
  id: string; name: string; color: string;
  x: number; y: number; z: number; heading: number; speed: number; airborne: boolean;
  behavior: Behavior; feedingProgress: number; meals: number; hunger: number;
  /** Full after eating: refuses food until hungry again. */
  full: boolean;
  /** Energy spent moving so far (walking is cheap, flying costs more). */
  energy: number;
  lunges: number; lungeHits: number; knockOffs: number;
  valueA: number; valueB: number; valueC: number; crowdValue: number;
}
export interface ScentMark { x: number; z: number; strength: number; }
/** Recorded, never scripted: who ate where someone had just eaten, who bumped a feeding fly. */
/**
 * Recorded, never scripted. ateAfter: ate at a dish this fly had just eaten from; bumped: bumped it mid-meal;
 * trailed: stayed within 2 units behind it while it moved, for 2 s; fought: a lunge hit it.
 */
export interface Relation { from: string; to: string; ateAfter: number; bumped: number; trailed: number; fought: number; }
export interface Snapshot {
  time: number;
  /** The selected fly's body. */
  fly: { x: number; y: number; z: number; heading: number; speed: number; airborne: boolean; };
  sources: Source[]; sensors: SensorInput; brain: BrainState;
  trial: number; rewardOdor: Odor; learning: boolean; history: LearningPoint[];
  lastEvent: string; encounters: number;
  behavior: Behavior;
  feedingProgress: number;
  meals: number;
  totalMeals: number;
  items: WorldItem[];
  flies: FlyView[];
  selectedFly: string;
  marks: ScentMark[];
  relations: Relation[];
  /** Raised terrain blocks (empty on flat worlds). */
  terrain: TerrainBlock[];
  /** Lunges in the last ~0.6 s, for a flash in the room. */
  lunges: { x: number; z: number; time: number; hit: boolean }[];
}
export interface Evaluation {
  trials: number; trainedSuccess: number; baselineSuccess: number;
  seeds: number; description: string;
  /** One forced choice per rival smell: the sugar smell vs each of the others. */
  pairs: { rival: Odor; trainedSuccess: number; baselineSuccess: number }[];
}
export interface LabOptions {
  /** Number of flies to start with (default 1, capped by maxFlies). */
  flies?: number;
  /** Dishes slowly regrow one portion every 20 s (default off). */
  regrow?: boolean;
  /** Per-device mushroom-body size and tick rate (defaults to the full circuit at 10 Hz). */
  brain?: { kcFraction?: number; hz?: number };
  /** 'items' turns the two starter dishes into ordinary movable/removable food items (the app does this). */
  starterDishes?: 'sources' | 'items';
  /** Raised blocks: mesas (land on top) and ridges (walls). Walkers can't climb them; flyers can go over. */
  terrain?: TerrainBlock[];
  /** Maximum flies allowed in this lab (default 12, clamped to 1..12). */
  maxFlies?: number;
  /** Flies get full: below hunger 0.15 they stop eating until hunger is back above 0.4 (default on). */
  satiety?: boolean;
}
export interface LabEngine {
  step(dt: number): Snapshot;
  snapshot(): Snapshot;
  setLearning(enabled: boolean): void;
  setRewardOdor(odor: Odor): void;
  /**
   * Controlled exposures for the selected fly, alternating a sugar-paired smell (+1) and a bitter one (−0.5).
   * Defaults: sugar = the reward odour, bitter = the other of A/B.
   */
  condition(trials?: number, pair?: { sugar: Odor; bitter: Odor }): Snapshot;
  /** Clears the selected fly's memory only. */
  resetMemory(): void;
  /** Sends every fly back to its home spot. */
  resetPosition(): void;
  swapSources(): void;
  moveSource(id: Odor, x: number, z: number): void;
  refillFood(): void;
  evaluate(): Evaluation;
  addItem(kind: WorldItemKind, x: number, z: number): string | null;
  removeItem(uid: string): void;
  clearItems(): void;
  /**
   * Restores a single previously-removed item, undoing one removeItem call.
   * Preserves the given uid, kind, coords and foodPortions exactly. Shares
   * addItem's placement constraints plus uid validation. Returns the
   * restored uid, or null if refused (no state changes).
   */
  restoreItem(item: WorldItem): string | null;
  /** Adds a fly with a fresh, naive brain. Returns its id, or null at this lab's fly cap. */
  addFly(): string | null;
  /** Removes a fly (never the last one). Frees any dish it was eating from. */
  removeFly(id: string): boolean;
  selectFly(id: string): void;
  /**
   * Hands one fly to the whole-brain model (null = nobody). While linked:
   * on a sweet dish it only takes a bite once the real MN9 fires, and it
   * escapes when the real giant fibre fires. Everything else is unchanged.
   */
  linkWholeBrain(flyId: string | null): void;
  /** The linked fly's current sensory drive for the whole brain, or null when nobody is linked. */
  wholeBrainLink(): WholeBrainLink | null;
  /** Latest whole-brain firing rates for the linked fly (null = no fresh readout: nothing fires). */
  applyWholeBrain(readout: WholeBrainReadout | null): void;
  /** Something swoops at the linked fly from one side (drives that side's looming detectors briefly). */
  poke(side: 'left' | 'right'): void;
}

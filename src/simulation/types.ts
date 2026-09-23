/** World state belongs to the environment. The policy sees SensorInput only. */
export type Odor = 'A' | 'B';
export interface Source { id: Odor; x: number; z: number; foodPortions: number; }

/**
 * Placeable world items, independent of the two base dishes in `sources`.
 * 'food-a'/'food-b' behave like a base dish of the matching odour (finite
 * portions, contact reward/taste/depletion via the existing rule).
 * 'scent-a'/'scent-b' contribute odour to the sensed field but never take
 * part in contact/reward/depletion. 'rock' contributes no odour at all and
 * is a pure physical obstacle handled by environment collision response,
 * never exposed to sensing or the steering policy.
 */
export type WorldItemKind = 'food-a' | 'food-b' | 'scent-a' | 'scent-b' | 'rock';
export interface WorldItem {
  uid: string;
  kind: WorldItemKind;
  x: number;
  z: number;
  foodPortions: number;
}
export interface SensorInput { left: [number, number]; right: [number, number]; }
export interface BrainState {
  sensory: number[]; hidden: number[]; outputs: [number, number];
  weights: [number, number]; prediction: number; reward: number; error: number;
}
export interface LearningPoint { trial: number; a: number; b: number; reward: number; }
export interface Snapshot {
  time: number; fly: { x: number; z: number; heading: number; speed: number; };
  sources: Source[]; sensors: SensorInput; brain: BrainState;
  trial: number; rewardOdor: Odor; learning: boolean; history: LearningPoint[];
  lastEvent: string; encounters: number;
  behavior: 'exploring' | 'feeding' | 'tasting';
  feedingProgress: number;
  meals: number;
  items: WorldItem[];
}
export interface Evaluation {
  trials: number; trainedSuccess: number; baselineSuccess: number;
  seeds: number; description: string;
}
export interface LabEngine {
  step(dt: number): Snapshot;
  snapshot(): Snapshot;
  setLearning(enabled: boolean): void;
  setRewardOdor(odor: Odor): void;
  condition(trials?: number): Snapshot;
  resetMemory(): void;
  resetPosition(): void;
  swapSources(): void;
  moveSource(id: Odor, x: number, z: number): void;
  refillFood(): void;
  evaluate(): Evaluation;
  addItem(kind: WorldItemKind, x: number, z: number): string | null;
  removeItem(uid: string): void;
  clearItems(): void;
}

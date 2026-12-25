/**
 * The movement network: a small artificial neural network (20 → 16 → 5,
 * tanh, plus direct input→output connections) that turns what one fly senses into what its body does. It is NOT
 * fly wiring. It was trained offline by evolution strategies on this same
 * engine (scripts/train-policy.ts), rewarded for food eaten minus energy
 * spent, plus a little for ending up closer to the smell of food. Nothing told
 * it when to fly, land, follow or avoid.
 *
 * Its whole input is the observation vector below. No coordinates, no
 * source identities, no reward assignment ever reach it.
 */

export const OBS_SIZE = 20;
export const HIDDEN = 16;
export const ACT_SIZE = 5;
// Layout: W1 [HIDDEN×OBS], b1 [HIDDEN], W2 [ACT×HIDDEN], skip [ACT×OBS], b2 [ACT].
export const PARAM_COUNT = OBS_SIZE * HIDDEN + HIDDEN + HIDDEN * ACT_SIZE + ACT_SIZE * OBS_SIZE + ACT_SIZE;

/** Names of each observation slot, for the inspector and for tests. */
export const OBS_NAMES = [
  'value', 'value side (right − left)', 'value change', 'smell strength', 'smell side (right − left)',
  'fly ahead', 'fly right', 'fly behind', 'fly left', 'touch',
  'height above ground', 'climb speed', 'in the air', 'hunger', 'speed', 'fly smell',
  'ground ahead (up = +)',
  'nearest fly (close = 1)', 'nearest fly side (right − left)', 'nearest fly is eating',
] as const;

/** [turn −1..1, thrust 0..1, climb −1..1, fly intent −1..1, lunge −1..1] */
export type Action = [number, number, number, number, number];

export class MovementPolicy {
  private readonly params: Float32Array;
  private readonly hidden = new Float32Array(HIDDEN);

  constructor(params: ArrayLike<number>) {
    if (params.length !== PARAM_COUNT) throw new Error(`policy needs ${PARAM_COUNT} params, got ${params.length}`);
    this.params = Float32Array.from(params);
  }

  /** Pure function of the observation. Writes into `out` and returns it. */
  act(obs: ArrayLike<number>, out: Action = [0, 0, 0, 0, 0]): Action {
    const p = this.params;
    let o = 0;
    for (let h = 0; h < HIDDEN; h++) {
      let s = p[OBS_SIZE * HIDDEN + h];
      for (let i = 0; i < OBS_SIZE; i++) s += p[h * OBS_SIZE + i] * obs[i];
      this.hidden[h] = Math.tanh(s);
    }
    o = OBS_SIZE * HIDDEN + HIDDEN;
    const skip = o + HIDDEN * ACT_SIZE, bias = skip + ACT_SIZE * OBS_SIZE;
    for (let a = 0; a < ACT_SIZE; a++) {
      let s = p[bias + a];
      for (let h = 0; h < HIDDEN; h++) s += p[o + a * HIDDEN + h] * this.hidden[h];
      for (let i = 0; i < OBS_SIZE; i++) s += p[skip + a * OBS_SIZE + i] * obs[i];
      out[a] = Math.tanh(s);
    }
    out[1] = (out[1] + 1) / 2;
    return out;
  }
}

/**
 * One training/evaluation episode for the movement network, on the real
 * engine: random dish layout, random rewarded scent, 1–3 flies with random
 * amounts of prior conditioning (so some already know which scent pays and
 * some have to find out by tasting). Score = bites − energy cost.
 */
import { createLab } from '../src/simulation/engine';
import type { TerrainBlock } from '../src/simulation/terrain';

export const EPISODE_SECONDS = 40;
/**
 * Stage 2 = demo-like worlds: more flies, dishes far apart, longer episodes.
 * Stage 3 = half stage-2 worlds, half terrain worlds where the rewarded dish
 * sits on a mesa that walkers can't climb (the only way up is to fly).
 * Stage 4 = terrain worlds only (exploration phase for flying).
 */
export const STAGE = Number(process.env.WHIFF_STAGE ?? 1);
export const ENERGY_COST = 0.04;

function rngFrom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface EpisodeResult { fitness: number; bites: number; energy: number; flies: number; airborneFraction: number; terrain: boolean }

/** Terrain worlds are every other seed in stage 3; `force` pins it for evaluation. */
export function isTerrainWorld(seed: number, stage: number, force?: boolean) { return force ?? (stage === 4 || (stage === 3 && seed % 2 === 1)); }

export function runEpisode(params: ArrayLike<number>, seed: number, seconds = STAGE >= 2 ? 60 : EPISODE_SECONDS, stage = STAGE, forceTerrain?: boolean): EpisodeResult {
  const r = rngFrom(seed * 7919 + 13);
  const withTerrain = isTerrainWorld(seed, stage, forceTerrain);
  const flies = stage >= 2 ? 2 + Math.floor(r() * 5) : 1 + Math.floor(r() * 3);
  // A mesa 6–11 units from the first fly's start.
  let mesa: TerrainBlock | null = null;
  if (withTerrain) {
    const a = r() * Math.PI * 2, d = 6 + r() * 5, w = 4 + r() * 2.5, dd = 4 + r() * 2.5;
    // Heights 0.5–2.2: all unwalkable (walkers step up 0.35 at most), low ones need only a hop (a natural curriculum).
    mesa = { kind: 'mesa', x: Math.max(-12, Math.min(12, Math.cos(a) * d)), z: Math.max(-12, Math.min(12, 3 + Math.sin(a) * d)), w, d: dd, h: 0.5 + r() * 1.7 };
  }
  const lab = createLab(seed, { flies, policy: params, regrow: true, terrain: mesa ? [mesa] : [] });
  const rewarded = r() < 0.5 ? 'A' : 'B';
  lab.setRewardOdor(rewarded);
  // Dishes land 2–12 units from the first fly's start, at least 6 apart.
  const [hx, hz] = [0, 3];
  const spot = () => { const a = r() * Math.PI * 2, d = 2 + r() * 10; return [Math.max(-15, Math.min(15, hx + Math.cos(a) * d)), Math.max(-15, Math.min(15, hz + Math.sin(a) * d))]; };
  let ax = 0, az = 0, bx = 0, bz = 0;
  if (mesa) {
    // The rewarded dish sits on the mesa; the other one on the floor, far from it.
    const on: [number, number] = [mesa.x, mesa.z];
    let off: [number, number];
    do { off = [(r() * 2 - 1) * 14, (r() * 2 - 1) * 14]; } while (Math.abs(off[0] - mesa.x) < mesa.w / 2 + 6 && Math.abs(off[1] - mesa.z) < mesa.d / 2 + 6);
    [ax, az] = rewarded === 'A' ? on : off;
    [bx, bz] = rewarded === 'A' ? off : on;
  } else if (stage >= 2) {
    // Anywhere in the room, at least 12 apart: long trips, where flying might pay.
    do { ax = (r() * 2 - 1) * 14; az = (r() * 2 - 1) * 14; bx = (r() * 2 - 1) * 14; bz = (r() * 2 - 1) * 14; } while (Math.hypot(ax - bx, az - bz) < 12);
  } else {
    do { [ax, az] = spot(); [bx, bz] = spot(); } while (Math.hypot(ax - bx, az - bz) < 6);
  }
  lab.moveSource('A', ax, az);
  lab.moveSource('B', bx, bz);
  for (const f of lab.snapshot().flies) {
    lab.selectFly(f.id);
    lab.condition(Math.floor(r() * 31));
  }
  const dt = 1 / 30;
  let airborne = 0, samples = 0;
  for (let t = 0; t < seconds; t += dt) {
    lab.advance(dt);
    if (Math.round(t / dt) % 2 === 0) {
      for (const f of lab.snapshot().flies) { if (f.airborne) airborne++; samples++; }
    }
  }
  const s = lab.snapshot();
  const bites = s.flies.reduce((sum, f) => sum + f.meals, 0) / flies;
  const energy = s.flies.reduce((sum, f) => sum + f.energy, 0) / flies;
  return { fitness: bites - ENERGY_COST * energy, bites, energy, flies, airborneFraction: airborne / Math.max(1, samples), terrain: withTerrain };
}

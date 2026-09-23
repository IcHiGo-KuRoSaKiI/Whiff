/**
 * Stage-5 training/evaluation worlds (follow/fight + terrain, one retrain):
 * - 3–6 flies share one movement network (self-play);
 * - some worlds put the good dish on a mesa (only reachable by flying),
 *   some make food scarce (2 bites, slow regrowth) so contesting it can pay;
 * - curriculum `level` 0→1: low ledges and mostly terrain first, then taller
 *   mesas mixed 50/50 with flat worlds.
 * Reward per fly = bites − energy cost + potential-based shaping
 * (Ng, Harada & Russell 1999) with Φ = the fly's own smelled concentration of
 * the food's scent. Episodes are undiscounted (γ = 1), so the shaping telescopes
 * to Φ(end) − Φ(start): "did you end up warmer". It can't change which policy is
 * optimal; it just gives partial credit for getting closer. Nothing rewards
 * flying, lunging or following directly.
 */
import { createLab } from '../src/simulation/engine';
import type { TerrainBlock } from '../src/simulation/terrain';

export const ENERGY_COST = 0.04;
export const SHAPE = 1.5;
/** Stage (c) tuning: more and longer scarce-food worlds, where contesting a dish could pay. Environment only. */
const SCARCE_LONG = process.env.WHIFF_SCARCE_LONG === '1';

function rngFrom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SocialResult {
  fitness: number; bites: number; energy: number; flies: number; terrain: boolean; scarce: boolean;
  airborne: number; lungesPerFlyMin: number; lungeHits: number; knockOffs: number;
  near: number; trailing: number; trailingShuffled: number; ateAfter: number; bumped: number; trailed: number; fought: number;
}

export function runSocialEpisode(params: ArrayLike<number>, seed: number, level = 1, opts: { seconds?: number; terrain?: boolean; stats?: boolean } = {}): SocialResult {
  const r = rngFrom(seed * 7919 + 101);
  const flies = 3 + Math.floor(r() * 4);
  const withTerrain = opts.terrain ?? r() < 1 - 0.5 * level;
  const scarce = !withTerrain && r() < (SCARCE_LONG ? 0.8 : 0.5);
  const seconds = opts.seconds ?? (SCARCE_LONG && scarce ? 90 : 60);
  let mesa: TerrainBlock | null = null;
  if (withTerrain) {
    const a = r() * Math.PI * 2, d = 6 + r() * 5;
    mesa = { kind: 'mesa', x: Math.max(-12, Math.min(12, Math.cos(a) * d)), z: Math.max(-12, Math.min(12, 3 + Math.sin(a) * d)), w: 4 + r() * 2.5, d: 4 + r() * 2.5, h: 0.5 + r() * (0.4 + 1.3 * level) };
  }
  const lab = createLab(seed, { flies, policy: params, regrow: true, starterDishes: 'items', terrain: mesa ? [mesa] : [] });
  const good = r() < 0.5 ? 'A' : 'B';
  lab.setRewardOdor(good);
  const [ia, ib] = lab.snapshot().items;
  const goodItem = good === 'A' ? ia : ib, badItem = good === 'A' ? ib : ia;
  let gx: number, gz: number;
  if (mesa) { gx = mesa.x; gz = mesa.z; }
  else { do { gx = (r() * 2 - 1) * 12; gz = (r() * 2 - 1) * 12; } while (Math.hypot(gx, gz - 3) < 4); }
  lab.moveItem(goodItem.uid, gx, gz);
  let bx: number, bz: number;
  do { bx = (r() * 2 - 1) * 14; bz = (r() * 2 - 1) * 14; } while (Math.hypot(bx - gx, bz - gz) < 8 || (mesa && Math.abs(bx - mesa.x) < mesa.w / 2 + 2 && Math.abs(bz - mesa.z) < mesa.d / 2 + 2));
  lab.moveItem(badItem.uid, bx, bz);
  if (scarce) lab.editItem(goodItem.uid, { foodPortions: 2 });
  const ids = lab.snapshot().flies.map((f) => f.id);
  for (const id of ids) { lab.selectFly(id); lab.condition(Math.floor(r() * 31)); }
  const gi = good === 'A' ? 0 : 1;
  const phi = () => ids.map((id) => { lab.selectFly(id); const s = lab.snapshot().sensors; return (s.left[gi] + s.right[gi]) / 2; });
  const phi0 = phi();

  const dt = 1 / 30;
  let air = 0, samples = 0, near = 0, trail = 0, trailShuf = 0, pairSamples = 0;
  const history: { x: number; z: number; h: number; v: number }[][] = [];
  const SHIFT = Math.round(20 / (2 * dt)); // shuffled baseline: B's pose 20 s earlier
  for (let step = 0; step * dt < seconds; step++) {
    lab.advance(dt);
    if (step % 2) continue;
    const fs = lab.snapshot().flies;
    for (const f of fs) { samples++; if (f.airborne) air++; }
    if (!opts.stats) continue;
    history.push(fs.map((f) => ({ x: f.x, z: f.z, h: f.heading, v: f.speed })));
    const past = history.length > SHIFT ? history[history.length - 1 - SHIFT] : null;
    for (let i = 0; i < fs.length; i++) {
      let isNear = false;
      for (let j = 0; j < fs.length; j++) {
        if (i === j) continue;
        const d = Math.hypot(fs[i].x - fs[j].x, fs[i].z - fs[j].z);
        if (d < 2) isNear = true;
        const behind = (A: { x: number; z: number }, B: { x: number; z: number; h: number; v: number }) => {
          const dx = A.x - B.x, dz = A.z - B.z, dd = Math.hypot(dx, dz);
          return B.v > 0.3 && dd < 2 && dd > 1e-6 && (dx * Math.sin(B.h) + dz * Math.cos(B.h)) / dd < -0.5;
        };
        if (behind(fs[i], { x: fs[j].x, z: fs[j].z, h: fs[j].heading, v: fs[j].speed })) trail++;
        if (past && behind(fs[i], past[j])) trailShuf++;
        if (past) pairSamples++;
      }
      if (isNear) near++;
    }
  }
  const s = lab.snapshot();
  const phi1 = phi();
  let fitness = 0;
  s.flies.forEach((f, k) => { fitness += f.meals - ENERGY_COST * f.energy + SHAPE * (phi1[k] - phi0[k]); });
  const sum = (k: 'ateAfter' | 'bumped' | 'trailed' | 'fought') => s.relations.reduce((n, rel) => n + rel[k], 0);
  const lunges = s.flies.reduce((n, f) => n + f.lunges, 0), hits = s.flies.reduce((n, f) => n + f.lungeHits, 0), ko = s.flies.reduce((n, f) => n + f.knockOffs, 0);
  const pairTicks = Math.max(1, samples * (flies - 1));
  return {
    fitness: fitness / flies, bites: s.flies.reduce((n, f) => n + f.meals, 0) / flies, energy: s.flies.reduce((n, f) => n + f.energy, 0) / flies,
    flies, terrain: withTerrain, scarce, airborne: air / Math.max(1, samples),
    lungesPerFlyMin: lunges / flies / (seconds / 60), lungeHits: hits, knockOffs: ko,
    near: near / Math.max(1, samples), trailing: trail / pairTicks, trailingShuffled: pairSamples ? trailShuf / pairSamples : 0,
    ateAfter: sum('ateAfter'), bumped: sum('bumped'), trailed: sum('trailed'), fought: sum('fought'),
  };
}

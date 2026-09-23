/**
 * Terrain: raised blocks (mesas you can land on, ridges that wall things off).
 * Pure physics. Walkers can only step up STEP_UP; anything taller is a wall
 * to them. Flyers higher than a block pass over it and can land on top.
 */
import type { Body } from './body';

export interface TerrainBlock { x: number; z: number; w: number; d: number; h: number; kind: 'mesa' | 'ridge' }

export const STEP_UP = 0.35;

function inside(t: TerrainBlock, x: number, z: number, pad = 0): boolean {
  return Math.abs(x - t.x) <= t.w / 2 + pad && Math.abs(z - t.z) <= t.d / 2 + pad;
}

/** Height of the ground under a point (0 = floor). */
export function groundAt(blocks: readonly TerrainBlock[], x: number, z: number): number {
  let g = 0;
  for (const t of blocks) if (t.h > g && inside(t, x, z)) g = t.h;
  return g;
}

/**
 * Stops a body that just moved into a block it is too low to get onto:
 * back to where it was, heading unchanged. Returns true on a bump (the fly
 * feels that as touch).
 */
export function blockTerrain(blocks: readonly TerrainBlock[], b: Body, prevX: number, prevZ: number, radius: number): boolean {
  let bumped = false;
  for (const t of blocks) {
    if (b.y + STEP_UP >= t.h || !inside(t, b.x, b.z, radius)) continue;
    if (!inside(t, prevX, prevZ, radius)) {
      // Walked or flew into the face: stop there, still facing it (a body pressing a wall
      // doesn't spin around). Touch tells the brain; turning away or going up is its call.
      b.x = prevX; b.z = prevZ;
    } else {
      // Already inside the footprint while too low (e.g. shoved there by another fly):
      // push out through the nearest face. Nobody gets onto a mesa without flying.
      const hx = t.w / 2 + radius, hz = t.d / 2 + radius, dx = b.x - t.x, dz = b.z - t.z;
      if (hx - Math.abs(dx) < hz - Math.abs(dz)) b.x = t.x + Math.sign(dx || 1) * (hx + 1e-3);
      else b.z = t.z + Math.sign(dz || 1) * (hz + 1e-3);
    }
    bumped = true;
  }
  return bumped;
}

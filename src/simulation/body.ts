/**
 * Fly body physics. No decisions live here: the body does what the
 * movement network's action asks, within what a small body can do.
 */
import type { Action } from './policy';

export const WORLD_HALF = 16; // floor x,z in [-16, 16]
export const CEILING = 8; // sky y in [0, 8]
export const WALK_SPEED = 1.6;
export const FLY_SPEED = 4.5;
const WALK_TURN = 3.2; // rad/s at full turn
const FLY_TURN = 2.4;
const CLIMB_SPEED = 2;
const TAKEOFF_VY = 1.6;
const LAND_VY = 1.8;
const SINK = 0.7;
const MIN_AIRTIME = 0.35; // s before a fly can touch down again

export interface Body {
  x: number; y: number; z: number;
  heading: number; speed: number; vy: number;
  airborne: boolean; airtime: number;
}

/** Energy cost per second of what the body just did. */
/** `ground` is the height of the floor under the fly (terrain), 0 on flat ground. */
export function stepBody(b: Body, act: Action, dt: number, ground = 0): number {
  const [turn, thrust, climb, fly] = act;
  if (!b.airborne && fly > 0.3) {
    b.airborne = true; b.airtime = 0; b.vy = TAKEOFF_VY;
    b.speed = Math.max(b.speed, WALK_SPEED);
  }
  let cost: number;
  if (b.airborne) {
    b.airtime += dt;
    b.heading += turn * FLY_TURN * dt;
    const targetSpeed = FLY_SPEED * (0.35 + 0.65 * thrust);
    b.speed += (targetSpeed - b.speed) * Math.min(1, 3 * dt);
    // Gravity: hovering takes effort. A fly that isn't pushing up sinks slowly and lands.
    const targetVy = fly < -0.3 ? -LAND_VY : climb * CLIMB_SPEED - SINK;
    b.vy += (targetVy - b.vy) * Math.min(1, 4 * dt);
    b.y += b.vy * dt;
    if (b.y > CEILING) { b.y = CEILING; b.vy = Math.min(0, b.vy); }
    if (b.y <= ground) {
      b.y = ground;
      if (b.airtime > MIN_AIRTIME) { b.airborne = false; b.vy = 0; b.speed = Math.min(b.speed, WALK_SPEED); }
      else b.vy = Math.max(0, b.vy);
    }
    cost = 0.12 + 0.02 * b.speed;
  } else {
    b.heading += turn * WALK_TURN * dt;
    b.speed = WALK_SPEED * thrust;
    b.y = ground; b.vy = 0;
    cost = 0.02 + 0.03 * b.speed;
  }
  b.x += Math.sin(b.heading) * b.speed * dt;
  b.z += Math.cos(b.heading) * b.speed * dt;
  return cost;
}

/** Walls reflect the heading (heading 0 points +z; velocity is (sin h, cos h)). */
export function applyWalls(b: Body): void {
  if (b.x > WORLD_HALF) { b.x = WORLD_HALF; b.heading = -b.heading; }
  else if (b.x < -WORLD_HALF) { b.x = -WORLD_HALF; b.heading = -b.heading; }
  if (b.z > WORLD_HALF) { b.z = WORLD_HALF; b.heading = Math.PI - b.heading; }
  else if (b.z < -WORLD_HALF) { b.z = -WORLD_HALF; b.heading = Math.PI - b.heading; }
}

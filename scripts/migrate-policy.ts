/**
 * Re-lays out policy.json when observation slots and/or action outputs are
 * appended: every old weight is copied to its new place, and new inputs/outputs
 * start at weight 0, so the network behaves exactly as before until retrained.
 * Usage: npx tsx scripts/migrate-policy.ts <oldObsSize> [oldActSize]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { OBS_SIZE, HIDDEN, ACT_SIZE, PARAM_COUNT } from '../src/simulation/policy';

const OUT = new URL('../src/simulation/policy.json', import.meta.url);
const oO = Number(process.argv[2]), oA = Number(process.argv[3] ?? ACT_SIZE);
const doc = JSON.parse(readFileSync(OUT, 'utf8'));
const old: number[] = doc.params;
const oldCount = oO * HIDDEN + HIDDEN + HIDDEN * oA + oA * oO + oA;
if (old.length === PARAM_COUNT) { console.log('already', PARAM_COUNT); process.exit(0); }
if (old.length !== oldCount) throw new Error(`expected ${oldCount} params for ${oO} inputs / ${oA} outputs, found ${old.length}`);
const next = new Array(PARAM_COUNT).fill(0);
// W1 [HIDDEN × OBS], b1 [HIDDEN], W2 [ACT × HIDDEN], skip [ACT × OBS], b2 [ACT]
for (let h = 0; h < HIDDEN; h++) for (let i = 0; i < oO; i++) next[h * OBS_SIZE + i] = old[h * oO + i];
for (let h = 0; h < HIDDEN; h++) next[OBS_SIZE * HIDDEN + h] = old[oO * HIDDEN + h];
const w2 = OBS_SIZE * HIDDEN + HIDDEN, oW2 = oO * HIDDEN + HIDDEN;
for (let a = 0; a < oA; a++) for (let h = 0; h < HIDDEN; h++) next[w2 + a * HIDDEN + h] = old[oW2 + a * HIDDEN + h];
const sk = w2 + HIDDEN * ACT_SIZE, oSk = oW2 + HIDDEN * oA;
for (let a = 0; a < oA; a++) for (let i = 0; i < oO; i++) next[sk + a * OBS_SIZE + i] = old[oSk + a * oO + i];
for (let a = 0; a < oA; a++) next[sk + ACT_SIZE * OBS_SIZE + a] = old[oSk + oA * oO + a];
writeFileSync(OUT, JSON.stringify({ ...doc, note: `${doc.note}; migrated ${oO}→${OBS_SIZE} inputs, ${oA}→${ACT_SIZE} outputs (new ones start at 0)`, params: next }));
console.log(`migrated ${old.length} → ${next.length}`);

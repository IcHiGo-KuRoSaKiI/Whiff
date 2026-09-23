/**
 * Re-lays out policy.json when observation slots are appended: copies every
 * old weight into the new layout and gives the new inputs weight 0, so the
 * network behaves exactly as before until it is retrained.
 * Usage: npx tsx scripts/migrate-policy.ts <oldObsSize>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { OBS_SIZE, HIDDEN, ACT_SIZE, PARAM_COUNT } from '../src/simulation/policy';

const OUT = new URL('../src/simulation/policy.json', import.meta.url);
const oldObs = Number(process.argv[2]);
const doc = JSON.parse(readFileSync(OUT, 'utf8'));
const old: number[] = doc.params;
const oldCount = oldObs * HIDDEN + HIDDEN + HIDDEN * ACT_SIZE + ACT_SIZE * oldObs + ACT_SIZE;
if (old.length === PARAM_COUNT) { console.log('already', PARAM_COUNT); process.exit(0); }
if (old.length !== oldCount) throw new Error(`expected ${oldCount} params for ${oldObs} inputs, found ${old.length}`);
const next = new Array(PARAM_COUNT).fill(0);
for (let h = 0; h < HIDDEN; h++) for (let i = 0; i < oldObs; i++) next[h * OBS_SIZE + i] = old[h * oldObs + i];
for (let h = 0; h < HIDDEN; h++) next[OBS_SIZE * HIDDEN + h] = old[oldObs * HIDDEN + h];
const w2 = OBS_SIZE * HIDDEN + HIDDEN, oldW2 = oldObs * HIDDEN + HIDDEN;
for (let k = 0; k < HIDDEN * ACT_SIZE; k++) next[w2 + k] = old[oldW2 + k];
const skip = w2 + HIDDEN * ACT_SIZE, oldSkip = oldW2 + HIDDEN * ACT_SIZE;
for (let a = 0; a < ACT_SIZE; a++) for (let i = 0; i < oldObs; i++) next[skip + a * OBS_SIZE + i] = old[oldSkip + a * oldObs + i];
for (let a = 0; a < ACT_SIZE; a++) next[skip + ACT_SIZE * OBS_SIZE + a] = old[oldSkip + ACT_SIZE * oldObs + a];
writeFileSync(OUT, JSON.stringify({ ...doc, note: `${doc.note}; migrated ${oldObs}→${OBS_SIZE} inputs (new inputs start at weight 0)`, params: next }));
console.log(`migrated ${old.length} → ${next.length}`);

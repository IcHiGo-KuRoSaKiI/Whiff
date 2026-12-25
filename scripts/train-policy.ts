/**
 * Trains the movement network with Augmented Random Search (Mania et al.
 * 2018) on the real engine (real mushroom bodies learning live inside every
 * episode). Only the direct input→output weights and output biases are
 * searched (105 of the 521 numbers); the hidden layer stays at zero, so the
 * shipped network is effectively linear. Plain ES over every weight was tried
 * first and did not beat an all-zero network: the reward is too sparse.
 * Reward is bites eaten minus energy spent. The stage-5 worlds, which trained
 * the shipped network, add a shaping term for ending up closer to the smell of
 * food (see social-episode.ts). Nothing directly rewards flying, landing,
 * turning or following.
 *
 * Usage: npx tsx scripts/train-policy.ts [generations=150] [workers=10]
 * Writes src/simulation/policy.json (best validation score so far).
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { runEpisode, STAGE } from './episode';
import { runSocialEpisode } from './social-episode';
import { PARAM_COUNT, OBS_SIZE, HIDDEN, ACT_SIZE } from '../src/simulation/policy';

const OUT = new URL('../src/simulation/policy.json', import.meta.url);
const POP_PAIRS = 32; // 32 directions, each tried + and −
const TOP = 16; // ARS: learn only from the best directions
const FIRST = OBS_SIZE * HIDDEN + HIDDEN + HIDDEN * ACT_SIZE; // skip weights + output biases live from here to the end
const SIGMA = 0.08;
// Exploration is wider on the fly-or-land output and on the new 'ground ahead' input: flying has
// never been tried by the previous network, so small noise would almost never discover it.
// This only widens the search; the reward is still bites − energy.
const sigmaFor = (k: number) => { const r = k - FIRST; if (r >= ACT_SIZE * OBS_SIZE) return r - ACT_SIZE * OBS_SIZE >= 2 ? 0.3 : SIGMA; const a = Math.floor(r / OBS_SIZE), i = r % OBS_SIZE; return a >= 2 || i >= 16 ? 0.3 : SIGMA; };
let LR = 0.02;
const EPISODES = 6;
const VALIDATION_SEEDS = Array.from({ length: 12 }, (_, i) => 900_000 + i);

type Job = { id: number; params: number[]; seeds: number[]; level?: number };

if (!isMainThread) {
  parentPort!.on('message', (job: Job) => {
    let total = 0;
    for (const seed of job.seeds) total += STAGE === 5 ? runSocialEpisode(job.params, seed, job.level ?? 1).fitness : runEpisode(job.params, seed).fitness;
    parentPort!.postMessage({ id: job.id, score: total / job.seeds.length });
  });
} else {
  const generations = Number(process.argv[2] ?? 150);
  const nWorkers = Number(process.argv[3] ?? 10);
  const workers = Array.from({ length: nWorkers }, () => new Worker(new URL(import.meta.url), { execArgv: ['--import', 'tsx'], workerData: {} }));
  void workerData;

  function evaluateAll(jobs: Job[]): Promise<number[]> {
    return new Promise((resolve) => {
      const scores = new Array(jobs.length);
      let next = 0, done = 0;
      const feed = (w: Worker) => { if (next < jobs.length) w.postMessage(jobs[next++]); };
      for (const w of workers) {
        w.removeAllListeners('message');
        w.on('message', (m: { id: number; score: number }) => {
          scores[m.id] = m.score; done++;
          if (done === jobs.length) resolve(scores); else feed(w);
        });
        feed(w);
      }
    });
  }

  let rngState = 12345;
  const rand = () => { rngState = (rngState * 1664525 + 1013904223) >>> 0; return rngState / 4294967296; };
  const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());

  // Start from all-zero weights: a body that walks straight and decides nothing yet.
  const theta = new Float64Array(PARAM_COUNT);
  const m = new Float64Array(PARAM_COUNT), v = new Float64Array(PARAM_COUNT);
  let best = -Infinity;
  let bestTheta = Float64Array.from(theta);
  if (existsSync(OUT)) {
    const prev = JSON.parse(readFileSync(OUT, 'utf8'));
    if (prev.generation > 0 && prev.params?.length === PARAM_COUNT) { theta.set(prev.params); bestTheta = Float64Array.from(theta); best = (prev.stage ?? 1) === STAGE ? prev.validation ?? -Infinity : -Infinity; console.log('resuming from saved policy (stage', prev.stage ?? 1, '), best reset:', best === -Infinity); }
  }

  const validate = async (p: number[]) => (await evaluateAll(VALIDATION_SEEDS.map((s, i) => ({ id: i, params: p, seeds: [s], level: 1 })))).reduce((a, b) => a + b, 0) / VALIDATION_SEEDS.length;

  for (let gen = 1; gen <= generations; gen++) {
    const t0 = Date.now();
    const seeds = Array.from({ length: EPISODES }, () => Math.floor(rand() * 800_000));
    // Curriculum (stage 5): level climbs 0→1 over the first 60 generations. Validation always runs at level 1.
    const level = Math.min(1, Number(process.env.WHIFF_LEVEL_START ?? 0) + (gen - 1) / 60);
    const noise = Array.from({ length: POP_PAIRS }, () => { const e = new Float64Array(PARAM_COUNT); for (let k = FIRST; k < PARAM_COUNT; k++) e[k] = gauss(); return e; });
    const jobs: Job[] = [];
    noise.forEach((eps, k) => {
      jobs.push({ id: 2 * k, params: Array.from(theta, (t, i) => t + sigmaFor(i) * eps[i]), seeds, level });
      jobs.push({ id: 2 * k + 1, params: Array.from(theta, (t, i) => t - sigmaFor(i) * eps[i]), seeds, level });
    });
    const scores = await evaluateAll(jobs);
    // ARS: keep the TOP directions by max(r+, r−), scale the step by those rewards' spread.
    const dirs = noise.map((eps, k) => ({ eps, plus: scores[2 * k], minus: scores[2 * k + 1] }))
      .sort((a, b) => Math.max(b.plus, b.minus) - Math.max(a.plus, a.minus)).slice(0, TOP);
    const used = dirs.flatMap((d) => [d.plus, d.minus]);
    const mu = used.reduce((a, b) => a + b, 0) / used.length;
    const sd = Math.sqrt(used.reduce((a, b) => a + (b - mu) ** 2, 0) / used.length) || 1;
    for (const d of dirs) for (let i = FIRST; i < PARAM_COUNT; i++) theta[i] += (LR / (TOP * sd)) * (d.plus - d.minus) * d.eps[i] * (sigmaFor(i) / SIGMA);
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
    // Collapse guard: if every candidate scores the same, the outputs have saturated
    // (usually "stand still"). Go back to the best validated network with a smaller step.
    if (Math.max(...scores) - Math.min(...scores) < 1e-3) {
      theta.set(bestTheta); m.fill(0); v.fill(0); LR = Math.max(0.003, LR * 0.6);
      console.log(`gen ${gen} collapsed; back to best, lr ${LR.toFixed(4)}`);
      continue;
    }
    let line = `gen ${gen} L${level.toFixed(2)} mean ${mean.toFixed(3)} max ${Math.max(...scores).toFixed(3)} ${((Date.now() - t0) / 1000).toFixed(1)}s`;
    if (gen % 10 === 0 || gen === generations) {
      const val = await validate(Array.from(theta));
      line += ` | validation ${val.toFixed(3)}`;
      if (val > best) {
        best = val;
        bestTheta = Float64Array.from(theta);
        writeFileSync(OUT, JSON.stringify({ note: 'movement network trained by Augmented Random Search (scripts/train-policy.ts)', stage: STAGE, generation: gen, validation: val, params: Array.from(theta, (x) => Math.round(x * 1e5) / 1e5) }));
        line += ' saved';
      }
    }
    console.log(line);
  }
  await Promise.all(workers.map((w) => w.terminate()));
}

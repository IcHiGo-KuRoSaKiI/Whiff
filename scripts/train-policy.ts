/**
 * Trains the movement network with OpenAI-style evolution strategies on the
 * real engine (real mushroom bodies learning live inside every episode).
 * Reward is only: bites eaten minus energy spent. No behaviour is scripted
 * or shaped: nothing rewards flying, landing, turning or following.
 *
 * Usage: npx tsx scripts/train-policy.ts [generations=150] [workers=10]
 * Writes src/simulation/policy.json (best validation score so far).
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { runEpisode } from './episode';
import { PARAM_COUNT } from '../src/simulation/policy';

const OUT = new URL('../src/simulation/policy.json', import.meta.url);
const POP_PAIRS = 24; // 48 candidates, antithetic
const SIGMA = 0.1;
let LR = 0.015;
const EPISODES = 4;
const VALIDATION_SEEDS = Array.from({ length: 12 }, (_, i) => 900_000 + i);

type Job = { id: number; params: number[]; seeds: number[] };

if (!isMainThread) {
  parentPort!.on('message', (job: Job) => {
    let total = 0;
    for (const seed of job.seeds) total += runEpisode(job.params, seed).fitness;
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

  const theta = Float64Array.from({ length: PARAM_COUNT }, () => gauss() * 0.1);
  const m = new Float64Array(PARAM_COUNT), v = new Float64Array(PARAM_COUNT);
  let best = -Infinity;
  let bestTheta = Float64Array.from(theta);
  if (existsSync(OUT)) {
    const prev = JSON.parse(readFileSync(OUT, 'utf8'));
    if (prev.generation > 0 && prev.params?.length === PARAM_COUNT) { theta.set(prev.params); bestTheta = Float64Array.from(theta); best = prev.validation ?? -Infinity; console.log('resuming from saved policy, validation', best); }
  }

  const validate = async (p: number[]) => (await evaluateAll(VALIDATION_SEEDS.map((s, i) => ({ id: i, params: p, seeds: [s] })))).reduce((a, b) => a + b, 0) / VALIDATION_SEEDS.length;

  for (let gen = 1; gen <= generations; gen++) {
    const t0 = Date.now();
    const seeds = Array.from({ length: EPISODES }, () => Math.floor(rand() * 800_000));
    const noise = Array.from({ length: POP_PAIRS }, () => Float64Array.from({ length: PARAM_COUNT }, gauss));
    const jobs: Job[] = [];
    noise.forEach((eps, k) => {
      jobs.push({ id: 2 * k, params: Array.from(theta, (t, i) => t + SIGMA * eps[i]), seeds });
      jobs.push({ id: 2 * k + 1, params: Array.from(theta, (t, i) => t - SIGMA * eps[i]), seeds });
    });
    const scores = await evaluateAll(jobs);
    // Centered-rank fitness shaping.
    const order = scores.map((s, i) => [s, i] as const).sort((a, b) => a[0] - b[0]);
    const shaped = new Array(scores.length);
    order.forEach(([, i], rank) => { shaped[i] = rank / (scores.length - 1) - 0.5; });
    const grad = new Float64Array(PARAM_COUNT);
    noise.forEach((eps, k) => {
      const w = shaped[2 * k] - shaped[2 * k + 1];
      for (let i = 0; i < PARAM_COUNT; i++) grad[i] += w * eps[i];
    });
    for (let i = 0; i < PARAM_COUNT; i++) {
      const g = grad[i] / (2 * POP_PAIRS * SIGMA) - 0.005 * theta[i]; // ascent + a little weight decay
      m[i] = 0.9 * m[i] + 0.1 * g;
      v[i] = 0.999 * v[i] + 0.001 * g * g;
      theta[i] += LR * (m[i] / (1 - 0.9 ** gen)) / (Math.sqrt(v[i] / (1 - 0.999 ** gen)) + 1e-8);
    }
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
    // Collapse guard: if every candidate scores the same, the outputs have saturated
    // (usually "stand still"). Go back to the best validated network with a smaller step.
    if (Math.max(...scores) - Math.min(...scores) < 1e-3) {
      theta.set(bestTheta); m.fill(0); v.fill(0); LR = Math.max(0.003, LR * 0.6);
      console.log(`gen ${gen} collapsed; back to best, lr ${LR.toFixed(4)}`);
      continue;
    }
    let line = `gen ${gen} mean ${mean.toFixed(3)} max ${Math.max(...scores).toFixed(3)} ${((Date.now() - t0) / 1000).toFixed(1)}s`;
    if (gen % 10 === 0 || gen === generations) {
      const val = await validate(Array.from(theta));
      line += ` | validation ${val.toFixed(3)}`;
      if (val > best) {
        best = val;
        bestTheta = Float64Array.from(theta);
        writeFileSync(OUT, JSON.stringify({ note: 'movement network trained by evolution strategies (scripts/train-policy.ts)', generation: gen, validation: val, params: Array.from(theta, (x) => Math.round(x * 1e5) / 1e5) }));
        line += ' saved';
      }
    }
    console.log(line);
  }
  await Promise.all(workers.map((w) => w.terminate()));
}

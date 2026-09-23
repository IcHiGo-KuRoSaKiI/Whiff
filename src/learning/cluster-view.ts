/**
 * Tab 2 — "Let it figure it out": unsupervised competitive learning.
 * The neurons only see bare patterns. Hidden shape IDs exist solely for the
 * reveal, live grading, and the three honest use-case demonstrations.
 */
import {
  createPrototypes, compete, learnCompetitive, revealedStream, unlabelledStream, carving, HIDDEN_SHAPES,
  anomalyThreshold, assignPileName, nearestDistance, scorePileNames,
  type CompetitiveStep, type Prototypes,
} from './competitive';
import { fitProjection, project } from './projection';
import { mountDrawTest, miniGrid } from './draw-test';
import { refreshSelects } from '../select-control';

/** One colour per neuron, used on the tiles, maps, and win table. */
export const NEURON_COLORS = ['#3f7a34', '#b4622d', '#2f6f96', '#8a4f9e', '#a8841c'];
const SHAPE_MARKS = ['triangle', 'square', 'diamond'] as const;
const STARTS = [3, 4, 5, 6, 7, 8, 9, 10];
const MAX_DOTS = 240;
const NORMAL_SAMPLE_SIZE = 300;
const FRESH_SCORE_SIZE = 300;
const SPEEDS = {
  slow: { arrive: 800, compare: 1300, winner: 900, move: 1000, land: 750, chunk: 620 },
  normal: { arrive: 300, compare: 650, winner: 430, move: 560, land: 340, chunk: 250 },
  fast: { arrive: 65, compare: 110, winner: 80, move: 120, land: 75, chunk: 80 },
} as const;
type Speed = keyof typeof SPEEDS;
type Pt = [number, number];
type Phase = 'arrive' | 'compare' | 'winner' | 'move' | 'land';

// The map's camera angle: fitted once on a fixed sample, then frozen.
const MAP = fitProjection((() => { const next = unlabelledStream(4242); return Array.from({ length: 400 }, () => next()); })());
const W = 520, H = 340;
const bounds = (() => {
  const pts = [...HIDDEN_SHAPES.map((s) => project(MAP, s.pixels)), [0, 0] as Pt];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs) - 0.6, x1: Math.max(...xs) + 0.6, y0: Math.min(...ys) - 0.55, y1: Math.max(...ys) + 0.55 };
})();
const toScreen = ([x, y]: Pt): Pt => [
  18 + ((x - bounds.x0) / (bounds.x1 - bounds.x0)) * (W - 36),
  14 + (1 - (y - bounds.y0) / (bounds.y1 - bounds.y0)) * (H - 28),
];
const markPath = (mark: typeof SHAPE_MARKS[number], x: number, y: number, r: number) =>
  mark === 'triangle' ? `M${x} ${y - r}L${x + r} ${y + r * 0.8}L${x - r} ${y + r * 0.8}Z`
    : mark === 'square' ? `M${x - r * 0.85} ${y - r * 0.85}h${r * 1.7}v${r * 1.7}h${-r * 1.7}Z`
      : `M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z`;

const chapterHead = (i: number, title: string, lede: string) =>
  `<header class="chapter-head"><span class="chapter-num" aria-hidden="true">${i}</span><div><h2>${title}</h2><p>${lede}</p></div></header>`;
const CHAPTERS: [string, string][] = [
  ['un-1', 'No answers'], ['un-2', 'Watch them walk'], ['un-3', 'It can get stuck'], ['un-4', 'Who claims it?'], ['un-5', 'What is it good for?'],
];

const CHECKER = Array.from({ length: 16 }, (_, i) => (Math.floor(i / 4) + i % 4) % 2);
const LONE_CORNER = Array.from({ length: 16 }, (_, i) => (i === 0 ? 1 : 0));
const USE_PRESETS = [
  { name: 'Normal T', pattern: HIDDEN_SHAPES[0].pixels },
  { name: 'Square', pattern: HIDDEN_SHAPES[1].pixels },
  { name: 'Checkerboard', pattern: CHECKER },
  { name: 'Lone corner', pattern: LONE_CORNER },
];

interface Seen { pattern: number[]; hidden: number; owner: number }
interface ActiveStep {
  sample: { pattern: number[]; hidden: number };
  step: CompetitiveStep;
  from: Pt;
  to: Pt;
  dot: Pt;
  phase: Phase;
  u: number;
  committed: boolean;
}
interface SortRun {
  kind: 'steps' | 'chunks';
  remaining: number;
  total: number;
  paused: boolean;
  timer: number;
  raf: number;
  waitStarted: number;
  waitRemaining: number;
  nextAction: (() => void) | null;
  moving: boolean;
}

export function mountCluster(host: HTMLElement) {
  let neurons = 3, startIdx = 0, rate = 0.15;
  let protos!: Prototypes;
  let next!: () => { pattern: number[]; hidden: number };
  let current!: { pattern: number[]; hidden: number };
  let seen: Seen[] = [];
  let trails: Pt[][] = [];
  let reveal = false;
  let speed: Speed = 'normal';
  let active: ActiveStep | null = null;
  let run: SortRun | null = null;
  let anomalyPattern = [...HIDDEN_SHAPES[0].pixels];
  let compressionPattern = [...HIDDEN_SHAPES[0].pixels];
  let pileNames: Array<number | null> = [null, null, null];
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function reset() {
    const seed = STARTS[startIdx];
    protos = createPrototypes(seed, neurons, rate);
    next = revealedStream(seed * 31);
    current = next();
    seen = [];
    trails = protos.weights.map((w) => [project(MAP, w)]);
    active = null;
    pileNames = protos.weights.map(() => null);
  }
  reset();

  host.innerHTML = `
  <nav class="chapter-strip" aria-label="Chapters">${CHAPTERS.map(([id, t], i) => `<a href="#${id}"><b>${i + 1}</b>${t}</a>`).join('')}</nav>
  <section class="chapter" id="un-1">
    ${chapterHead(1, 'No answers this time.', 'Same 4×4 board, but nobody says yes or no. I only give it patterns. Then I let three neurons compete over which one each pattern looks most like.')}
    <div class="cluster-purpose"><strong>No answers, no thumbs. Just a pile of patterns.</strong><span>Its job: sort them into piles of look-alikes without anyone saying what the piles are. Three neurons = three piles.</span></div>
    <section class="bench cluster-bench" aria-label="Unsupervised learning bench">
      <div class="bench-input">
        <h3 id="arrival-title">A new pattern arrives</h3>
        <p>No label. No hint. Just sixteen lights.</p>
        <div class="led-grid static" id="cluster-input" aria-label="Current pattern"></div>
        <p class="seen-count" id="cluster-seen"></p>
      </div>
      <div class="bench-weights">
        <h3>How different?</h3>
        <p>A score of 3 means the same total squared mismatch as three fully wrong lights. Smallest wins.</p>
        <div class="neurons" id="neurons"></div>
      </div>
      <div class="bench-result">
        <h3>Only the winner moves</h3>
        <div class="rule-formula small">Δw = rate × (light − w)</div>
        <label for="cluster-rate">How far the winner moves</label>
        <select id="cluster-rate"><option value=".05">5% · slow drift</option><option value=".15" selected>15% · normal</option><option value=".4">40% · jumpy</option></select>
        <div class="sort-tally" id="sort-tally" aria-label="Patterns won by each neuron"></div>
      </div>
      <div class="auto-dock cluster-auto">
        <div class="auto-head"><h3>Animated sorting</h3><p>Run one slowly so I can point at every choice, or let thirty patterns sort themselves at the speed I pick.</p></div>
        <div class="auto-controls">
          <button class="lesson-primary" id="cluster-trace">Walk me through one</button>
          <button class="lesson-secondary" id="cluster-thirty">Show it 30</button>
          <button class="lesson-secondary" id="cluster-skip">Skip to 150</button>
          <button class="lesson-secondary" id="cluster-pause" disabled>Pause</button>
          <button class="lesson-secondary" id="cluster-stop" disabled>Stop</button>
          <div class="speed" role="group" aria-label="Sorting speed">${(['slow', 'normal', 'fast'] as Speed[]).map((s) => `<button data-cluster-speed="${s}" aria-pressed="${s === speed}">${s[0].toUpperCase() + s.slice(1)}</button>`).join('')}</div>
        </div>
        <p class="auto-status trace-caption" id="cluster-caption" aria-live="polite">Start with one. I will show the pattern, compare all three neurons, pick the closest, and move only that one.</p>
      </div>
    </section>
  </section>

  <section class="chapter" id="un-2">
    <div class="practice-section map-section">
      <div>
        ${chapterHead(2, 'Watch them walk.', 'Every pattern is a small dot, coloured by the neuron that won it. Each big numbered dot is a neuron. Its trail shows how it moved from grey mush toward a pile.')}
        <div class="practice-controls">
          <button class="lesson-primary" id="cluster-one">Show it one</button>
          <button class="lesson-secondary" id="cluster-thirty-map">Show it 30</button>
          <button class="lesson-secondary" id="cluster-skip-map">Skip to 150</button>
          <button class="lesson-quiet" id="cluster-reset">Start over</button>
        </div>
        <p class="map-status" id="map-status" aria-live="polite"></p>
        <button class="lesson-quiet" id="cluster-reveal" aria-pressed="false">Psst, what's actually in the stream?</button>
        <p id="cluster-secret" hidden></p>
        <p class="map-takeaway" id="map-takeaway" hidden><strong>It found the three shapes I hid, and nobody told it they existed.</strong></p>
        <p class="map-caveat">Honest bit: each pattern is really 16 numbers. This map squashes them down to 2 with PCA, fitted once and frozen. Close on the map roughly means similar, not exactly.</p>
      </div>
      <div class="map-wrap"><svg class="cluster-map" id="cluster-map" viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of seen patterns and neurons moving toward them"></svg></div>
    </div>
  </section>

  <section class="chapter" id="un-3">
    <div class="practice-section">
      <div>
        ${chapterHead(3, 'It can get stuck.', 'I picked three neurons because I knew there were three shapes. It did not figure that out. Even with the right number, where the neurons start matters.')}
        <div class="stuck-controls">
          <label for="cluster-count">Neurons</label>
          <select id="cluster-count"><option value="2">2 neurons</option><option value="3" selected>3 neurons</option><option value="5">5 neurons</option></select>
          <button class="lesson-secondary" id="cluster-start">New starting point</button>
          <button class="lesson-primary" id="cluster-150">Feed it 150 now</button>
        </div>
        <div class="diagnosis" id="diagnosis" aria-live="polite"></div>
        <p class="plot-twist"><strong>What I measured.</strong> 150 patterns each, five starting points. 2 neurons merged two shapes every time. 3 neurons came out clean from my default start, but 4 of the other starts had a neuron that died, merged two shapes or split one. 5 neurons always left 2 or 3 dead. Real k-means code fights this by restarting lots of times and keeping the best run.</p>
      </div>
      <div class="teach-side">
        <h3>Who won what. The checker knows the hidden shapes; the neurons do not.</h3>
        <div class="win-table-wrap"><table class="win-table" id="win-table"></table></div>
      </div>
    </div>
  </section>

  <section class="chapter draw-panel" id="un-4"></section>

  <section class="chapter cluster-uses" id="un-5">
    ${chapterHead(5, "What's it good for?", 'Once I have piles of look-alikes, I can flag things that fit no pile, name a whole pile once, or replace a pattern with its pile number.')}
    <div id="use-gate" class="use-gate" aria-live="polite"></div>
    <div id="use-body"></div>
  </section>`;

  const $ = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector('#' + id) as T;
  const drawTest = mountDrawTest($('un-4'), {
    id: 'clu',
    title: '<span class="chapter-num" aria-hidden="true">4</span>Draw something. Who claims it?',
    hint: 'Your drawing gets compared to every neuron. The closest one says "mine". Nothing learns here.',
    evaluate: (p) => {
      const r = compete(protos, p);
      return `<strong style="color:${NEURON_COLORS[r.winner]}">Neuron ${r.winner + 1} says "mine"</strong>
        <span class="claim">${miniGrid(protos.weights[r.winner], 'bright', 'big')}</span>
        <small>Distance to each: ${r.distances.map((d, k) => `${k === r.winner ? '<b>' : ''}N${k + 1} ${d.toFixed(2)}${k === r.winner ? '</b>' : ''}`).join(' · ')}. Smaller is closer.</small>`;
    },
  });

  const winsOf = () => protos.weights.map((_, k) => seen.filter((s) => s.owner === k).length);
  const visualWeights = () => {
    if (!active || active.phase !== 'move') return protos.weights;
    return active.step.before.weights.map((w, k) => k === active!.step.winner
      ? w.map((v, i) => v + (active!.step.after.weights[k][i] - v) * active!.u)
      : w);
  };
  const lightsOff = (distance: number) => `${distance.toFixed(1)} light${Math.abs(distance - 1) < 0.05 ? '' : 's'} off`;

  function drawBench() {
    const sample = active?.sample ?? current;
    $('cluster-input').innerHTML = sample.pattern.map((v) => `<span class="led ${v ? 'on' : ''}"><span></span></span>`).join('');
    const result = active?.step ?? learnCompetitive(protos, sample.pattern);
    const visible = active && active.phase !== 'arrive';
    const wins = winsOf();
    const weights = visualWeights();
    const peak = Math.max(0.001, ...result.distances);
    $('neurons').style.gridTemplateColumns = `repeat(${neurons},minmax(0,1fr))`;
    $('neurons').innerHTML = weights.map((w, k) => {
      const winner = active && active.phase !== 'arrive' && active.phase !== 'compare' && k === result.winner;
      const moving = active?.phase === 'move' && k === result.winner;
      return `<div class="neuron ${winner ? 'winner' : ''} ${moving ? 'moving' : ''}" style="--nc:${NEURON_COLORS[k]}">
        ${miniGrid(w, 'bright', neurons > 3 ? '' : 'big')}<span><i class="neuron-dot"></i>N${k + 1}</span>
        <div class="distance-track" aria-hidden="true"><i style="--d:${visible ? result.distances[k] / peak : 0}"></i></div>
        <output>${visible ? `N${k + 1} is ${lightsOff(result.distances[k])}` : `won ${wins[k]}`}</output></div>`;
    }).join('');
    $('cluster-seen').textContent = seen.length ? `It has sorted ${seen.length} pattern${seen.length === 1 ? '' : 's'} so far.` : 'It has not sorted anything yet.';
    $('sort-tally').innerHTML = wins.map((n, k) => `<span style="--nc:${NEURON_COLORS[k]}"><i class="neuron-dot"></i>N${k + 1}: <b>${n}</b></span>`).join('');
    $('arrival-title').textContent = active?.phase === 'land' ? `Pattern ${seen.length} has a pile` : 'A new pattern arrives';
  }

  function drawMap() {
    const svg = $('cluster-map') as unknown as SVGSVGElement;
    const visible = seen.slice(-MAX_DOTS);
    const dots = visible.map((s) => {
      const [x, y] = toScreen(project(MAP, s.pattern));
      return reveal
        ? `<path class="map-dot" d="${markPath(SHAPE_MARKS[s.hidden], x, y, 5.5)}" fill="${NEURON_COLORS[s.owner]}"/>`
        : `<circle class="map-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.5" fill="${NEURON_COLORS[s.owner]}"/>`;
    }).join('');
    let incoming = '';
    const neuronSvg = protos.weights.map((w, k) => {
      const trail = trails[k].map(toScreen);
      let pos = trail[trail.length - 1] ?? toScreen(project(MAP, w));
      let pull = '';
      if (active && active.phase === 'move' && active.step.winner === k) {
        const a = toScreen(active.from), b = toScreen(active.to), d = toScreen(active.dot);
        pos = [a[0] + (b[0] - a[0]) * active.u, a[1] + (b[1] - a[1]) * active.u];
        pull = `<line class="map-pull" x1="${pos[0].toFixed(1)}" y1="${pos[1].toFixed(1)}" x2="${d[0].toFixed(1)}" y2="${d[1].toFixed(1)}" stroke="${NEURON_COLORS[k]}"/>`;
        incoming = `<circle class="map-incoming" cx="${d[0].toFixed(1)}" cy="${d[1].toFixed(1)}" r="${(12 - 6 * active.u).toFixed(1)}" stroke="${NEURON_COLORS[k]}"/><circle cx="${d[0].toFixed(1)}" cy="${d[1].toFixed(1)}" r="5" fill="${NEURON_COLORS[k]}"/>`;
      }
      const pts = [...trail, pos].map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
      return `<polyline class="map-trail" points="${pts}" stroke="${NEURON_COLORS[k]}"/>${pull}
        <g class="map-neuron" transform="translate(${pos[0].toFixed(1)},${pos[1].toFixed(1)})"><circle r="14" fill="${NEURON_COLORS[k]}"/><text y="4.5" text-anchor="middle">${k + 1}</text></g>`;
    }).join('');
    const labels = reveal ? HIDDEN_SHAPES.map((s, h) => {
      const [x, y] = toScreen(project(MAP, s.pixels));
      return `<g class="map-label"><path d="${markPath(SHAPE_MARKS[h], x - 4, y - 34, 6)}"/><text x="${x + 6}" y="${y - 30}">${s.name}</text></g>`;
    }).join('') : '';
    svg.innerHTML = `<rect class="map-bg" width="${W}" height="${H}" rx="12"/>${dots}${labels}${incoming}${neuronSvg}
      ${seen.length ? '' : `<text class="map-empty" x="${W / 2}" y="${H - 22}" text-anchor="middle">All ${neurons} neurons start in the middle as grey mush.</text>`}`;
  }

  function drawDiagnosis() {
    const c = carving(seen.map((s) => s.owner), seen.map((s) => s.hidden), neurons);
    const names = HIDDEN_SHAPES.map((s) => s.name);
    const peak = Math.max(1, ...c.wins.flat());
    $('win-table').innerHTML = `<thead><tr><th scope="col">Neuron</th>${HIDDEN_SHAPES.map((s) => `<th scope="col">${miniGrid(s.pixels)}<span class="wt-name">${s.name}</span></th>`).join('')}</tr></thead>
      <tbody>${c.wins.map((row, k) => `<tr><th scope="row" style="--nc:${NEURON_COLORS[k]}"><span><i class="neuron-dot"></i>N${k + 1}</span>${miniGrid(protos.weights[k])}</th>${row.map((v) => `<td style="--a:${(v / peak).toFixed(3)};--nc:${NEURON_COLORS[k]}">${v || ''}</td>`).join('')}</tr>`).join('')}</tbody>`;
    const lines: string[] = [];
    if (seen.length < 20) lines.push(`<p>Feed it some patterns, then I will grade how it carved them up.</p>`);
    else {
      const top = (h: number) => c.wins.reduce((best, row, k) => (row[h] > c.wins[best][h] ? k : best), 0);
      c.dead.forEach((k) => lines.push(`<p class="bad"><b>Neuron ${k + 1} is dead.</b> It never won a pattern, so it never moved.</p>`));
      c.merged.forEach((k) => {
        const both = names.filter((_, h) => top(h) === k && c.wins[k][h] > 0);
        lines.push(`<p class="bad"><b>Neuron ${k + 1} merged ${both.join(' and ')}.</b> Its picture is a blurry mix of both.</p>`);
      });
      c.split.forEach((h) => lines.push(`<p class="bad"><b>${names[h]} got split</b> between neurons, so no single neuron owns it.</p>`));
      if (!c.dead.length && !c.merged.length && !c.split.length) lines.push(`<p class="good"><b>Clean carve.</b> Every hidden shape got its own neuron.</p>`);
      lines.push(`<p class="agree">${Math.round(c.agreement * 100)}% of patterns went to their shape's main neuron.</p>`);
    }
    $('diagnosis').innerHTML = lines.join('');
    const settled = seen.length >= 30 && !c.dead.length && !c.merged.length && !c.split.length;
    $('map-takeaway').hidden = !settled;
  }

  function drawStatus() {
    $('map-status').textContent = seen.length ? `${seen.length} patterns in · ${neurons} neurons · starting point ${startIdx + 1}` : `${neurons} neurons · starting point ${startIdx + 1} · nothing fed yet`;
  }

  function readyForUses() {
    if (run || neurons !== 3 || seen.length < 100) return false;
    const c = carving(seen.map((s) => s.owner), seen.map((s) => s.hidden), neurons);
    return !c.dead.length && !c.merged.length && !c.split.length;
  }

  function normalPatterns() {
    const sample = revealedStream(7001);
    return Array.from({ length: NORMAL_SAMPLE_SIZE }, () => sample().pattern);
  }

  function scorePatterns() {
    const sample = revealedStream(8101);
    return Array.from({ length: FRESH_SCORE_SIZE }, () => sample());
  }

  function usePresetButtons(target: 'anomaly' | 'compression') {
    return USE_PRESETS.map((preset, i) => `<button data-${target}-preset="${i}">${miniGrid(preset.pattern)}<span>${preset.name}</span></button>`).join('');
  }

  function drawUseCases() {
    const ready = readyForUses();
    $('use-gate').innerHTML = ready
      ? `<strong>My three piles are ready.</strong><span>Every result below comes from the neurons trained above.</span>`
      : `<strong>These neurons are still grey mush, have the wrong number of piles, or got stuck.</strong><span>Give me a clean set of three trained piles first.</span><button class="lesson-primary" id="use-train">Sort 150 first</button>`;
    if (!ready) { $('use-body').innerHTML = ''; $('use-train').onclick = trainForUses; return; }

    const calibration = normalPatterns();
    const threshold = anomalyThreshold(protos, calibration);
    const calibrationInside = calibration.filter((pattern) => nearestDistance(protos, pattern) <= threshold).length;
    const anomaly = compete(protos, anomalyPattern);
    const nearest = anomaly.distances[anomaly.winner];
    const flagged = nearest > threshold;
    const named = pileNames.every((name) => name !== null);
    const score = scorePileNames(protos, pileNames, scorePatterns());
    const compressed = compete(protos, compressionPattern).winner;
    const rebuild = protos.weights[compressed];
    const wrong = compressionPattern.filter((v, i) => v !== (rebuild[i] >= 0.5 ? 1 : 0)).length;

    $('use-body').innerHTML = `
      <article class="use-demo anomaly-demo">
        <div class="use-copy"><h3>Spot the weirdo</h3><p>If a new pattern is farther from every pile than normal, I flag it for a person to check.</p>
          <p class="use-measure">I measured ${NORMAL_SAMPLE_SIZE} fresh normal patterns. The line is their 95th-percentile nearest distance: <b>${threshold.toFixed(2)}</b>. With ties at the line, ${calibrationInside}/${NORMAL_SAMPLE_SIZE} (${(calibrationInside / NORMAL_SAMPLE_SIZE * 100).toFixed(1)}%) landed on or below it.</p>
          <p class="use-real"><strong>Real uses:</strong> a weird card payment, a faulty part on a factory line, or a login from an odd place. Nobody had to label fraud first.</p></div>
        <div class="use-live">
          <div class="use-presets">${usePresetButtons('anomaly')}</div>
          <div class="anomaly-work"><div class="use-draw" id="anomaly-grid" role="group" aria-label="Draw a pattern to check"></div><div class="anomaly-read"><span>Closest: N${anomaly.winner + 1} · ${nearest.toFixed(2)}</span><span>Flag line: ${threshold.toFixed(2)}</span><strong class="${flagged ? 'flagged' : 'familiar'}">${flagged ? "Doesn't look like anything I've seen. I'd flag it." : `Looks like pile ${anomaly.winner + 1}.`}</strong></div></div>
        </div>
      </article>

      <article class="use-demo naming-demo">
        <div class="use-copy"><h3>Label three, not three hundred</h3><p>I sort first. Then you look at each pile's picture and name it once. I can pass that name to every pattern in the pile.</p>
          <p class="use-real"><strong>Real use:</strong> people cheaply label big piles of photos or documents this way. A person checks a small representative set instead of opening every item.</p></div>
        <div class="use-live"><div class="pile-names">${protos.weights.map((w, k) => `<div class="pile-name" style="--nc:${NEURON_COLORS[k]}"><span><i class="neuron-dot"></i>Pile ${k + 1}</span>${miniGrid(w, 'bright', 'big')}<div role="group" aria-label="Name pile ${k + 1}">${HIDDEN_SHAPES.map((shape, h) => `<button data-pile="${k}" data-name="${h}" aria-pressed="${pileNames[k] === h}">${shape.name}</button>`).join('')}</div></div>`).join('')}</div>
          <p class="naming-score" aria-live="polite">${named ? `<strong>${score.correct}/${score.total} fresh patterns named correctly (${(score.accuracy * 100).toFixed(1)}%).</strong> 3 labels did the work of ${score.total}.` : 'Name all three piles. I will grade them on 300 fresh patterns the neurons have never trained on.'}</p></div>
      </article>

      <article class="use-demo compression-demo">
        <div class="use-copy"><h3>Squash it</h3><p>I can replace sixteen light values with one pile number. To rebuild it, I use that pile's neuron picture.</p>
          <p class="use-real"><strong>Real uses:</strong> GIFs and old games squash millions of colours into a 256-colour palette by clustering like this. Stores sort customers into a handful of groups. News sites group stories about the same event.</p></div>
        <div class="use-live"><div class="use-presets">${usePresetButtons('compression')}</div><div class="compression-flow"><div><span>Original · 16 lights</span>${miniGrid(compressionPattern, undefined, 'big')}</div><b>→</b><div class="stored-pile"><span>Store</span><strong>Pile ${compressed + 1}</strong><small>number ${compressed} of 0–2</small></div><b>→</b><div><span>Rebuild</span>${miniGrid(rebuild, 'bright', 'big')}</div></div><p class="compression-error">The rebuilt picture gets <strong>${wrong} of 16 lights</strong> wrong after brightness is rounded on or off.</p></div>
      </article>`;

    $('anomaly-grid').innerHTML = anomalyPattern.map((v, i) => `<button class="use-cell ${v ? 'on' : ''}" data-anomaly-cell="${i}" aria-label="Light ${i + 1}" aria-pressed="${Boolean(v)}"><span></span></button>`).join('');
    host.querySelectorAll<HTMLButtonElement>('[data-anomaly-cell]').forEach((button) => button.onclick = () => {
      stopRun(false); const i = Number(button.dataset.anomalyCell); anomalyPattern[i] = 1 - anomalyPattern[i]; drawUseCases();
    });
    host.querySelectorAll<HTMLButtonElement>('[data-anomaly-preset]').forEach((button) => button.onclick = () => {
      stopRun(false); anomalyPattern = [...USE_PRESETS[Number(button.dataset.anomalyPreset)].pattern]; drawUseCases();
    });
    host.querySelectorAll<HTMLButtonElement>('[data-compression-preset]').forEach((button) => button.onclick = () => {
      stopRun(false); compressionPattern = [...USE_PRESETS[Number(button.dataset.compressionPreset)].pattern]; drawUseCases();
    });
    host.querySelectorAll<HTMLButtonElement>('[data-pile][data-name]').forEach((button) => button.onclick = () => {
      stopRun(false); pileNames = assignPileName(pileNames, Number(button.dataset.pile), Number(button.dataset.name)); drawUseCases();
    });
  }

  function drawControls() {
    const running = Boolean(run);
    $('cluster-pause').toggleAttribute('disabled', !running);
    $('cluster-stop').toggleAttribute('disabled', !running);
    $('cluster-pause').textContent = run?.paused ? 'Resume' : 'Pause';
    host.querySelectorAll<HTMLButtonElement>('[data-cluster-speed]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.clusterSpeed === speed)));
  }

  function drawAll(includeUses = true) {
    drawBench();
    drawMap();
    drawDiagnosis();
    drawStatus();
    drawControls();
    drawTest.refresh();
    if (includeUses) drawUseCases();
    refreshSelects();
  }

  function caption(text: string) { $('cluster-caption').textContent = text; }

  function stopRun(announce = true) {
    if (!run) return;
    clearTimeout(run.timer);
    cancelAnimationFrame(run.raf);
    if (active?.committed) active = null;
    else active = null;
    run = null;
    if (announce) caption('Stopped. The patterns already sorted stay put.');
    drawAll();
  }

  function wait(ms: number, action: () => void) {
    if (!run) return;
    run.nextAction = action;
    run.waitRemaining = reduced ? 0 : ms;
    run.waitStarted = performance.now();
    run.timer = window.setTimeout(() => { if (run && !run.paused) { run.nextAction = null; action(); } }, run.waitRemaining);
  }

  function commitActive() {
    if (!active || active.committed) return;
    protos = active.step.after;
    trails[active.step.winner].push(active.to);
    seen.push({ pattern: [...active.sample.pattern], hidden: active.sample.hidden, owner: active.step.winner });
    active.committed = true;
    current = next();
    pileNames = protos.weights.map(() => null);
  }

  function animateMove() {
    if (!run || !active) return;
    run.moving = true;
    const duration = reduced ? 0 : SPEEDS[speed].move;
    const started = performance.now() - active.u * duration;
    const frame = (now: number) => {
      if (!run || !active || run.paused) return;
      const raw = duration ? Math.min(1, (now - started) / duration) : 1;
      active.u = 1 - (1 - raw) ** 3;
      drawBench();
      drawMap();
      if (raw < 1) { run.raf = requestAnimationFrame(frame); return; }
      run.moving = false;
      commitActive();
      active.phase = 'land';
      caption(`N${active.step.winner + 1}'s dot lands in pile ${active.step.winner + 1}. ${seen.length} patterns sorted now.`);
      drawAll();
      wait(SPEEDS[speed].land, finishAnimatedStep);
    };
    run.raf = requestAnimationFrame(frame);
  }

  function finishAnimatedStep() {
    if (!run) return;
    active = null;
    run.remaining--;
    if (run.remaining <= 0) { finishRun(); return; }
    beginAnimatedStep();
  }

  function beginAnimatedStep() {
    if (!run) return;
    const step = learnCompetitive(protos, current.pattern);
    active = {
      sample: { pattern: [...current.pattern], hidden: current.hidden }, step,
      from: project(MAP, step.before.weights[step.winner]), to: project(MAP, step.after.weights[step.winner]), dot: project(MAP, current.pattern),
      phase: 'arrive', u: 0, committed: false,
    };
    const done = run.total - run.remaining + 1;
    caption(`Pattern ${done} of ${run.total} arrives. It has no name. First I compare it with every neuron.`);
    drawAll(false);
    wait(SPEEDS[speed].arrive, () => {
      if (!run || !active) return;
      active.phase = 'compare';
      caption(`How different? ${active.step.distances.map((d, k) => `N${k + 1} is ${lightsOff(d)}`).join(' · ')}. Smallest wins.`);
      drawAll(false);
      wait(SPEEDS[speed].compare, () => {
        if (!run || !active) return;
        active.phase = 'winner';
        caption(`N${active.step.winner + 1} is closest, so it wins. The other ${neurons - 1} neurons do not move.`);
        drawAll(false);
        wait(SPEEDS[speed].winner, () => {
          if (!run || !active) return;
          active.phase = 'move';
          caption(`N${active.step.winner + 1} was closest, so only N${active.step.winner + 1} moves, ${Math.round(protos.rate * 100)}% of the way toward it.`);
          drawAll(false);
          animateMove();
        });
      });
    });
  }

  function feedInstant(n: number) {
    for (let i = 0; i < n; i++) {
      const sample = current;
      const step = learnCompetitive(protos, sample.pattern);
      protos = step.after;
      const to = project(MAP, protos.weights[step.winner]);
      trails[step.winner].push(to);
      seen.push({ pattern: [...sample.pattern], hidden: sample.hidden, owner: step.winner });
      current = next();
    }
    pileNames = protos.weights.map(() => null);
  }

  function chunkTick() {
    if (!run) return;
    const n = Math.min(10, run.remaining);
    feedInstant(n);
    run.remaining -= n;
    caption(`Fast-forwarding in visible chunks: ${seen.length} patterns sorted. The neurons and win counts just moved.`);
    drawAll();
    if (run.remaining <= 0) { finishRun(); return; }
    wait(SPEEDS[speed].chunk, chunkTick);
  }

  function finishRun() {
    if (!run) return;
    const kind = run.kind;
    clearTimeout(run.timer);
    cancelAnimationFrame(run.raf);
    run = null;
    active = null;
    caption(kind === 'chunks'
      ? `At ${seen.length} patterns. The fast-forward still used the same closest-wins rule, ten visible patterns at a time.`
      : `Done. ${seen.length} patterns sorted. Each one moved one winner and left every loser alone.`);
    drawAll();
  }

  function startAnimated(count: number) {
    stopRun(false);
    run = { kind: 'steps', remaining: count, total: count, paused: false, timer: 0, raf: 0, waitStarted: 0, waitRemaining: 0, nextAction: null, moving: false };
    drawControls();
    beginAnimatedStep();
  }

  function startSkip() {
    stopRun(false);
    const remaining = Math.max(0, 150 - seen.length);
    if (!remaining) { caption(`Already at ${seen.length} patterns. Start over if you want to watch the first 150 again.`); return; }
    run = { kind: 'chunks', remaining, total: remaining, paused: false, timer: 0, raf: 0, waitStarted: 0, waitRemaining: 0, nextAction: null, moving: false };
    caption(`Skipping from ${seen.length} to 150 in chunks of ten. I will keep the movement visible.`);
    drawControls();
    chunkTick();
  }

  function pauseRun() {
    if (!run) return;
    if (run.paused) {
      run.paused = false;
      caption('Carrying on from the same pattern.');
      drawControls();
      if (run.moving) animateMove();
      else if (run.nextAction) wait(run.waitRemaining, run.nextAction);
      return;
    }
    run.paused = true;
    clearTimeout(run.timer);
    cancelAnimationFrame(run.raf);
    if (!run.moving) run.waitRemaining = Math.max(0, run.waitRemaining - (performance.now() - run.waitStarted));
    caption('Paused. The current pattern and neurons stay exactly where they are.');
    drawControls();
  }

  function restart(message: string) {
    stopRun(false);
    reset();
    caption(message);
    drawAll();
  }

  function trainForUses() {
    stopRun(false);
    neurons = 3;
    startIdx = 0;
    rate = 0.15;
    reset();
    ($('cluster-count') as HTMLSelectElement).value = '3';
    ($('cluster-rate') as HTMLSelectElement).value = '.15';
    caption('Fresh default start. Sorting 150 in visible chunks so the three demos have clean piles.');
    run = { kind: 'chunks', remaining: 150, total: 150, paused: false, timer: 0, raf: 0, waitStarted: 0, waitRemaining: 0, nextAction: null, moving: false };
    drawControls();
    chunkTick();
  }

  $('cluster-trace').onclick = () => startAnimated(1);
  $('cluster-one').onclick = () => startAnimated(1);
  $('cluster-thirty').onclick = () => startAnimated(30);
  $('cluster-thirty-map').onclick = () => startAnimated(30);
  $('cluster-skip').onclick = startSkip;
  $('cluster-skip-map').onclick = startSkip;
  $('cluster-pause').onclick = pauseRun;
  $('cluster-stop').onclick = () => stopRun(true);
  host.querySelectorAll<HTMLButtonElement>('[data-cluster-speed]').forEach((button) => button.onclick = () => {
    speed = button.dataset.clusterSpeed as Speed;
    drawControls();
    caption(`${button.textContent} speed selected. The next stage uses it.`);
  });
  $('cluster-rate').onchange = (e) => {
    stopRun(false);
    rate = Number((e.target as HTMLSelectElement).value);
    protos = { ...protos, rate };
    caption(`The winner will now move ${Math.round(rate * 100)}% toward each pattern.`);
    drawAll();
  };
  $('cluster-count').onchange = (e) => {
    neurons = Number((e.target as HTMLSelectElement).value);
    restart(`Fresh start with ${neurons} neurons, so it can make ${neurons} piles.`);
  };
  $('cluster-start').onclick = () => { startIdx = (startIdx + 1) % STARTS.length; restart('New starting point. Grey mush again, with slightly different brightness.'); };
  $('cluster-reset').onclick = () => restart('Fresh start. Grey mush again.');
  $('cluster-150').onclick = () => {
    stopRun(false);
    feedInstant(150);
    caption(`Fed it 150 now. ${seen.length} patterns are sorted.`);
    drawAll();
  };
  $('cluster-reveal').onclick = () => {
    stopRun(false);
    reveal = !reveal;
    $('cluster-reveal').setAttribute('aria-pressed', String(reveal));
    $('cluster-reveal').textContent = reveal ? 'Hide the answers again' : "Psst, what's actually in the stream?";
    const secret = $('cluster-secret');
    secret.hidden = !reveal;
    secret.innerHTML = `Messy copies of these three, with 1 or 2 lights flipped: ${HIDDEN_SHAPES.map((s, h) => `<span class="inline-shape"><svg viewBox="-8 -8 16 16" width="14" height="14" aria-hidden="true"><path d="${markPath(SHAPE_MARKS[h], 0, 0, 6)}"/></svg>${miniGrid(s.pixels)} ${s.name}</span>`).join(' ')}. The marker shape is the hidden answer. Its colour is the neuron that grabbed it. One colour per shape means the sorting worked. The neurons never see these names.`;
    drawMap();
  };

  // Stop synchronously when another teacher tab is clicked; the observer below
  // also covers keyboard-driven tab changes and any programmatic switch.
  document.addEventListener('click', (event) => {
    const tab = (event.target as Element | null)?.closest<HTMLElement>('[role="tab"]');
    if (tab && tab.getAttribute('aria-controls') !== host.id) stopRun(false);
  }, true);

  // lesson.ts hides this panel instead of unmounting it. Stop timers as soon as that happens.
  const hiddenObserver = new MutationObserver(() => { if (host.hidden) stopRun(false); });
  hiddenObserver.observe(host, { attributes: true, attributeFilter: ['hidden'] });

  drawAll();
  Object.assign(window, {
    clusterLab: {
      snapshot: () => ({
        protos: structuredClone(protos), neurons, start: STARTS[startIdx], seen: seen.length, wins: winsOf(), current: [...current.pattern], speed,
        carving: carving(seen.map((s) => s.owner), seen.map((s) => s.hidden), neurons), drawing: drawTest.pattern(), readyForUses: readyForUses(),
      }),
    },
  });
}

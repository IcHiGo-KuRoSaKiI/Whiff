/**
 * Tab 2 — "Let it figure it out": unsupervised competitive learning, told
 * in four short chapters. The neurons only ever see bare patterns. The
 * hidden shape behind each pattern is kept on the side purely so the page
 * can draw the "psst" reveal and grade the carving honestly.
 */
import { createPrototypes, compete, learnCompetitive, revealedStream, unlabelledStream, carving, HIDDEN_SHAPES, type Prototypes } from './competitive';
import { fitProjection, project } from './projection';
import { mountDrawTest, miniGrid } from './draw-test';
import { refreshSelects } from '../select-control';

/** One colour per neuron, used on the tiles, the map and the win table. */
export const NEURON_COLORS = ['#3f7a34', '#b4622d', '#2f6f96', '#8a4f9e', '#a8841c'];
const SHAPE_MARKS = ['triangle', 'square', 'diamond'] as const;
const STARTS = [3, 4, 5, 6, 7, 8, 9, 10];
const MAX_DOTS = 240;

// The map's camera angle: fitted once on a fixed sample, then frozen.
const MAP = fitProjection((() => { const next = unlabelledStream(4242); return Array.from({ length: 400 }, () => next()); })());
const W = 520, H = 340;
const bounds = (() => {
  const pts = [...HIDDEN_SHAPES.map((s) => project(MAP, s.pixels)), [0, 0]];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs) - 0.6, x1: Math.max(...xs) + 0.6, y0: Math.min(...ys) - 0.55, y1: Math.max(...ys) + 0.55 };
})();
type Pt = [number, number];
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
const CHAPTERS: [string, string][] = [['un-1', 'No answers'], ['un-2', 'Watch them walk'], ['un-3', 'It can get stuck'], ['un-4', 'Who claims it?']];

interface Seen { pattern: number[]; hidden: number; owner: number }
interface Move { k: number; from: Pt; to: Pt; dot: Pt }

export function mountCluster(host: HTMLElement) {
  let neurons = 3, startIdx = 0, rate = 0.15;
  let protos!: Prototypes;
  let next!: () => { pattern: number[]; hidden: number };
  let current!: { pattern: number[]; hidden: number };
  let seen: Seen[] = [];
  let trails: Pt[][] = [];
  // The learning state is always up to date; the map replays a queue of
  // moves so you can watch them. These track how much of it is on screen.
  let shownSeen = 0;
  let hiddenTail: number[] = [];
  let queue: Move[] = [];
  let tween: (Move & { u: number }) | null = null;
  let playing = false;
  let phase = 0;
  let reveal = false;
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function reset() {
    const seed = STARTS[startIdx];
    protos = createPrototypes(seed, neurons, rate);
    next = revealedStream(seed * 31);
    current = next();
    seen = [];
    trails = protos.weights.map((w) => [project(MAP, w)]);
    shownSeen = 0;
    hiddenTail = protos.weights.map(() => 0);
    queue = [];
    tween = null;
    playing = false;
    phase = 0;
  }
  reset();

  host.innerHTML = `
  <nav class="chapter-strip" aria-label="Chapters">${CHAPTERS.map(([id, t], i) => `<a href="#${id}"><b>${i + 1}</b>${t}</a>`).join('')}</nav>
  <section class="chapter" id="un-1">
    ${chapterHead(1, 'No answers this time.', 'Same 4×4 board, but nobody says yes or no. Patterns just stream in, and the neurons fight over each one. A neuron is sixteen numbers, one per light, drawn as brightness. They all start as grey mush.')}
    <section class="bench cluster-bench" aria-label="Unsupervised learning bench">
      <div class="bench-input">
        <h3>Here's a pattern</h3>
        <p>A messy pattern. No label, no hint.</p>
        <div class="led-grid static" id="cluster-input" aria-label="Current pattern"></div>
        <p class="seen-count" id="cluster-seen"></p>
      </div>
      <div class="bench-weights">
        <h3>The neurons fight over it</h3>
        <p>Whoever's closest to the pattern wins it. Closest = smallest total of (light − brightness)² over all sixteen spots.</p>
        <div class="neurons" id="neurons"></div>
      </div>
      <div class="bench-result">
        <h3>Winner moves closer</h3>
        <div class="rule-formula small">Δw = rate × (light − w)</div>
        <p>Only the winner learns. It slides part of the way toward the pattern. Losers don't move at all.</p>
        <label for="cluster-rate">How far the winner slides</label>
        <select id="cluster-rate"><option value=".05">5% · slow drift</option><option value=".15" selected>15% · normal</option><option value=".4">40% · jumpy</option></select>
        <button class="lesson-primary" id="cluster-trace">Walk me through one</button>
        <p class="trace-caption" id="cluster-caption" aria-live="polite">Hit this to see one pattern, step by step.</p>
      </div>
    </section>
  </section>

  <section class="chapter" id="un-2">
    <div class="practice-section map-section">
      <div>
        ${chapterHead(2, 'Watch them walk.', 'Every pattern it has seen is a dot, coloured by the neuron that won it. Each neuron is a big numbered dot with a trail of where it has been. Feed it and watch the grey mush walk out to the groups.')}
        <div class="practice-controls">
          <button class="lesson-primary" id="cluster-one">Show it one</button>
          <button class="lesson-secondary" id="cluster-thirty">Show it 30</button>
          <button class="lesson-quiet" id="cluster-reset">Start over</button>
        </div>
        <p class="map-status" id="map-status" aria-live="polite"></p>
        <button class="lesson-quiet" id="cluster-reveal" aria-pressed="false">Psst, what's actually in the stream?</button>
        <p id="cluster-secret" hidden></p>
        <p class="map-caveat">Honest bit: each pattern is really 16 numbers. This map squashes them down to 2 (PCA, fitted once and frozen) so you can see them. Close on the map roughly means similar, not exactly.</p>
      </div>
      <div class="map-wrap"><svg class="cluster-map" id="cluster-map" viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of seen patterns and the neurons moving toward them"></svg></div>
    </div>
  </section>

  <section class="chapter" id="un-3">
    <div class="practice-section">
      <div>
        ${chapterHead(3, 'It can get stuck.', 'I picked three neurons because I knew there were three shapes. It didn’t figure that out. And even with the right number, where the neurons start matters. Try it.')}
        <div class="stuck-controls">
          <label for="cluster-count">Neurons</label>
          <select id="cluster-count"><option value="2">2 neurons</option><option value="3" selected>3 neurons</option><option value="5">5 neurons</option></select>
          <button class="lesson-secondary" id="cluster-start">New starting point</button>
          <button class="lesson-primary" id="cluster-150">Feed it 150</button>
        </div>
        <div class="diagnosis" id="diagnosis" aria-live="polite"></div>
        <p class="plot-twist"><strong>What I measured.</strong> 150 patterns each, five starting points. 2 neurons merged two shapes every time. 3 neurons came out clean from my default start, but 4 of the other starts had a neuron that died, merged two shapes or split one. 5 neurons always left 2 or 3 dead. Real k-means code fights this by restarting lots of times and keeping the best run.</p>
      </div>
      <div class="teach-side">
        <h3>Who won what. The checker knows the hidden shapes; the neurons don't.</h3>
        <div class="win-table-wrap"><table class="win-table" id="win-table"></table></div>
      </div>
    </div>
  </section>
  <section class="chapter draw-panel" id="un-4"></section>`;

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

  function drawBench(highlight: 'compare' | 'win' | null = null) {
    $('cluster-input').innerHTML = current.pattern.map((v) => `<span class="led ${v ? 'on' : ''}"><span></span></span>`).join('');
    const r = compete(protos, current.pattern);
    const wins = winsOf();
    $('neurons').style.gridTemplateColumns = `repeat(${neurons},minmax(0,1fr))`;
    $('neurons').innerHTML = protos.weights.map((w, k) => `<div class="neuron ${highlight === 'win' && k === r.winner ? 'winner' : ''}" style="--nc:${NEURON_COLORS[k]}">
      ${miniGrid(w, 'bright', neurons > 3 ? '' : 'big')}<span><i class="neuron-dot"></i>N${k + 1}</span><output>${highlight ? `distance ${r.distances[k].toFixed(2)}` : `won ${wins[k]}`}</output></div>`).join('');
    $('cluster-seen').textContent = seen.length ? `It's seen ${seen.length} pattern${seen.length === 1 ? '' : 's'} so far.` : "It hasn't seen anything yet.";
  }

  function drawMap() {
    const svg = $('cluster-map');
    const visible = seen.slice(0, shownSeen).slice(-MAX_DOTS);
    const dots = visible.map((s) => {
      const [x, y] = toScreen(project(MAP, s.pattern));
      return reveal
        ? `<path class="map-dot" d="${markPath(SHAPE_MARKS[s.hidden], x, y, 5.5)}" fill="${NEURON_COLORS[s.owner]}"/>`
        : `<circle class="map-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.5" fill="${NEURON_COLORS[s.owner]}"/>`;
    }).join('');
    let incoming = '';
    const neuronSvg = protos.weights.map((_, k) => {
      const trail = trails[k].slice(0, trails[k].length - hiddenTail[k]).map(toScreen);
      let pos = trail[trail.length - 1];
      let pull = '';
      if (tween && tween.k === k) {
        const a = toScreen(tween.from), b = toScreen(tween.to), d = toScreen(tween.dot);
        pos = [a[0] + (b[0] - a[0]) * tween.u, a[1] + (b[1] - a[1]) * tween.u];
        pull = `<line class="map-pull" x1="${pos[0].toFixed(1)}" y1="${pos[1].toFixed(1)}" x2="${d[0].toFixed(1)}" y2="${d[1].toFixed(1)}" stroke="${NEURON_COLORS[k]}"/>`;
        incoming = `<circle class="map-incoming" cx="${d[0].toFixed(1)}" cy="${d[1].toFixed(1)}" r="${(12 - 6 * tween.u).toFixed(1)}" stroke="${NEURON_COLORS[k]}"/><circle cx="${d[0].toFixed(1)}" cy="${d[1].toFixed(1)}" r="5" fill="${NEURON_COLORS[k]}"/>`;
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
      ${shownSeen ? '' : `<text class="map-empty" x="${W / 2}" y="${H - 22}" text-anchor="middle">All ${neurons} neurons start in the middle as grey mush. Hit "Show it 30".</text>`}`;
  }

  function drawDiagnosis() {
    const c = carving(seen.map((s) => s.owner), seen.map((s) => s.hidden), neurons);
    const names = HIDDEN_SHAPES.map((s) => s.name);
    const peak = Math.max(1, ...c.wins.flat());
    $('win-table').innerHTML = `<thead><tr><th scope="col">Neuron</th>${HIDDEN_SHAPES.map((s) => `<th scope="col">${miniGrid(s.pixels)}<span class="wt-name">${s.name}</span></th>`).join('')}</tr></thead>
      <tbody>${c.wins.map((row, k) => `<tr><th scope="row" style="--nc:${NEURON_COLORS[k]}"><span><i class="neuron-dot"></i>N${k + 1}</span>${miniGrid(protos.weights[k])}</th>${row.map((v) => `<td style="--a:${(v / peak).toFixed(3)};--nc:${NEURON_COLORS[k]}">${v || ''}</td>`).join('')}</tr>`).join('')}</tbody>`;
    const lines: string[] = [];
    if (seen.length < 20) lines.push(`<p>Feed it some patterns (at least 20), then I'll grade how it carved them up.</p>`);
    else {
      const top = (h: number) => c.wins.reduce((best, row, k) => (row[h] > c.wins[best][h] ? k : best), 0);
      c.dead.forEach((k) => lines.push(`<p class="bad"><b>Neuron ${k + 1} is dead.</b> It never won a single pattern, so it never moved. Still grey mush.</p>`));
      c.merged.forEach((k) => {
        const both = names.filter((_, h) => top(h) === k && c.wins[k][h] > 0);
        lines.push(`<p class="bad"><b>Neuron ${k + 1} merged ${both.join(' and ')}.</b> It thinks they're one group, so its picture is a blurry mix of both.</p>`);
      });
      c.split.forEach((h) => lines.push(`<p class="bad"><b>${names[h]} got split</b> between neurons, so no single neuron really owns it.</p>`));
      if (!c.dead.length && !c.merged.length && !c.split.length) lines.push(`<p class="good"><b>Clean carve.</b> Every hidden shape got its own neuron.</p>`);
      lines.push(`<p class="agree">${Math.round(c.agreement * 100)}% of patterns went to their shape's main neuron.</p>`);
    }
    $('diagnosis').innerHTML = lines.join('');
  }

  function drawStatus() {
    $('map-status').textContent = seen.length ? `${seen.length} patterns in · ${neurons} neurons · starting point ${startIdx + 1}` : `${neurons} neurons · starting point ${startIdx + 1} · nothing fed yet`;
  }

  function draw(highlight: 'compare' | 'win' | null = null) {
    drawBench(highlight);
    drawMap();
    drawDiagnosis();
    drawStatus();
    drawTest.refresh();
    refreshSelects();
  }

  /** One real learning step. The state changes right away; the map catches up. */
  function step(): Move {
    const r = learnCompetitive(protos, current.pattern);
    const from = trails[r.winner][trails[r.winner].length - 1];
    protos = r.after;
    const to = project(MAP, protos.weights[r.winner]);
    trails[r.winner].push(to);
    seen.push({ pattern: current.pattern, hidden: current.hidden, owner: r.winner });
    const dot = project(MAP, current.pattern);
    current = next();
    return { k: r.winner, from, to, dot };
  }

  function settle() {
    queue = [];
    tween = null;
    playing = false;
    shownSeen = seen.length;
    hiddenTail = hiddenTail.map(() => 0);
  }

  function play(msEach: number) {
    if (playing) return;
    playing = true;
    let t0 = performance.now();
    const frame = (now: number) => {
      if (!playing) return;
      const m = queue[0];
      if (!m) { tween = null; playing = false; draw(); return; }
      const u = Math.min(1, (now - t0) / msEach);
      tween = { ...m, u: u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2 };
      drawMap();
      if (u >= 1) {
        queue.shift();
        shownSeen++;
        hiddenTail[m.k]--;
        tween = null;
        t0 = now;
        drawStatus();
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  function feed(n: number, msEach: number) {
    phase = 0;
    $('cluster-trace').textContent = 'Walk me through one';
    const moves = Array.from({ length: n }, () => step());
    if (reduced || msEach === 0) {
      settle();
      draw();
    } else {
      moves.forEach((m) => hiddenTail[m.k]++);
      queue.push(...moves);
      drawBench();
      drawDiagnosis();
      drawTest.refresh();
      play(msEach);
    }
    return moves;
  }

  $('cluster-trace').onclick = () => {
    phase++;
    const r = compete(protos, current.pattern);
    if (phase === 1) {
      draw('compare');
      $('cluster-caption').textContent = `1. Compare the pattern to every neuron: add up (light − brightness)² over all sixteen spots. ${r.distances.map((d, k) => `N${k + 1}: ${d.toFixed(2)}`).join(', ')}.`;
      $('cluster-trace').textContent = 'Next: pick the winner';
    } else if (phase === 2) {
      draw('win');
      $('cluster-caption').textContent = `2. Neuron ${r.winner + 1} is closest, so it wins. The others sit this one out.`;
      $('cluster-trace').textContent = 'Next: move the winner';
    } else {
      const [m] = feed(1, 700);
      $('cluster-caption').textContent = `3. Neuron ${m.k + 1} slid ${Math.round(protos.rate * 100)}% of the way toward that pattern (watch it move on the map in chapter 2). That's the whole algorithm. New pattern loaded.`;
    }
  };
  $('cluster-one').onclick = () => {
    const [m] = feed(1, 700);
    $('cluster-caption').textContent = `Neuron ${m.k + 1} won that one and slid toward it. New pattern loaded.`;
  };
  $('cluster-thirty').onclick = () => { feed(30, 120); $('cluster-caption').textContent = 'Fed it 30 more. Watch them walk on the map.'; };
  $('cluster-150').onclick = () => { feed(150, 0); $('cluster-caption').textContent = 'Fed it 150 in one go.'; };
  $('cluster-rate').onchange = (e) => { rate = Number((e.target as HTMLSelectElement).value); protos = { ...protos, rate }; };
  const restart = (caption: string) => { reset(); draw(); $('cluster-caption').textContent = caption; };
  $('cluster-count').onchange = (e) => { neurons = Number((e.target as HTMLSelectElement).value); restart(`Fresh start with ${neurons} neurons.`); };
  $('cluster-start').onclick = () => { startIdx = (startIdx + 1) % STARTS.length; restart('New starting point. Grey mush again, slightly different grey.'); };
  $('cluster-reset').onclick = () => restart('Fresh start. Grey mush again.');
  $('cluster-reveal').onclick = () => {
    reveal = !reveal;
    $('cluster-reveal').setAttribute('aria-pressed', String(reveal));
    $('cluster-reveal').textContent = reveal ? 'Hide the answers again' : "Psst, what's actually in the stream?";
    const secret = $('cluster-secret');
    secret.hidden = !reveal;
    secret.innerHTML = `Messy copies of these three, with 1 or 2 lights flipped: ${HIDDEN_SHAPES.map((s, h) => `<span class="inline-shape"><svg viewBox="-8 -8 16 16" width="14" height="14" aria-hidden="true"><path d="${markPath(SHAPE_MARKS[h], 0, 0, 6)}"/></svg>${miniGrid(s.pixels)} ${s.name}</span>`).join(' ')}. On the map now, the marker shape is the real answer and the colour is the neuron that grabbed it. One colour per shape = it got it right. The neurons never see these names.`;
    drawMap();
  };

  draw();
  Object.assign(window, {
    clusterLab: {
      snapshot: () => ({
        protos: structuredClone(protos), neurons, start: STARTS[startIdx], seen: seen.length, shown: shownSeen, wins: winsOf(), current: [...current.pattern],
        carving: carving(seen.map((s) => s.owner), seen.map((s) => s.hidden), neurons), drawing: drawTest.pattern(),
      }),
    },
  });
}

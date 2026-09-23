/** Tab 2 — "Let it figure it out": unsupervised competitive learning. */
import { createPrototypes, compete, learnCompetitive, unlabelledStream, HIDDEN_SHAPES, type Prototypes, type CompetitiveStep } from './competitive';
import { mountDrawTest, miniGrid } from './draw-test';
import { refreshSelects } from '../select-control';

const SEED = 3;

export function mountCluster(host: HTMLElement) {
  let protos: Prototypes = createPrototypes(SEED);
  let next = unlabelledStream(SEED * 31);
  let current = next();
  let seen = 0;
  let wins = [0, 0, 0];
  let phase = 0;
  let last: CompetitiveStep | null = null;

  host.innerHTML = `
  <section class="bench cluster-bench" aria-label="Unsupervised learning bench">
    <div class="bench-input">
      <h2>Here's a pattern</h2>
      <p>No answer this time. No yes, no no. Just a messy pattern on the same 4×4 board.</p>
      <div class="led-grid static" id="cluster-input" aria-label="Current pattern"></div>
      <p class="seen-count" id="cluster-seen"></p>
    </div>
    <div class="bench-weights">
      <h2>Three neurons fight over it</h2>
      <p>Each neuron is sixteen numbers, one per light, drawn as brightness. They all start as grey mush. Whoever's closest to the pattern wins it.</p>
      <div class="neurons" id="neurons"></div>
    </div>
    <div class="bench-result">
      <h2>Winner moves closer</h2>
      <div class="rule-formula small">Δw = rate × (light − w)</div>
      <p>Only the winner learns. It slides a bit toward the pattern. Losers don't move at all.</p>
      <label for="cluster-rate">Learning rate</label>
      <select id="cluster-rate"><option value=".05">0.05 · slow drift</option><option value=".15" selected>0.15 · normal</option><option value=".4">0.40 · jumpy</option></select>
      <button class="lesson-primary" id="cluster-trace">Walk me through one</button>
      <p class="trace-caption" id="cluster-caption" aria-live="polite">Hit this to see one pattern, step by step.</p>
      <div class="practice-controls tight">
        <button class="lesson-secondary" id="cluster-one">Show it one</button>
        <button class="lesson-secondary" id="cluster-thirty">Show it 30</button>
      </div>
      <button class="lesson-quiet" id="cluster-reset">Start over</button>
    </div>
  </section>
  <section class="practice-section">
    <div>
      <h2>Nobody told it anything.</h2>
      <p>Keep feeding it patterns and each neuron ends up owning one kind of pattern. That's unsupervised learning: finding groups in data with zero labels.</p>
      <p>But real talk, it found <em>groups</em>, not names. It has no clue neuron 2 is "the Square one", it just knows those patterns look alike. And I picked three neurons, it didn't figure out there were three groups.</p>
      <button class="lesson-quiet" id="cluster-reveal">Psst, what's actually in the stream?</button>
      <p id="cluster-secret" hidden></p>
    </div>
    <div class="teach-side"><h3>Who won what so far</h3><div class="win-bars" id="win-bars"></div></div>
  </section>
  <section class="draw-panel" id="cluster-draw"></section>`;

  const $ = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector('#' + id) as T;
  const drawTest = mountDrawTest($('cluster-draw'), {
    id: 'clu',
    title: 'Draw something. Who claims it?',
    hint: 'Your drawing gets compared to all three neurons. Closest one says "mine". Nothing learns here.',
    evaluate: (p) => {
      const r = compete(protos, p);
      return `<strong>Neuron ${r.winner + 1} says "mine"</strong>
        <span class="claim">${miniGrid(protos.weights[r.winner], 'bright', 'big')}</span>
        <small>Distance to each: ${r.distances.map((d, k) => `${k === r.winner ? '<b>' : ''}N${k + 1} ${d.toFixed(2)}${k === r.winner ? '</b>' : ''}`).join(' · ')}. Smaller is closer.</small>`;
    },
  });

  function draw(highlight: 'compare' | 'win' | null = null) {
    $('cluster-input').innerHTML = current.map((v) => `<span class="led ${v ? 'on' : ''}"><span></span></span>`).join('');
    const r = compete(protos, current);
    $('neurons').innerHTML = protos.weights.map((w, k) => `<div class="neuron ${highlight === 'win' && k === r.winner ? 'winner' : ''} ${highlight ? 'show-dist' : ''}">
      ${miniGrid(w, 'bright', 'big')}<span>Neuron ${k + 1}</span><output>${highlight ? `distance ${r.distances[k].toFixed(2)}` : `won ${wins[k]}`}</output></div>`).join('');
    $('cluster-seen').textContent = seen ? `It's seen ${seen} pattern${seen === 1 ? '' : 's'} so far.` : "It hasn't seen anything yet.";
    const peak = Math.max(1, ...wins);
    $('win-bars').innerHTML = wins.map((w, k) => `<div><span>N${k + 1}</span>${miniGrid(protos.weights[k], 'bright')}<i style="--w:${(w / peak).toFixed(3)}"></i><b>${w}</b></div>`).join('');
    drawTest.refresh();
    refreshSelects();
  }

  function feed(n: number) {
    for (let i = 0; i < n; i++) {
      last = learnCompetitive(protos, current);
      protos = last.after;
      wins[last.winner]++;
      seen++;
      current = next();
    }
    phase = 0;
    $('cluster-trace').textContent = 'Walk me through one';
    $('cluster-caption').textContent = n === 1 && last ? `Neuron ${last.winner + 1} won that one and moved toward it. Here's the next pattern.` : `Fed it ${n} more. Watch the neurons sharpen up.`;
    draw();
  }

  $('cluster-trace').onclick = () => {
    phase++;
    const r = compete(protos, current);
    if (phase === 1) {
      draw('compare');
      $('cluster-caption').textContent = `1. Compare the pattern to every neuron: add up (light − brightness)² over all sixteen spots. ${r.distances.map((d, k) => `N${k + 1}: ${d.toFixed(2)}`).join(', ')}.`;
      $('cluster-trace').textContent = 'Next: pick the winner';
    } else if (phase === 2) {
      draw('win');
      $('cluster-caption').textContent = `2. Neuron ${r.winner + 1} is closest, so it wins. The other two sit this one out.`;
      $('cluster-trace').textContent = 'Next: move the winner';
    } else {
      feed(1);
      $('cluster-caption').textContent = `3. Neuron ${last!.winner + 1} slid ${Math.round(protos.rate * 100)}% of the way toward that pattern. That's the whole algorithm. New pattern loaded.`;
    }
  };
  $('cluster-one').onclick = () => feed(1);
  $('cluster-thirty').onclick = () => feed(30);
  $('cluster-rate').onchange = (e) => { protos = { ...protos, rate: Number((e.target as HTMLSelectElement).value) }; };
  $('cluster-reset').onclick = () => {
    protos = createPrototypes(SEED, 3, Number($<HTMLSelectElement>('cluster-rate').value));
    next = unlabelledStream(SEED * 31);
    current = next();
    seen = 0;
    wins = [0, 0, 0];
    phase = 0;
    last = null;
    $('cluster-trace').textContent = 'Walk me through one';
    $('cluster-caption').textContent = 'Fresh start. Grey mush again.';
    draw();
  };
  $('cluster-reveal').onclick = () => {
    const secret = $('cluster-secret');
    secret.hidden = !secret.hidden;
    secret.innerHTML = `Messy copies of these three, with 1 or 2 lights flipped at random: ${HIDDEN_SHAPES.map((s) => `<span class="inline-shape">${miniGrid(s.pixels)} ${s.name}</span>`).join(' ')}. The page never passes these names to the neurons.`;
  };

  draw();
  Object.assign(window, { clusterLab: { snapshot: () => ({ protos: structuredClone(protos), seen, wins: [...wins], current: [...current], drawing: drawTest.pattern() }) } });
}

/**
 * Tab 1 — "Tell it the answer". One knob board in whole notches:
 *   1. the machine: draw, turn knobs, teach it by hand, or auto-tune a shape pair
 *   2. slide the L and watch one board fail
 *   3. why it can't (four patterns)
 *   4. fix it by stacking boards
 *   5. from 16 lights to a photo of a cat (CNNs, in one small demo)
 */
import { predict, learn, trainEpoch, trainUntilConverged, type Perceptron, type Example } from './perceptron';
import { SIZE, PATTERN_COUNT, scoreDecisions, linearDecisions, anyLTruthAll, isAnyL, slideSet, L_SPOTS, J_SPOTS, PROOF, makeRng, shapeById, type ShapeId } from './shapes';
import { trainStack, stackDecisions, stackVotes, type Stack } from './stack';
import { mountDrawTest, miniGrid, countGrid } from './draw-test';
import { renderScoreLine, scoreLineKey, type Dot } from './score-line';
import {
  createNotchBoard, PAIRS, pairById, pairSet, autoTunePlan, nameOf, article, hasExtras, slideFilter, FILTER_FIRES_AT, L_FILTER,
  type PairId, type TunePlan, type Extras,
} from './notch';

/** Signed whole number: +2, 0, −3. */
const sg = (v: number) => (v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : '0');
const n = (v: number) => v.toLocaleString('en-US');
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const MAX_PASSES = 50;
const KNOB_LIMIT = 9;
const SPEEDS = {
  slow: { look: 1100, turn: 1400, ok: 900 },
  normal: { look: 420, turn: 650, ok: 380 },
  fast: { look: 60, turn: 90, ok: 50 },
} as const;
type Speed = keyof typeof SPEEDS;

export interface SupervisedView {
  shapeId(): ShapeId;
  model(): Perceptron;
}

const CHAPTERS = [
  ['ch-1', 'The knob board'],
  ['ch-2', 'Slide the L'],
  ['ch-3', 'Why it can’t'],
  ['ch-4', 'Stack boards'],
  ['ch-5', 'Lights to a cat'],
];

const chapterHead = (i: number, title: string, lede: string) =>
  `<header class="chapter-head"><span class="chapter-num" aria-hidden="true">${i}</span><div><h2>${title}</h2><p>${lede}</p></div></header>`;

const correctOn = (m: Perceptron, set: Example[]) => set.filter((e) => predict(m, e.input).prediction === e.target).length;
const dotsFor = (m: Perceptron, set: Example[]): Dot[] => set.map((e) => ({ sum: predict(m, e.input).sum, truth: e.target }));
const lit = (p: number[]) => p.filter(Boolean).length;

/** Mistakes per round over the first `done` steps of a plan (the last round may be partial). */
function historyUpTo(plan: TunePlan, done: number): number[] {
  const h: number[] = [];
  for (let k = 0; k < done; k++) {
    const s = plan.steps[k];
    while (h.length < s.round) h.push(0);
    if (s.wrong) h[s.round - 1]++;
  }
  return h;
}

function mistakeBars(history: number[], empty: string): string {
  if (!history.length) return `<p class="chart-empty">${empty}</p>`;
  const peak = Math.max(1, ...history);
  return history.map((m, i) => `<span style="--h:${(m / peak).toFixed(3)}" title="Round ${i + 1}: ${m} mistakes"><b>${m}</b></span>`).join('');
}

/** What the auto-tuned knobs actually learned, per pair. Checked against the measured final knobs in the tests' numbers. */
const AUTO_NOTES: Record<PairId, string> = {
  j: 'Look at the knob picture: that’s not a J. The top-right knobs went up and the top-left ones went down, so all it checks now is “is the top-right busier than the top-left?”. That’s the cheapest difference between my J’s and backwards J’s, and it’s all it learned. Light up just the top-right corner and it’ll call it a J. Fix that with “Should be NO”.',
  t: 'Look at the knob picture: top half up, bottom half down. All it checks now is “more light up top than down low?”. That’s the cheapest difference between a T and an upside-down T. Light up just the top row and it’ll call it a T. Fix that with “Should be NO”.',
  l: 'This one took a while, because an L and a backwards L share their whole bottom bar and I made it handle six spots of each. The knobs look like noise, not an L. They just happen to put all six L’s above 0 and all six backwards L’s below. Draw something new and it may well get it wrong.',
};

export function mountSupervised(host: HTMLElement): SupervisedView {
  let pairId: PairId = 'j';
  const pair = () => pairById(pairId);
  let model = createNotchBoard();
  let input = [...pair().yes[0]];
  let preset: { kind: 'yes' | 'no'; spot: number } | null = { kind: 'yes', spot: 0 };
  let selected = 0;
  // Outline the picked knob's light only after someone actually picks a knob.
  let showPick = false;
  let flashes = new Map<number, 'up' | 'down'>();
  let biasFlash: 'up' | 'down' | null = null;
  let speed: Speed = 'normal';
  // next: the next step to show; shown: the step on screen now; fixing: its knobs are about to turn.
  let run: { plan: TunePlan; next: number; shown: number; fixing: boolean; timer: number; paused: boolean } | null = null;
  let tuned: { pair: PairId; plan: TunePlan; extras: Extras } | null = null;
  // Extra should-be-NO patterns ticked under Auto-tune.
  let extras: Extras = {};
  const practice = () => pairSet(pair(), extras);
  let tuneHistory: number[] = [];

  const slide = slideSet();
  let slideModel = createNotchBoard();
  let slideHistory: number[] = [];
  let proofOverride: Perceptron | null = null;
  let stack: Stack | null = null;

  const pairChip = (id: PairId) => {
    const p = pairById(id);
    return `<button role="radio" data-pair="${id}" aria-checked="false" aria-label="${p.yesName} versus ${p.noName}">${miniGrid(p.yes[0])}${miniGrid(p.no[0])}<span class="chip-label">${p.yesName} <i>vs</i> ${p.noName}</span></button>`;
  };

  host.innerHTML = `
  <nav class="chapter-strip" aria-label="Chapters">${CHAPTERS.map(([id, t], i) => `<a href="#${id}"><b>${i + 1}</b>${t}</a>`).join('')}</nav>

  <section class="chapter" id="ch-1">
    ${chapterHead(1, 'Meet the knob board.', 'Sixteen lights, sixteen knobs, one needle. Every light that’s on adds its knob to the needle, plus a bias knob. Needle at 0 or more: YES. Below 0: NO. That’s the whole machine.')}
    <div class="machine" id="machine">
      <div class="needle-bar" id="needle-bar">
        <div class="needle-read"><span>Needle</span><strong id="needle-value">0</strong></div>
        <div class="verdict" id="verdict" aria-live="polite"></div>
        <div class="meter" aria-hidden="true"><i class="meter-zero"></i><i class="meter-needle" id="meter-needle"></i><span class="meter-no">NO</span><span class="meter-yes">YES</span></div>
        <div class="run-mini" id="run-mini" hidden><span id="run-mini-text"></span><button class="mini-btn" id="run-pause">Pause</button><button class="mini-btn" id="run-stop">Stop</button></div>
      </div>
      <div class="machine-body">
        <div class="m-panel">
          <h3>Lights <small>tap to draw</small></h3>
          <div class="m-grid m-lights" role="group" aria-label="Lights">${Array.from({ length: SIZE }, (_, i) => `<button class="m-led" data-led="${i}" aria-label="Light ${i + 1}" aria-pressed="false"><span></span></button>`).join('')}</div>
        </div>
        <div class="m-panel">
          <h3>Knobs <small>drag to turn</small></h3>
          <div class="m-grid m-knobs" role="group" aria-label="Knobs">${Array.from({ length: SIZE }, (_, i) => `<button class="m-knob" data-knob="${i}" aria-label="Knob ${i + 1}"><b></b></button>`).join('')}</div>
        </div>
        <div class="m-side">
          <div class="tuner">
            <div class="tune"><span id="tune-label">Knob 1</span><button class="step" id="knob-down" aria-label="Turn the picked knob down one notch">−</button><output id="knob-out">0</output><button class="step" id="knob-up" aria-label="Turn the picked knob up one notch">+</button></div>
            <div class="tune"><span>Bias</span><button class="step" id="bias-down" aria-label="Turn the bias down one notch">−</button><output id="bias-out">0</output><button class="step" id="bias-up" aria-label="Turn the bias up one notch">+</button></div>
          </div>
          <p class="needle-math" id="needle-math"></p>
          <div class="teach-row">
            <button class="teach yes" id="teach-yes">Should be YES</button>
            <button class="teach no" id="teach-no">Should be NO</button>
          </div>
          <p class="machine-caption" id="machine-caption" aria-live="polite"></p>
          <div class="machine-tools" id="machine-tools"></div>
        </div>
      </div>
      <div class="auto-dock">
        <div class="auto-head">
          <h3>Auto-tune</h3>
          <p>Pick a pair and hit go. It starts from fresh knobs and shows it the shape at every spot it fits (should be YES) and its mirror at every spot (should be NO). Wrong? The lit knobs turn one notch. It keeps going round until a whole round has zero mistakes.</p>
        </div>
        <div class="pair-chips" role="radiogroup" aria-label="Shape pair">${PAIRS.map((p) => pairChip(p.id)).join('')}</div>
        <div class="tune-extras" role="group" aria-label="Extra practice">
          <span>Also show it these, as NO:</span>
          <label><input type="checkbox" data-extra="missing"> Broken ones, a light missing</label>
          <label><input type="checkbox" data-extra="stray"> Ones with a stray light</label>
        </div>
        <div class="auto-controls">
          <button class="lesson-primary" id="auto-go">Auto-tune</button>
          <button class="lesson-secondary" id="auto-pause" disabled>Pause</button>
          <button class="lesson-secondary" id="auto-stop" disabled>Stop</button>
          <button class="lesson-secondary" id="auto-end">Skip to the end</button>
          <div class="speed" role="group" aria-label="Speed">${(['slow', 'normal', 'fast'] as Speed[]).map((s) => `<button data-speed="${s}" aria-pressed="${s === speed}">${s[0].toUpperCase() + s.slice(1)}</button>`).join('')}</div>
        </div>
        <p class="auto-status" id="auto-status" aria-live="polite"></p>
        <div class="practice-strip" id="practice-strip" aria-label="Practice set"></div>
      </div>
    </div>
    <div class="machine-after">
      <div class="teach-side">
        <h3>Mistakes per round</h3>
        <div class="mistake-chart" id="mistake-chart" role="img" aria-label="Mistakes per auto-tune round"></div>
        <h3>What the knobs look like</h3>
        <div class="knob-picture"><span id="knob-picture"></span><p id="auto-note"></p></div>
      </div>
      <div class="score-line-block">
        <h3>To the machine, every pattern is one number.</h3>
        <p>Each dot is one practice pattern sitting at its needle value. Green ones should be YES, rust ones NO. Auto-tune and watch them slide to the right side of 0. A ring means it’s on the wrong side right now.</p>
        <svg class="score-line" id="line-home" role="img"></svg>
        ${scoreLineKey}
      </div>
    </div>
    <details class="rule-one-line">
      <summary>The rule in one line, for the curious</summary>
      <p><code>Δknob = rate × (answer − guess) × light</code></p>
      <p>Answer and guess are 1 (YES) or 0 (NO). Right answer: 1 − 1 or 0 − 0 is 0, so nothing moves. Said NO but should be YES: +1, the lit knobs go up. Said YES but should be NO: −1, the lit knobs go down. Light off: × 0, that knob stays put. The rate is one notch here, and the bias moves like a knob whose light is always on. That’s Rosenblatt’s perceptron rule from 1958, and if a knob setting that gets everything right exists, it’s guaranteed to find one.</p>
    </details>
  </section>

  <section class="chapter" id="ch-2">
    <div class="practice-section">
      <div>
        ${chapterHead(2, 'Now slide the L.', 'Same board, same one-notch rule, one tiny change: the L can sit anywhere it fits. That’s six spots.')}
        <p>Clean L’s only this time. My practice set: the six L’s (YES), backwards L’s and T’s at every spot, and a few random patterns (NO). ${slide.length} patterns total. Should be easy, right?</p>
        <div class="practice-controls">
          <button id="slide-pass" class="lesson-primary">Train one round</button>
          <button id="slide-fifty" class="lesson-secondary">Train ${MAX_PASSES} rounds</button>
          <button id="slide-reset" class="lesson-quiet">Fresh knobs</button>
        </div>
        <p id="slide-result" aria-live="polite"></p>
      </div>
      <div class="teach-side">
        <h3>Mistakes per round</h3>
        <div class="mistake-chart" id="slide-chart" role="img" aria-label="Mistakes per round on the slide task"></div>
        <h3>Does it spot the L at each spot?</h3>
        <div class="spot-strip" id="spot-strip"></div>
      </div>
    </div>
    <div class="score-line-block">
      <h3>Same line, new job.</h3>
      <p>This time the dots never fully split. Fix one L and another one slides back over 0.</p>
      <svg class="score-line" id="line-slide" role="img"></svg>
      ${scoreLineKey}
    </div>
  </section>

  <section class="chapter proof-section" id="ch-3">
    ${chapterHead(3, 'Why it can’t: four patterns.', 'Two L’s. Two not-L’s. Count the lights.')}
    <div class="proof-card">
      <div class="proof-row" id="proof-row"></div>
      <div class="proof-sum">
        <div>${countGrid(PROOF.yes[0].map((v, i) => v + PROOF.yes[1][i]), 'big')}<span>L + L</span></div>
        <b>=</b>
        <div>${countGrid(PROOF.no[0].map((v, i) => v + PROOF.no[1][i]), 'big')}<span>not-L + not-L</span></div>
        <p>Stack the two L’s and you light the exact same lights as stacking the two not-L’s. Bottom-middle twice on both sides, the rest once.</p>
      </div>
      <p class="proof-equation" id="proof-equation" aria-live="polite"></p>
      <div class="proof-controls">
        <button class="lesson-secondary" id="proof-scramble">Scramble the knobs</button>
        <button class="lesson-quiet" id="proof-back">Back to the trained knobs</button>
      </div>
    </div>
    <p class="proof-words">The needle is just knobs added up. So those two totals are always equal, whatever the knobs are. If both L’s clear 0, at least one not-L clears it too. Three out of four is the best any setting can do. No amount of training fixes that. It’s XOR hiding in a 4×4 grid, the exact wall Minsky and Papert wrote a whole book about in 1969.</p>
  </section>

  <section class="chapter" id="ch-4">
    <div class="practice-section">
      <div>
        ${chapterHead(4, 'Stack boards.', 'One board can only draw one straight line between YES and NO. So use six.')}
        <p>Board 1 only answers “is it the L at spot 1?”, board 2 “the L at spot 2?”, and so on. Each of those is an easy one-board job. Then an OR on top: if any board says YES, the answer’s YES. That’s a second layer.</p>
        <div class="practice-controls"><button id="stack-train" class="lesson-primary">Train six boards</button></div>
        <p id="stack-result" class="test-result" aria-live="polite"></p>
      </div>
      <div class="teach-side">
        <h3>Six boards, one job each</h3>
        <div class="stack-boards" id="stack-boards"></div>
      </div>
    </div>
    <p class="plot-twist"><strong>Cheat alert.</strong> I told each board which spot is its job. A real network with a hidden layer has to work that split out by itself. That’s what backprop does, and it’s how pretty much every modern net learns. Also, it’s not perfect: it still says YES to plenty of busy patterns it never practised. My practice set is tiny (${slide.length} patterns). With 58 it hits 99%.</p>
  </section>
  <section class="draw-panel" id="stack-draw"></section>

  <section class="chapter cat-chapter" id="ch-5">
    ${chapterHead(5, 'From 16 lights to a photo of a cat.', 'Cats vs dogs is the same machine, way bigger. Here’s why one board can’t do it, and the trick that can.')}
    <div class="cat-facts">
      <div><strong>150,528</strong><span>numbers in one small photo: 224 × 224 pixels × red, green, blue. My board has 16.</span></div>
      <div><strong>Anywhere</strong><span>A cat can sit anywhere in the frame, at any size, in any light. That’s chapter 2’s wall, only way worse.</span></div>
      <div><strong>~60 million</strong><span>knobs in AlexNet (2012), the net that made everyone take this seriously. ResNet-50 (2015) has ~25 million.</span></div>
    </div>
    <div class="cat-trick">
      <div>
        <h3>The trick: one small board, slid everywhere.</h3>
        <p>A convolutional network (a CNN) doesn’t give every spot its own knobs. It takes one small board, called a <em>filter</em>, maybe 3 × 3 pixels, and slides it over the whole image, using the same knobs at every spot. That’s chapter 4’s six boards, except they all share one set of knobs. Then it asks “did it fire anywhere?”.</p>
        <p>Try it on my grid: one 3 × 2 L filter, slid to all six spots. Six knobs total, and it finds the L wherever you put it.</p>
      </div>
      <div class="filter-card">
        <span>The filter</span>
        <span class="filter-grid">${L_FILTER.weights.map((w) => `<i class="${w > 0 ? 'pos' : 'neg'}">${sg(w)}</i>`).join('')}</span>
        <small>+1 where the L is, −1 where it isn’t. Fires at ${FILTER_FIRES_AT}.</small>
      </div>
    </div>
    <section class="draw-panel" id="cnn-draw"></section>
    <h3 class="cnn-title">Then stack it, layer after layer.</h3>
    <div class="cnn-flow" role="img" aria-label="Illustration: photo, then edges, then corners and textures, then ears eyes and fur, then a final vote: cat or dog">
      <div><svg viewBox="0 0 80 60" aria-hidden="true"><rect x="6" y="4" width="68" height="52" rx="6" class="f-bg"/><path d="M28 44c0-10 6-16 12-16s12 6 12 16z" class="f-fill"/><path d="M29 30l3-10 6 7M51 30l-3-10-6 7" class="f-line"/><circle cx="36" cy="36" r="1.6" class="f-dot"/><circle cx="44" cy="36" r="1.6" class="f-dot"/></svg><b>Photo</b><span>150,528 numbers</span></div>
      <div><svg viewBox="0 0 80 60" aria-hidden="true"><path d="M12 14l14 0M12 24l14 6M40 12v14M54 12l12 12M14 42h16M44 38l16-4M20 50l10-8M58 44v10" class="f-line"/></svg><b>Edges</b><span>tiny filters: lines, blobs</span></div>
      <div><svg viewBox="0 0 80 60" aria-hidden="true"><path d="M12 12v12h12M44 12h14v14M14 44l8-8 8 8M44 40l4 4 4-4 4 4 4-4 4 4" class="f-line"/></svg><b>Corners, textures</b><span>edges combined</span></div>
      <div><svg viewBox="0 0 80 60" aria-hidden="true"><path d="M10 34l8-22 8 22z" class="f-line"/><circle cx="46" cy="22" r="7" class="f-line"/><circle cx="46" cy="22" r="2" class="f-dot"/><path d="M36 46c4-4 8 4 12 0s8 4 12 0" class="f-line"/></svg><b>Ears, eyes, fur</b><span>parts</span></div>
      <div class="cnn-vote"><svg viewBox="0 0 80 60" aria-hidden="true"><rect x="10" y="16" width="52" height="10" rx="3" class="f-fill"/><rect x="10" y="34" width="8" height="10" rx="3" class="f-fill dim"/><text x="10" y="12" class="f-text">cat</text><text x="10" y="56" class="f-text">dog</text></svg><b>Last board votes</b><span>cat or dog</span></div>
    </div>
    <p class="caption-note">Illustration, not a real network. But real first-layer filters really do end up looking like edge and colour-blob detectors when you plot them; the deeper layers get harder to name.</p>
    <p class="cat-train">Training is the same move as my notch: show a labelled photo, check the answer, nudge the knobs that were to blame. The differences: millions of knobs, tiny nudges instead of whole notches, and backprop working out the blame through every layer at once. And lots of photos: ImageNet, the set AlexNet learned from, has about 1.2 million labelled ones.</p>
  </section>`;

  const $ = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector('#' + id) as T;
  const svg = (id: string) => host.querySelector<SVGSVGElement>('#' + id)!;
  const ledEls = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-led]'));
  const knobEls = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-knob]'));

  // ---- chapter 4's draw test: one board vs six --------------------------------
  const notL = (k: number) => ({ id: `no${k + 1}`, name: `Not-L ${k + 1}`, pixels: PROOF.no[k] });
  const stackDraw = mountDrawTest($('stack-draw'), {
    id: 'stk',
    title: 'Draw one. One board vs six.',
    hint: 'Same drawing, two machines: the lone board from chapter 2 and the stack from chapter 4. Try an L somewhere new, then mess with it.',
    start: L_SPOTS[4],
    presets: [
      { id: 'spot1', name: 'L spot 1', pixels: L_SPOTS[0] },
      { id: 'spot5', name: 'L spot 5', pixels: L_SPOTS[4] },
      { id: 'bl', name: 'Backwards L', pixels: J_SPOTS[0] }, shapeById('t'), notL(0), notL(1),
    ],
    evaluate: (p) => {
      const truth = isAnyL(p);
      const one = predict(slideModel, p).prediction;
      const votes = stack ? stackVotes(stack, p) : null;
      const fired = votes ? votes.map((v, k) => (v ? k + 1 : 0)).filter(Boolean) : [];
      const six = votes ? (fired.length ? 1 : 0) : null;
      const spot = L_SPOTS.findIndex((s) => s.join('') === p.join(''));
      return `<strong class="${truth ? 'yes' : 'no'}">${truth ? `That’s an L (spot ${spot + 1})` : 'Not a clean L'}</strong>
        <span>One board: ${one ? 'YES' : 'NO'} ${one === truth ? '✓' : '✗'}</span>
        <span>${six === null ? 'Six boards: not trained yet, hit “Train six boards”.' : `Six boards: ${six ? `YES (board ${fired.join(', ')} fired)` : 'NO, nobody fired'} ${six === truth ? '✓' : '✗'}`}</span>`;
    },
  });

  // ---- chapter 5's filter demo -------------------------------------------------
  const cnnDraw = mountDrawTest($('cnn-draw'), {
    id: 'cnn',
    title: 'Slide one filter.',
    hint: 'Draw anything. The filter visits all six spots with the same six knobs. Each cell on the right is one spot: it lights up where the filter fires.',
    start: L_SPOTS[4],
    presets: [
      { id: 'c1', name: 'L spot 1', pixels: L_SPOTS[0] },
      { id: 'c5', name: 'L spot 5', pixels: L_SPOTS[4] },
      { id: 'cb', name: 'Backwards L', pixels: J_SPOTS[2] },
      { id: 'cx', name: 'L + clutter', pixels: L_SPOTS[1].map((v, i) => (i === 12 || i === 15 ? 1 : v)) },
    ],
    evaluate: (p) => {
      const scores = slideFilter(p);
      const fired = scores.map((s, k) => (s >= FILTER_FIRES_AT ? k : -1)).filter((k) => k >= 0);
      return `<strong class="${fired.length ? 'yes' : 'no'}">${fired.length ? `Found an L at spot ${fired.map((k) => k + 1).join(' and ')}` : 'No L anywhere'}</strong>
        <span class="feature-map" aria-label="Filter score at each of the six spots">${scores.map((s) => `<i class="${s >= FILTER_FIRES_AT ? 'fire' : ''}">${sg(s)}</i>`).join('')}</span>
        <small>That little 2 × 3 map is the filter’s output: one score per spot. In a real CNN, maps like this feed the next layer.</small>`;
    },
  });

  // ---- the machine ---------------------------------------------------------------
  const target = () => pair().yesName;

  function knobFace(el: HTMLElement, w: number, max: number) {
    el.style.setProperty('--a', (Math.abs(w) / max).toFixed(3));
    el.style.setProperty('--r', `${Math.max(-1, Math.min(1, w / 6)) * 135}deg`);
    el.classList.toggle('pos', w > 0);
    el.classList.toggle('neg', w < 0);
  }

  function renderMachine() {
    const p = pair();
    const sum = predict(model, input).sum;
    const yes = sum >= 0;
    ledEls.forEach((el, i) => {
      el.classList.toggle('on', !!input[i]);
      el.classList.toggle('picked', showPick && i === selected);
      el.setAttribute('aria-pressed', String(!!input[i]));
    });
    const max = Math.max(3, ...model.weights.map(Math.abs));
    knobEls.forEach((el, i) => {
      const w = model.weights[i];
      knobFace(el, w, max);
      el.querySelector('b')!.textContent = sg(w);
      el.classList.toggle('selected', i === selected);
      el.classList.toggle('lit', !!input[i]);
      el.classList.remove('up', 'down');
      const fl = flashes.get(i);
      if (fl) { void el.offsetWidth; el.classList.add(fl); }
      el.setAttribute('aria-label', `Knob ${i + 1}: ${sg(w)}${input[i] ? ', its light is on' : ''}`);
    });
    $('tune-label').textContent = `Knob ${selected + 1}`;
    $('knob-out').textContent = sg(model.weights[selected]);
    const biasOut = $('bias-out');
    biasOut.textContent = sg(model.bias);
    biasOut.classList.remove('up', 'down');
    if (biasFlash) { void biasOut.offsetWidth; biasOut.classList.add(biasFlash); }

    $('needle-value').textContent = sg(sum);
    const reach = Math.max(8, Math.abs(sum));
    $('meter-needle').style.left = `${50 + (sum / reach) * 46}%`;
    const verdict = $('verdict');
    verdict.className = `verdict ${yes ? 'yes' : 'no'}`;
    verdict.innerHTML = yes ? `<b>YES</b><span>it recognises ${article(target())} ${target()}</span>` : `<b>NO</b><span>not ${article(target())} ${target()}</span>`;

    const on = input.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
    $('needle-math').innerHTML = !on.length
      ? `No lights on, so it’s just the bias: <b>${sg(model.bias)}</b>`
      : on.length <= 8
        ? `Lit knobs ${on.map((i) => sg(model.weights[i])).join(' ')} · bias ${sg(model.bias)} → needle <b>${sg(sum)}</b>`
        : `${on.length} lit knobs add up to ${sg(sum - model.bias)} · bias ${sg(model.bias)} → needle <b>${sg(sum)}</b>`;

    // Presets for this pair.
    $('machine-tools').innerHTML = `<span>Load</span>
      <button data-load="yes">${miniGrid(p.yes[0])}${p.yesName}</button>
      <button data-load="no">${miniGrid(p.no[0])}${p.noName}</button>
      <button data-load="move" ${preset ? '' : 'disabled'}>Move it →</button>
      <button data-load="clear">Clear lights</button>
      <button data-load="fresh">Fresh knobs</button>`;

    // Pair chips.
    host.querySelectorAll<HTMLButtonElement>('[data-pair]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.pair === pairId)));
    host.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.speed === speed)));

    // Run controls.
    const running = !!run;
    $<HTMLButtonElement>('auto-go').textContent = run?.paused ? 'Resume' : running ? 'Tuning…' : tuned?.pair === pairId ? 'Auto-tune again' : 'Auto-tune';
    $<HTMLButtonElement>('auto-go').disabled = running && !run!.paused;
    $<HTMLButtonElement>('auto-pause').disabled = !running || run!.paused;
    $<HTMLButtonElement>('auto-stop').disabled = !running;
    $('run-mini').hidden = !running;
    if (run) {
      const step = run.plan.steps[Math.max(0, run.shown)];
      $('run-mini-text').textContent = `${run.paused ? 'Paused · ' : ''}Round ${step.round} · ${step.index + 1}/${practice().length}`;
      $('run-pause').textContent = run.paused ? 'Resume' : 'Pause';
    }

    renderStrip();
    $('mistake-chart').innerHTML = mistakeBars(tuneHistory, 'Hit Auto-tune and the mistakes per round show up here.');
    $('knob-picture').innerHTML = miniGrid(model.weights, 'signed', 'big');
    $('auto-note').textContent = tuned && tuned.pair === pairId && !run
      ? hasExtras(tuned.extras)
        ? 'Green knobs push the needle toward YES, rust ones toward NO. The extra NO’s squeeze out some of the shortcut, but one board still can’t check the whole shape at every spot. Draw something new and see what fools it.'
        : AUTO_NOTES[pairId]
      : 'Green knobs push the needle toward YES, rust ones toward NO. After auto-tune, look here to see what it actually learned.';
    renderScoreLine(svg('line-home'), dotsFor(model, practice()), on.length ? sum : null);
  }

  function renderStrip() {
    const set = practice();
    const current = run && run.shown >= 0 ? run.plan.steps[run.shown] : null;
    $('practice-strip').innerHTML = `<span class="strip-label">${current ? `Round ${current.round}` : 'Practice set'} · ✓ = needle on the right side</span>` + set.map((e, k) => {
      let mark: string;
      if (run) {
        const at = current ? (current.round - 1) * set.length + k : Infinity;
        mark = current && at <= run.shown ? (run.plan.steps[at].wrong ? '✗' : '✓') : '·';
      } else mark = predict(model, e.input).prediction === e.target ? '✓' : '✗';
      const cls = mark === '✓' ? 'ok' : mark === '✗' ? 'bad' : '';
      return `<div class="strip-item ${e.target ? 'is-yes' : 'is-no'} ${current && current.index === k ? 'now' : ''} ${cls}" title="${e.name}: should be ${e.target ? 'YES' : 'NO'}">${miniGrid(e.input)}<em>${mark}</em></div>`;
    }).join('');
  }

  const caption = (html: string) => { $('machine-caption').innerHTML = html; };
  const status = (html: string) => { $('auto-status').innerHTML = html; };
  const clearFlashes = () => { flashes = new Map(); biasFlash = null; };

  function flashFrom(before: Perceptron, after: Perceptron) {
    flashes = new Map();
    after.weights.forEach((w, i) => { if (w !== before.weights[i]) flashes.set(i, w > before.weights[i] ? 'up' : 'down'); });
    biasFlash = after.bias === before.bias ? null : after.bias > before.bias ? 'up' : 'down';
  }

  // ---- teaching by hand ------------------------------------------------------------
  function teach(want: 0 | 1) {
    stopRun(false);
    const s = learn(model, input, want);
    const what = nameOf(pair(), input) ?? 'your drawing';
    const wantWord = want ? 'YES' : 'NO';
    if (!s.error) {
      clearFlashes();
      caption(`Already right: the needle says ${wantWord} to ${what}, which is what you wanted. Nothing to turn.`);
    } else {
      model = s.after;
      flashFrom(s.before, s.after);
      const k = lit(input);
      const after = predict(model, input);
      caption(`It said ${s.prediction ? 'YES' : 'NO'} to ${what}, so I turned ${k ? `the ${k} lit knob${k === 1 ? '' : 's'}` : 'no knobs (nothing’s lit)'} ${want ? 'up' : 'down'} one notch, and the bias too. Needle ${sg(s.sum)} → ${sg(after.sum)}. ${after.prediction === want ? 'Fixed.' : `Still ${after.prediction ? 'YES' : 'NO'}, press it again.`}`);
    }
    renderMachine();
  }

  // ---- auto-tune playback ------------------------------------------------------------
  function stopRun(announce = true) {
    if (!run) return;
    clearTimeout(run.timer);
    const step = run.plan.steps[Math.max(0, run.shown)];
    run = null;
    if (announce) status(`Stopped in round ${step.round}. The knobs stay where they got to. Hit Auto-tune to start again from fresh knobs.`);
  }

  function schedule(ms: number) { if (run) run.timer = window.setTimeout(tick, ms); }

  function tick() {
    if (!run || run.paused) return;
    const { plan } = run;
    const t = SPEEDS[speed];
    const setLen = practice().length;
    if (run.fixing) {
      // Fix: turn the lit knobs one notch.
      const step = plan.steps[run.shown];
      const what = nameOf(pair(), step.example.input) ?? step.example.name;
      model = step.after;
      flashFrom(step.before, step.after);
      run.fixing = false;
      tuneHistory = historyUpTo(plan, run.shown + 1);
      caption(`<b class="bad">✗</b> It said ${step.said ? 'YES' : 'NO'} to ${what}, so the ${lit(step.example.input)} lit knobs go ${step.example.target ? 'up' : 'down'} one notch, and the bias too. Needle ${sg(step.needle)} → ${sg(predict(model, step.example.input).sum)}.`);
      renderMachine();
      schedule(t.turn);
      return;
    }
    if (run.next >= plan.steps.length) { finish(); return; }
    // Look: show the next pattern and read the needle.
    const step = plan.steps[run.next];
    run.shown = run.next++;
    const what = nameOf(pair(), step.example.input) ?? step.example.name;
    const What = what[0].toUpperCase() + what.slice(1);
    const want = step.example.target ? 'YES' : 'NO';
    input = [...step.example.input];
    preset = null;
    model = step.before;
    clearFlashes();
    tuneHistory = historyUpTo(plan, run.shown);
    caption(step.wrong
      ? `<b class="bad">✗</b> ${What}: needle ${sg(step.needle)} says ${step.said ? 'YES' : 'NO'}, but it should be ${want}.`
      : `<b class="ok">✓</b> ${What}: needle ${sg(step.needle)} says ${want}. Right, nothing to turn.`);
    status(`Round ${step.round}: showing ${step.index + 1} of ${setLen}. Mistakes this round so far: ${historyUpTo(plan, run.shown + 1)[step.round - 1]}.`);
    run.fixing = step.wrong;
    renderMachine();
    schedule(step.wrong ? t.look : t.ok);
  }

  function finish() {
    if (!run) return;
    const { plan } = run;
    clearTimeout(run.timer);
    run = null;
    model = plan.final;
    tuneHistory = [...plan.history];
    tuned = { pair: pairId, plan, extras: { ...extras } };
    clearFlashes();
    const p = pair();
    let yesCount = 0;
    for (const d of linearDecisions(plan.final.weights, plan.final.bias)) yesCount += d;
    const realYes = p.yes.filter((x) => predict(plan.final, x).prediction).length;
    const fooled = `Out of all ${n(PATTERN_COUNT)} possible patterns it says YES to ${n(yesCount)}, and only ${p.yes.length} of those are real ${p.yesName}’s. The rest fooled it.`;
    status(plan.converged
      ? `<strong>Learned ${p.yesName} vs ${p.noName} in ${plan.rounds} round${plan.rounds === 1 ? '' : 's'}, ${plan.turns} knob turns.</strong> Every practice pattern lands on the right side of 0 now. ${fooled} Your turn: tap the lights and draw anything. The needle updates live.`
      : `<strong>${plan.rounds} rounds and it still got ${plan.history.at(-1)} wrong in its last round, so I stopped.</strong> ${realYes < p.yes.length ? `Worse, it now says NO to ${realYes ? 'some of the' : 'every'} real ${p.yesName}. ` : ''}One board can’t say YES to the ${p.yesName} at every spot and NO to all of these at once. That’s chapter 3, and more boards is the fix (chapter 4).`);
    caption(`Done. Now draw your own: tap the lights up there and watch the needle. If it gets one wrong, tell it with “Should be YES” or “Should be NO”.`);
    renderMachine();
  }

  function startRun() {
    if (run?.paused) { run.paused = false; renderMachine(); tick(); return; }
    stopRun(false);
    const plan = autoTunePlan(pair(), hasExtras(extras) ? 200 : 50, extras);
    model = createNotchBoard();
    tuneHistory = [];
    tuned = null;
    run = { plan, next: 0, shown: -1, fixing: false, timer: 0, paused: false };
    const top = $('machine').getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * 0.5) $('machine').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    status(`Fresh knobs. Round 1 of however many it takes.`);
    tick();
  }

  function pauseRun() {
    if (!run || run.paused) return;
    clearTimeout(run.timer);
    run.paused = true;
    status('Paused. Hit Resume to carry on.');
    renderMachine();
  }

  // ---- wiring: the machine -------------------------------------------------------------
  ledEls.forEach((el, i) => (el.onclick = () => {
    stopRun();
    showPick = false;
    input[i] = 1 - input[i];
    preset = null;
    selected = i;
    clearFlashes();
    const what = nameOf(pair(), input);
    const practised = practice().some((e) => e.input.every((v, k) => v === input[k]));
    const shortcut = tuned && !practised ? ' It never practised this one, so it’s going off whatever shortcut it learned.' : '';
    caption(`${what ? `That’s ${what}.` : 'Your drawing.'}${shortcut} Is the verdict right? If not, tell it: “Should be YES” or “Should be NO”.`);
    renderMachine();
  }));
  // Drag a knob to turn it: up or right = up, down or left = down, one notch per DRAG_PX.
  const DRAG_PX = 18;
  knobEls.forEach((el, i) => {
    let drag: { x: number; y: number; from: number; notches: number } | null = null;
    let dragged = false;
    el.onpointerdown = (e) => {
      drag = { x: e.clientX, y: e.clientY, from: model.weights[i], notches: 0 };
      dragged = false;
      el.setPointerCapture(e.pointerId);
    };
    el.onpointermove = (e) => {
      if (!drag) return;
      const travel = (drag.y - e.clientY) + (e.clientX - drag.x);
      const notches = Math.trunc(travel / DRAG_PX);
      if (notches === drag.notches) return;
      if (!dragged) { stopRun(); selected = i; dragged = true; }
      const target = Math.max(-KNOB_LIMIT, Math.min(KNOB_LIMIT, drag.from + notches));
      const d = target - model.weights[i];
      drag.notches = notches;
      if (d) turnKnob(d);
    };
    const end = () => { drag = null; };
    el.onpointerup = end;
    el.onpointercancel = end;
    el.onclick = () => {
      if (dragged) { dragged = false; return; }
      stopRun(); selected = i; showPick = true; clearFlashes(); caption(`Knob ${i + 1} picked. It only counts when light ${i + 1} is on. Drag it up or down, or use − and +.`); renderMachine();
    };
    el.onkeydown = (e) => {
      const d = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      selected = i;
      turnKnob(d);
      knobEls[i].focus();
    };
  });
  function turnKnob(d: number) {
    stopRun();
    showPick = true;
    const before = structuredClone(model);
    model = { ...model, weights: model.weights.map((w, k) => (k === selected ? Math.max(-KNOB_LIMIT, Math.min(KNOB_LIMIT, w + d)) : w)) };
    flashFrom(before, model);
    caption(input[selected] ? `Knob ${selected + 1} ${d > 0 ? 'up' : 'down'} a notch. Its light is on, so the needle moved too.` : `Knob ${selected + 1} ${d > 0 ? 'up' : 'down'} a notch. Its light is off, so the needle didn’t budge.`);
    renderMachine();
  }
  function turnBias(d: number) {
    stopRun();
    const before = structuredClone(model);
    model = { ...model, bias: Math.max(-KNOB_LIMIT, Math.min(KNOB_LIMIT, model.bias + d)) };
    flashFrom(before, model);
    caption(`Bias ${d > 0 ? 'up' : 'down'} a notch. The bias always counts, whatever’s lit.`);
    renderMachine();
  }
  $('knob-up').onclick = () => turnKnob(1);
  $('knob-down').onclick = () => turnKnob(-1);
  $('bias-up').onclick = () => turnBias(1);
  $('bias-down').onclick = () => turnBias(-1);
  $('teach-yes').onclick = () => teach(1);
  $('teach-no').onclick = () => teach(0);
  $('machine-tools').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-load]');
    if (!b) return;
    stopRun();
    clearFlashes();
    const p = pair();
    const kind = b.dataset.load;
    if (kind === 'yes' || kind === 'no') {
      preset = { kind, spot: 0 };
      input = [...p[kind][0]];
      caption(`That’s ${nameOf(p, input)}. It should be ${kind === 'yes' ? 'YES' : 'NO'}. Is it?`);
    } else if (kind === 'move' && preset) {
      const spots = p[preset.kind];
      preset = { kind: preset.kind, spot: (preset.spot + 1) % spots.length };
      input = [...spots[preset.spot]];
      caption(`Moved: ${nameOf(p, input)}.${spots.length === 1 ? ' It only fits in one spot.' : ''}`);
    } else if (kind === 'clear') {
      input = new Array(SIZE).fill(0);
      preset = null;
      caption('All lights off. Now the needle is just the bias.');
    } else if (kind === 'fresh') {
      model = createNotchBoard();
      tuned = null;
      tuneHistory = [];
      caption('Fresh knobs: all at 0, bias one notch below. So it says NO to everything.');
    }
    renderMachine();
  });
  host.querySelectorAll<HTMLButtonElement>('[data-pair]').forEach((b) => (b.onclick = () => {
    stopRun(false);
    pairId = b.dataset.pair as PairId;
    model = createNotchBoard();
    input = [...pair().yes[0]];
    preset = { kind: 'yes', spot: 0 };
    tuned = null;
    tuneHistory = [];
    clearFlashes();
    status('');
    caption(`Now it’s ${pair().yesName} vs ${pair().noName}. Fresh knobs, so it says NO to everything. Hit Auto-tune, or teach it yourself.`);
    renderMachine();
  }));
  host.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => (b.onclick = () => { speed = b.dataset.speed as Speed; renderMachine(); }));
  $('auto-go').onclick = startRun;
  $('auto-end').onclick = () => { if (!run) startRun(); finish(); };
  host.querySelectorAll<HTMLInputElement>('[data-extra]').forEach((box) => (box.onchange = () => {
    stopRun(false);
    extras = { ...extras, [box.dataset.extra as keyof Extras]: box.checked };
    model = createNotchBoard();
    tuned = null;
    tuneHistory = [];
    clearFlashes();
    status('');
    caption(`Practice set is now ${practice().length} patterns. Fresh knobs. Hit Auto-tune, or Skip to the end.`);
    renderMachine();
  }));
  $('auto-pause').onclick = pauseRun;
  $('auto-stop').onclick = () => { stopRun(); renderMachine(); };
  $('run-pause').onclick = () => (run?.paused ? startRun() : pauseRun());
  $('run-stop').onclick = () => { stopRun(); renderMachine(); };

  // ---- chapters 2–4 ------------------------------------------------------------------
  function drawSlide() {
    $('slide-chart').innerHTML = mistakeBars(slideHistory, 'No rounds yet. Hit train.');
    renderScoreLine(svg('line-slide'), dotsFor(slideModel, slide));
    $('spot-strip').innerHTML = L_SPOTS.map((p, k) => {
      const yes = predict(slideModel, p).prediction;
      return `<div class="${yes ? 'hit' : 'miss'}">${miniGrid(p)}<span>Spot ${k + 1}</span><b>${yes ? '✓ YES' : '✗ NO'}</b></div>`;
    }).join('');
    const proofModel = proofOverride ?? slideModel;
    const s = (p: number[]) => predict(proofModel, p).sum;
    const cards = [...PROOF.yes.map((p, k) => ({ p, truth: 1, label: `L ${k + 1}` })), ...PROOF.no.map((p, k) => ({ p, truth: 0, label: `Not-L ${k + 1}` }))];
    let right = 0;
    $('proof-row').innerHTML = cards.map((c) => {
      const sum = s(c.p);
      const says = sum >= 0 ? 1 : 0;
      if (says === c.truth) right++;
      return `<div class="proof-item ${c.truth ? 'is-yes' : 'is-no'}">${miniGrid(c.p, 'bright', 'big')}<span>${c.label}</span><strong>${sg(sum)}</strong><em class="${says === c.truth ? 'ok' : 'bad'}">says ${says ? 'YES' : 'NO'} ${says === c.truth ? '✓' : '✗'}</em></div>`;
    }).join('');
    const yesTotal = s(PROOF.yes[0]) + s(PROOF.yes[1]);
    const noTotal = s(PROOF.no[0]) + s(PROOF.no[1]);
    $('proof-equation').innerHTML = `${proofOverride ? 'Scrambled knobs' : slideHistory.length ? 'Knobs from chapter 2' : 'Fresh knobs (train chapter 2 first for the fun version)'}: needle for L 1 + L 2 = <b>${sg(yesTotal)}</b>, not-L 1 + not-L 2 = <b>${sg(noTotal)}</b>. Same number. ${right}/4 right, and 3/4 is the ceiling.`;
    drawStack();
    stackDraw.refresh();
  }

  function drawStack() {
    if (!stack) {
      $('stack-boards').innerHTML = L_SPOTS.map((p, k) => `<div class="stack-board idle">${miniGrid(p)}<span>Board ${k + 1}</span><small>waiting</small></div>`).join('');
      return;
    }
    $('stack-boards').innerHTML = stack.boards.map((b, k) => `<div class="stack-board">${miniGrid(L_SPOTS[k])}${miniGrid(b.model.weights, 'signed')}<span>Board ${k + 1}</span><small>${b.converged ? `clean in ${b.history.length}` : 'never clean'}</small></div>`).join('');
  }

  function slideReport(prefix: string) {
    const right = correctOn(slideModel, slide);
    const best = Math.min(...slideHistory);
    const caught = L_SPOTS.filter((p) => predict(slideModel, p).prediction).length;
    $('slide-result').textContent = `${prefix} Practice: ${right}/${slide.length}. It says YES to ${caught} of the 6 L’s. ${slideHistory.length >= MAX_PASSES ? `Best round ever: ${best} mistakes. It never gets a clean one, and it’s not because I stopped early. It can’t. Chapter 3 shows why.` : ''}`;
    proofOverride = null;
    drawSlide();
  }
  $('slide-pass').onclick = () => {
    const r = trainEpoch(slideModel, slide);
    slideModel = r.model;
    slideHistory.push(r.mistakes);
    slideReport(`Round ${slideHistory.length}: ${r.mistakes} mistake${r.mistakes === 1 ? '' : 's'}.`);
  };
  $('slide-fifty').onclick = () => {
    const left = MAX_PASSES - slideHistory.length;
    if (left <= 0) { slideReport(`That’s ${MAX_PASSES} rounds already.`); return; }
    const r = trainUntilConverged(slideModel, slide, left);
    slideModel = r.model;
    slideHistory.push(...r.history);
    slideReport(r.converged ? `Clean after ${slideHistory.length} rounds?! That shouldn’t happen, tell me.` : `${slideHistory.length} rounds, and the last one still had ${r.history.at(-1)} mistakes.`);
  };
  $('slide-reset').onclick = () => {
    slideModel = createNotchBoard();
    slideHistory = [];
    proofOverride = null;
    $('slide-result').textContent = 'Fresh knobs. Back to zero.';
    drawSlide();
  };
  let scrambles = 0;
  $('proof-scramble').onclick = () => {
    const rng = makeRng(1000 + ++scrambles);
    proofOverride = { weights: Array.from({ length: SIZE }, () => Math.round(rng() * 8 - 4)), bias: Math.round(rng() * 8 - 4), rate: 1 };
    drawSlide();
  };
  $('proof-back').onclick = () => { proofOverride = null; drawSlide(); };
  $('stack-train').onclick = () => {
    stack = trainStack(slide, MAX_PASSES, createNotchBoard);
    const six = scoreDecisions(stackDecisions(stack), anyLTruthAll(), slide);
    const oneModel = slideHistory.length ? slideModel : trainUntilConverged(createNotchBoard(), slide, MAX_PASSES).model;
    const one = scoreDecisions(linearDecisions(oneModel.weights, oneModel.bias), anyLTruthAll(), slide);
    const practice = slide.filter((e) => (stackVotes(stack!, e.input).some(Boolean) ? 1 : 0) === e.target).length;
    $('stack-result').innerHTML = `<strong>${practice}/${slide.length} on practice</strong> Every board got clean (in ${stack.boards.map((b) => b.history.length).join(', ')} rounds). The lone board${slideHistory.length ? '' : ' (trained 50 rounds)'} gets ${one.seenCorrect}/${slide.length}. On all ${n(PATTERN_COUNT)} possible patterns: six boards get ${pct(six.balanced)} right (averaged over L’s and not-L’s), one board ${pct(one.balanced)}. Six boards catch ${six.found}/6 L’s and cry wolf on ${n(six.otherTotal - six.rejected)} patterns; one board catches ${one.found}/6 and cries wolf on ${n(one.otherTotal - one.rejected)}.`;
    drawSlide();
  };

  caption('Draw a pattern, then tell it what it should say. If it’s wrong, the lit knobs turn one notch. Or hit Auto-tune below and let it do the whole thing.');
  renderMachine();
  drawSlide();
  cnnDraw.refresh();

  Object.assign(window, {
    perceptronLab: {
      snapshot: () => {
        const r = predict(model, input);
        return {
          pair: pairId, model: structuredClone(model), input: [...input], needle: r.sum, verdict: r.prediction ? 'YES' : 'NO', speed,
          run: run && { next: run.next, total: run.plan.steps.length, paused: run.paused, round: run.plan.steps[Math.max(0, run.shown)].round },
          tuned: tuned && { pair: tuned.pair, rounds: tuned.plan.rounds, turns: tuned.plan.turns, mistakes: tuned.plan.mistakes, converged: tuned.plan.converged },
          practiceRight: correctOn(model, practice()), practiceTotal: practice().length,
          slide: { rounds: slideHistory.length, history: [...slideHistory], practiceRight: correctOn(slideModel, slide), practiceTotal: slide.length },
          stack: stack && { rounds: stack.boards.map((b) => b.history.length), converged: stack.boards.every((b) => b.converged) },
        };
      },
    },
  });
  return { shapeId: () => pair().shapeId, model: () => model };
}

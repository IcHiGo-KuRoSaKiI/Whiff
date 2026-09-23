/**
 * Tab 1 — "Tell it the answer", told as seven short chapters on one 4x4
 * knob board: meet it, see a mistake turn a knob, teach it the L, try to
 * fool it, slide the L and watch it fail, see why (four patterns), and fix
 * it by stacking boards.
 */
import { createPerceptron, predict, learn, trainEpoch, trainUntilConverged, type LearningStep, type Perceptron, type Example } from './perceptron';
import {
  SHAPES, SIZE, PATTERN_COUNT, shapeById, isShape, detectionSet, scoreLinear, scoreDecisions, linearDecisions, anyLTruthAll, isAnyL,
  slideSet, L_SPOTS, PROOF, makeRng, withArticle, type ShapeId,
} from './shapes';
import { trainStack, stackDecisions, stackVotes, type Stack } from './stack';
import { mountDrawTest, miniGrid, countGrid } from './draw-test';
import { renderScoreLine, scoreLineKey, type Dot } from './score-line';
import { refreshSelects } from '../select-control';

const f = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
const n = (v: number) => v.toLocaleString('en-US');
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const MAX_PASSES = 50;
const KNOB_LIMIT = 3;

export interface SupervisedView {
  shapeId(): ShapeId;
  model(): Perceptron;
}

const CHAPTERS = [
  ['ch-1', 'Meet the board'],
  ['ch-2', 'A mistake turns a knob'],
  ['ch-3', 'Teach it the L'],
  ['ch-4', 'Try to fool it'],
  ['ch-5', 'Slide the L'],
  ['ch-6', 'Why it can’t'],
  ['ch-7', 'Stack boards'],
];

const chapterHead = (i: number, title: string, lede: string) =>
  `<header class="chapter-head"><span class="chapter-num" aria-hidden="true">${i}</span><div><h2>${title}</h2><p>${lede}</p></div></header>`;

const correctOn = (m: Perceptron, set: Example[]) => set.filter((e) => predict(m, e.input).prediction === e.target).length;
const dotsFor = (m: Perceptron, set: Example[]): Dot[] => set.map((e) => ({ sum: predict(m, e.input).sum, truth: e.target }));

function mistakeBars(history: number[], empty: string): string {
  if (!history.length) return `<p class="chart-empty">${empty}</p>`;
  const peak = Math.max(1, ...history);
  return history.map((m, i) => `<span style="--h:${(m / peak).toFixed(3)}" title="Round ${i + 1}: ${m} mistakes"><b>${m}</b></span>`).join('');
}

export function mountSupervised(host: HTMLElement): SupervisedView {
  let shapeId: ShapeId = 'l';
  let model = createPerceptron();
  let input = [...shapeById(shapeId).pixels];
  let target: 0 | 1 = 1;
  let selected = 4;
  let phase = 0;
  let last: LearningStep | null = null;
  let history: number[] = [];
  let training = detectionSet(shapeById(shapeId));
  let handBest = 0;
  let trainedBy: 'nobody' | 'hand' | 'algorithm' = 'nobody';

  const slide = slideSet();
  let slideModel = createPerceptron();
  let slideHistory: number[] = [];
  let proofOverride: Perceptron | null = null;
  let stack: Stack | null = null;
  const shapeName = () => shapeById(shapeId).name;

  host.innerHTML = `
  <nav class="chapter-strip" aria-label="Chapters">${CHAPTERS.map(([id, t], i) => `<a href="#${id}"><b>${i + 1}</b>${t}</a>`).join('')}</nav>

  <section class="chapter" id="ch-1">
    ${chapterHead(1, 'Meet the knob board.', 'Sixteen lights, sixteen knobs, one bias knob. Each knob says how much its light counts. It adds up knob × light for every light that’s on, adds the bias, and if the total hits 0 it says yes. That’s the whole machine. The first one, Rosenblatt’s Mark I in 1958, did this with motors turning real potentiometers. Mine lives in your browser.')}
    <div id="perceptron-bench" class="bench" aria-label="Knob board">
      <div class="bench-input">
        <h3>Light it up</h3>
        <p>Tap a light. On is 1, off is 0. That’s all the machine ever sees.</p>
        <div class="led-grid">${Array.from({ length: SIZE }, (_, i) => `<button class="led" data-led="${i}" aria-label="Light ${i + 1}" aria-pressed="false"><span></span><small>${i + 1}</small></button>`).join('')}</div>
        <label for="pattern">Load a shape</label>
        <select id="pattern"><option value="custom">My own drawing</option>${SHAPES.map((s) => `<option value="${s.id}">${s.name}</option>`).join('')}</select>
        <button class="lesson-quiet" id="clear-leds">Turn everything off</button>
        <div class="teacher">
          <label for="teacher-answer">The answer I’m teaching</label>
          <select id="teacher-answer"><option value="1">1 · yes</option><option value="0">0 · no</option></select>
          <p id="teacher-note"></p>
        </div>
      </div>
      <div class="bench-weights">
        <h3>Sixteen knobs, one per light</h3>
        <p>Drag a knob up or down to turn it (arrow keys work too). Green pushes toward yes, rust pushes toward no.</p>
        <div class="weight-knobs">${Array.from({ length: SIZE }, (_, i) => `<div class="knob-cell" data-cell="${i}"><span class="knob-face" role="slider" tabindex="0" data-knob="${i}" aria-label="Knob ${i + 1}" aria-valuemin="${-KNOB_LIMIT}" aria-valuemax="${KNOB_LIMIT}"><i></i></span><output id="knob-value-${i}">0.00</output></div>`).join('')}</div>
        <div class="fine-tune"><label for="knob-fine" id="knob-fine-label"></label><input id="knob-fine" type="range" min="${-KNOB_LIMIT}" max="${KNOB_LIMIT}" step=".05"><output id="knob-fine-value"></output></div>
        <div class="fine-tune"><label for="bias">Bias <span>where the line starts before any light counts</span></label><input id="bias" type="range" min="${-KNOB_LIMIT}" max="${KNOB_LIMIT}" step=".05"><output id="bias-value"></output></div>
        <div class="beat-box" aria-live="polite"><span>Can you beat the algorithm?</span><strong id="hand-score"></strong><p id="hand-note"></p></div>
      </div>
      <div class="bench-result">
        <h3>Follow the math</h3>
        <div class="signal-stage" id="signal-input"><span>Picked light × its knob</span><strong id="contribution"></strong><p id="contribution-words"></p></div>
        <div class="signal-stage" id="signal-sum"><span>Add all sixteen + bias</span><strong id="weighted-sum"></strong><p>Below 0 is a no. 0 or more is a yes.</p></div>
        <div class="decision" id="decision"><span class="output-led"></span><div><span>The machine says</span><strong id="lesson-prediction"></strong></div></div>
        <p id="match-message"></p>
        <label for="learning-rate">Learning rate</label>
        <select id="learning-rate"><option value=".1">0.10 · baby steps</option><option value=".2" selected>0.20 · normal steps</option><option value=".5">0.50 · big jumps</option></select>
        <button class="lesson-primary" id="trace-step">Show me one learning step</button>
        <p class="trace-caption" id="trace-caption" aria-live="polite"></p>
        <button class="lesson-quiet" id="reset-perceptron">Reset the knobs</button>
      </div>
    </div>
  </section>

  <section class="chapter rule-section" id="ch-2">
    <div>
      ${chapterHead(2, 'A mistake turns a knob.', 'Knobs are the memory. Guessing only reads them. Learning is the only thing that turns them, and only when it got something wrong.')}
      <div class="rule-formula">Δknob = rate × (answer − guess) × light</div>
      <p>The bias moves too: Δbias = rate × (answer − guess). Right answer? Nothing moves. Light off? Its knob doesn’t move either, it had nothing to do with the mistake. Hit “Show me one learning step” up there and watch it happen for real.</p>
    </div>
    <div class="worked-update"><h3 id="update-heading"></h3><p id="update-equation"></p><p id="update-detail"></p></div>
  </section>

  <section class="chapter" id="ch-3">
    <div class="practice-section teach-section">
      <div>
        ${chapterHead(3, 'Teach it the L.', 'Turning sixteen knobs by hand is a pain. So let the rule do it, over and over, one round at a time.')}
        <p id="teach-copy"></p>
        <label for="target-shape">Or teach it a different shape</label>
        <select id="target-shape">${SHAPES.map((s) => `<option value="${s.id}">${s.name}</option>`).join('')}</select>
        <div class="practice-controls">
          <button id="train-pass" class="lesson-primary">Train one round</button>
          <button id="train-converge" class="lesson-secondary">Train till it stops messing up</button>
          <button id="test-all" class="lesson-secondary">Test every pattern (all 65,536)</button>
        </div>
        <p id="training-result" aria-live="polite"></p>
        <p id="test-result" class="test-result" aria-live="polite"></p>
      </div>
      <div class="teach-side">
        <h3>Mistakes per round</h3>
        <div class="mistake-chart" id="mistake-chart" role="img" aria-label="Mistakes per training round"></div>
        <h3>What the knobs look like now</h3>
        <div class="knob-picture"><span id="knob-picture"></span><p>Green where the shape’s lights are, rust everywhere else. After training, the knobs basically <em>are</em> a picture of the shape.</p></div>
      </div>
    </div>
    <div class="score-line-block">
      <h3>To the machine, every pattern is just one number.</h3>
      <p>Each dot is one practice pattern, sitting at its score. Yes-answers stack up, no-answers hang down. Train a round and watch them slide to the right side of the line. Any dot with a ring is on the wrong side, that’s a mistake.</p>
      <svg class="score-line" id="line-home" role="img"></svg>
      ${scoreLineKey}
    </div>
  </section>

  <section class="chapter draw-panel" id="ch-4"></section>

  <section class="chapter" id="ch-5">
    <div class="practice-section">
      <div>
        ${chapterHead(5, 'Now slide the L.', 'Same board, same rule, one tiny change: the L can sit anywhere it fits. That’s six spots.')}
        <p>Clean L’s only this time. My practice set: the six L’s (yes), reverse L’s and T’s at every spot, and a few random patterns (no). ${slide.length} patterns total. Should be easy, right?</p>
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
      <h3>Same score line, new job.</h3>
      <p>This time the dots never fully split. Fix one L and another one slides back over the line.</p>
      <svg class="score-line" id="line-slide" role="img"></svg>
      ${scoreLineKey}
    </div>
  </section>

  <section class="chapter proof-section" id="ch-6">
    ${chapterHead(6, 'Why it can’t: four patterns.', 'Two L’s. Two not-L’s. Count the lights.')}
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
    <p class="proof-words">The score is just knobs added up. So those two totals are always equal, whatever the knobs are. If both L’s clear the line, at least one not-L clears it too. Three out of four is the best any setting can do. No amount of training fixes that. It’s XOR hiding in a 4×4 grid, the exact wall Minsky and Papert wrote a whole book about in 1969.</p>
  </section>

  <section class="chapter" id="ch-7">
    <div class="practice-section">
      <div>
        ${chapterHead(7, 'Stack boards.', 'One board can only draw one straight line between yes and no. So use six.')}
        <p>Board 1 only answers “is it the L at spot 1?”, board 2 “the L at spot 2?”, and so on. Each of those is an easy one-board job, chapter 3 already showed that. Then an OR on top: if any board says yes, the answer’s yes. That’s a second layer.</p>
        <div class="practice-controls"><button id="stack-train" class="lesson-primary">Train six boards</button></div>
        <p id="stack-result" class="test-result" aria-live="polite"></p>
      </div>
      <div class="teach-side">
        <h3>Six boards, one job each</h3>
        <div class="stack-boards" id="stack-boards"></div>
      </div>
    </div>
    <p class="plot-twist"><strong>Cheat alert.</strong> I told each board which spot is its job. A real network with a hidden layer has to work that split out by itself, that’s what backprop does, and it’s how pretty much every modern net learns. Also, it’s not perfect: it still says yes to plenty of busy patterns it never practised. My practice set is tiny (${slide.length} patterns). With 58 it hits 98%.</p>
  </section>
  <section class="draw-panel" id="stack-draw"></section>`;

  const $ = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector('#' + id) as T;
  const svg = (id: string) => host.querySelector<SVGSVGElement>('#' + id)!;

  // ---- chapter 4: fool it ----------------------------------------------------
  const inPractice = (p: number[]) => training.some((e) => e.input.join('') === p.join(''));
  const drawTest = mountDrawTest($('ch-4'), {
    id: 'sup',
    title: '<span class="chapter-num" aria-hidden="true">4</span>Now try to fool it.',
    hint: 'Draw anything. It goes through the knobs you just trained and shows up on the score line above as a diamond. Nothing learns here, it only answers.',
    evaluate: (p) => {
      const r = predict(model, p);
      const truth = isShape(p, shapeById(shapeId));
      renderScoreLine(svg('line-home'), dotsFor(model, training), r.sum);
      return `<strong class="${r.prediction ? 'yes' : 'no'}">${r.prediction ? `Yep, that’s ${withArticle(shapeName())}` : `Nope, not ${withArticle(shapeName())}`}</strong>
        <span>Score ${f(r.sum)}, ${Math.abs(r.sum).toFixed(2)} ${r.sum >= 0 ? 'over' : 'under'} the line.</span>
        <small>${r.prediction === truth ? 'That matches my rule (one light off still counts).' : `You fooled it! By my rule this ${truth ? 'is' : 'isn’t'} ${withArticle(shapeName())}.`}</small>
        ${r.prediction !== truth ? `<button class="lesson-secondary" data-add-practice>${inPractice(p) ? 'Already in practice, train again' : 'Add this to practice'}</button>` : ''}`;
    },
  });

  $('ch-4').addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('[data-add-practice]')) return;
    const p = drawTest.pattern();
    if (!inPractice(p)) training = [...training, { input: p, target: isShape(p, shapeById(shapeId)), name: p.join('') }];
    describeShapes();
    $('training-result').textContent = `Added. The practice set is now ${training.length} patterns. Hit “Train till it stops messing up” and try the same drawing again.`;
    $('training-result').scrollIntoView({ block: 'center', behavior: 'smooth' });
    drawAll();
  });

  // ---- chapter 7's draw test: one board vs six --------------------------------
  const notL = (k: number) => ({ id: `no${k + 1}`, name: `Not-L ${k + 1}`, pixels: PROOF.no[k] });
  const stackDraw = mountDrawTest($('stack-draw'), {
    id: 'stk',
    title: 'Draw one. One board vs six.',
    hint: 'Same drawing, two machines: the lone board from chapter 5 and the stack from chapter 7. Try an L somewhere new, then mess with it.',
    start: L_SPOTS[4],
    presets: [
      { id: 'spot1', name: 'L spot 1', pixels: L_SPOTS[0] },
      { id: 'spot5', name: 'L spot 5', pixels: L_SPOTS[4] },
      shapeById('j'), shapeById('t'), notL(0), notL(1),
    ],
    evaluate: (p) => {
      const truth = isAnyL(p);
      const one = predict(slideModel, p).prediction;
      const votes = stack ? stackVotes(stack, p) : null;
      const fired = votes ? votes.map((v, k) => (v ? k + 1 : 0)).filter(Boolean) : [];
      const six = votes ? (fired.length ? 1 : 0) : null;
      const spot = L_SPOTS.findIndex((s) => s.join('') === p.join(''));
      return `<strong class="${truth ? 'yes' : 'no'}">${truth ? `That’s an L (spot ${spot + 1})` : 'Not a clean L'}</strong>
        <span>One board: ${one ? 'yes' : 'no'} ${one === truth ? '✓' : '✗'}</span>
        <span>${six === null ? 'Six boards: not trained yet, hit “Train six boards”.' : `Six boards: ${six ? `yes (board ${fired.join(', ')} fired)` : 'no, nobody fired'} ${six === truth ? '✓' : '✗'}`}</span>`;
    },
  });

  // ---- knob board ------------------------------------------------------------
  function setKnob(i: number, value: number) {
    model.weights[i] = Math.max(-KNOB_LIMIT, Math.min(KNOB_LIMIT, Math.round(value * 100) / 100));
    selected = i;
    trainedBy = 'hand';
    cancelTrace();
    drawBench();
  }

  function scoreHand() {
    const correct = correctOn(model, training);
    if (trainedBy === 'hand') handBest = Math.max(handBest, correct);
    $('hand-score').textContent = `${correct}/${training.length} practice patterns right`;
    $('hand-note').textContent = trainedBy === 'algorithm'
      ? `That’s the algorithm${history.length ? ` after ${history.length} round${history.length === 1 ? '' : 's'}` : ''}. Your best by hand: ${handBest}/${training.length}. Rematch? Hit “Reset the knobs”.`
      : `Set the knobs so it says yes to the ${shapeName()} (one light off still counts) and no to everything else in the practice set. ${handBest ? `Your best so far: ${handBest}/${training.length}.` : 'Then scroll to chapter 3 and let the algorithm have a go.'}`;
  }

  function drawKnobs() {
    const max = Math.max(1e-6, ...model.weights.map(Math.abs));
    host.querySelectorAll<HTMLElement>('[data-cell]').forEach((el, i) => {
      const w = model.weights[i];
      el.classList.toggle('selected', i === selected);
      const face = el.querySelector<HTMLElement>('.knob-face')!;
      face.style.setProperty('--a', (Math.abs(w) / max).toFixed(3));
      face.classList.toggle('neg', w < 0);
      face.setAttribute('aria-valuenow', w.toFixed(2));
      face.querySelector('i')!.style.transform = `rotate(${Math.max(-1, Math.min(1, w / KNOB_LIMIT)) * 135}deg)`;
      $('knob-value-' + i).textContent = f(w);
    });
    $('knob-fine-label').innerHTML = `Knob ${selected + 1} <span>fine-tune the one you picked</span>`;
    const fine = $<HTMLInputElement>('knob-fine');
    fine.value = String(model.weights[selected]);
    fine.setAttribute('aria-label', `Knob ${selected + 1}`);
    $('knob-fine-value').textContent = f(model.weights[selected]);
    const bias = $<HTMLInputElement>('bias');
    bias.value = String(model.bias);
    $('bias-value').textContent = f(model.bias);
    $('knob-picture').innerHTML = miniGrid(model.weights, 'signed', 'big');
  }

  /** Everything in chapter 1 + 2. Cheap enough to run on every knob drag. */
  function drawBench() {
    const result = predict(model, input);
    host.querySelectorAll<HTMLButtonElement>('[data-led]').forEach((el, i) => {
      el.classList.toggle('on', !!input[i]);
      el.setAttribute('aria-pressed', String(!!input[i]));
    });
    drawKnobs();
    $('contribution').textContent = `${input[selected]} × ${f(model.weights[selected])} = ${f(result.contributions[selected])}`;
    $('contribution-words').textContent = input[selected] ? `Light ${selected + 1} is on, so its knob ${model.weights[selected] < 0 ? 'pulls the total down' : 'adds to the total'}.` : `Light ${selected + 1} is off. Anything × 0 is 0, so it doesn’t count.`;
    $('weighted-sum').textContent = `${f(result.contributions.reduce((a, b) => a + b, 0))} ${model.bias >= 0 ? '+' : '−'} ${Math.abs(model.bias).toFixed(2)} = ${f(result.sum)}`;
    $('lesson-prediction').textContent = result.prediction ? '1 · yes' : '0 · no';
    $('decision').classList.toggle('yes', !!result.prediction);
    $('match-message').textContent = result.prediction === target ? 'Matches the answer. Nothing to fix here.' : `I say ${target}, it says ${result.prediction}. That’s a mistake, so learning will turn some knobs.`;
    $<HTMLSelectElement>('teacher-answer').value = String(target);
    $('update-heading').textContent = `Watch knob ${selected + 1}`;
    if (last) {
      $('update-equation').textContent = `${f(last.before.weights[selected])} + (${last.before.rate} × ${last.error} × ${last.input[selected]}) = ${f(last.after.weights[selected])}`;
      $('update-detail').textContent = `Last update: knob ${selected + 1} moved ${f(last.deltas[selected])}, bias moved ${f(last.biasDelta)}. Error was ${last.target} − ${last.prediction} = ${last.error}.`;
    } else {
      $('update-equation').textContent = 'Run a learning step and the real numbers show up here.';
      $('update-detail').textContent = '';
    }
    scoreHand();
    drawTest.refresh();
  }

  function describeShapes() {
    const shape = shapeById(shapeId);
    Array.from($<HTMLSelectElement>('pattern').options).slice(1).forEach((o) => (o.dataset.description = o.value === shapeId ? 'Answer 1 · this is the shape' : `Answer 0 · not ${withArticle(shape.name)}`));
    $('teacher-note').textContent = `Right now I’m teaching “is this ${withArticle(shape.name)}?”. Flip the answer if you want to mess with it.`;
    const pos = training.filter((e) => e.target === 1).length;
    $('teach-copy').textContent = `My practice set: the ${shape.name} and the ${shape.name} with any one light flipped (${pos} yeses, one light off still counts), plus the other six shapes and their one-light flips (${training.length - pos} nos). One round shows it all ${training.length} once, and it fixes each mistake as it goes.`;
  }

  // ---- chapters 5–7 ----------------------------------------------------------
  function drawSlide() {
    $('slide-chart').innerHTML = mistakeBars(slideHistory, 'No rounds yet. Hit train.');
    renderScoreLine(svg('line-slide'), dotsFor(slideModel, slide));
    $('spot-strip').innerHTML = L_SPOTS.map((p, k) => {
      const yes = predict(slideModel, p).prediction;
      return `<div class="${yes ? 'hit' : 'miss'}">${miniGrid(p)}<span>Spot ${k + 1}</span><b>${yes ? '✓ yes' : '✗ no'}</b></div>`;
    }).join('');
    const proofModel = proofOverride ?? slideModel;
    const s = (p: number[]) => predict(proofModel, p).sum;
    const cards = [...PROOF.yes.map((p, k) => ({ p, truth: 1, label: `L ${k + 1}` })), ...PROOF.no.map((p, k) => ({ p, truth: 0, label: `Not-L ${k + 1}` }))];
    let right = 0;
    $('proof-row').innerHTML = cards.map((c) => {
      const sum = s(c.p);
      const says = sum >= 0 ? 1 : 0;
      if (says === c.truth) right++;
      return `<div class="proof-item ${c.truth ? 'is-yes' : 'is-no'}">${miniGrid(c.p, 'bright', 'big')}<span>${c.label}</span><strong>${f(sum)}</strong><em class="${says === c.truth ? 'ok' : 'bad'}">says ${says ? 'yes' : 'no'} ${says === c.truth ? '✓' : '✗'}</em></div>`;
    }).join('');
    const yesTotal = s(PROOF.yes[0]) + s(PROOF.yes[1]);
    const noTotal = s(PROOF.no[0]) + s(PROOF.no[1]);
    $('proof-equation').innerHTML = `${proofOverride ? 'Scrambled knobs' : slideHistory.length ? 'Knobs from chapter 5' : 'Fresh knobs (train chapter 5 first for the fun version)'}: L 1 + L 2 = <b>${f(yesTotal)}</b>, not-L 1 + not-L 2 = <b>${f(noTotal)}</b>. Same number. ${right}/4 right, and 3/4 is the ceiling.`;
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

  function drawAll() {
    drawBench();
    $('mistake-chart').innerHTML = mistakeBars(history, 'No rounds yet. Hit train.');
    if (!history.length) $('training-result').textContent = 'No training yet. All knobs start at zero.';
    drawSlide();
    refreshSelects();
  }

  function setShape(id: ShapeId) {
    shapeId = id;
    training = detectionSet(shapeById(id));
    model = createPerceptron();
    model.rate = Number($<HTMLSelectElement>('learning-rate').value);
    history = [];
    last = null;
    handBest = 0;
    trainedBy = 'nobody';
    $('test-result').textContent = '';
    input = [...shapeById(id).pixels];
    target = 1;
    $<HTMLSelectElement>('pattern').value = id;
    $<HTMLSelectElement>('target-shape').value = id;
    describeShapes();
    cancelTrace();
    drawAll();
  }

  function cancelTrace() {
    phase = 0;
    host.querySelectorAll('.signal-stage').forEach((e) => e.classList.remove('tracing'));
    $('trace-step').textContent = 'Show me one learning step';
    $('trace-caption').textContent = 'Follow this pattern from lights to knob change.';
  }

  function afterTraining(text: string) {
    last = null;
    trainedBy = 'algorithm';
    cancelTrace();
    $('training-result').textContent = `${text} Practice set right now: ${correctOn(model, training)}/${training.length}.`;
    $('test-result').textContent = '';
    drawAll();
  }

  // ---- wiring: knobs ---------------------------------------------------------
  host.querySelectorAll<HTMLElement>('[data-knob]').forEach((face) => {
    const i = Number(face.dataset.knob);
    let start: { x: number; y: number; w: number } | null = null;
    let moved = false;
    face.onpointerdown = (e) => {
      start = { x: e.clientX, y: e.clientY, w: model.weights[i] };
      moved = false;
      face.setPointerCapture(e.pointerId);
      face.classList.add('turning');
    };
    face.onpointermove = (e) => {
      if (!start) return;
      const d = (start.y - e.clientY) + (e.clientX - start.x);
      if (Math.abs(d) > 3) moved = true;
      if (moved) setKnob(i, start.w + d * 0.03);
    };
    const end = () => {
      if (start && !moved) { selected = i; drawBench(); }
      start = null;
      face.classList.remove('turning');
    };
    face.onpointerup = end;
    face.onpointercancel = end;
    face.onkeydown = (e) => {
      const step = e.shiftKey ? 0.5 : 0.1;
      const d = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? step : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -step : 0;
      if (d) { e.preventDefault(); setKnob(i, model.weights[i] + d); }
      else if (e.key === 'Home') { e.preventDefault(); setKnob(i, 0); }
    };
    face.onfocus = () => { if (selected !== i) { selected = i; drawBench(); } };
  });
  $('knob-fine').oninput = (e) => setKnob(selected, Number((e.target as HTMLInputElement).value));
  $('bias').oninput = (e) => { model.bias = Number((e.target as HTMLInputElement).value); trainedBy = 'hand'; cancelTrace(); drawBench(); };
  host.querySelectorAll<HTMLButtonElement>('[data-led]').forEach((el, i) => (el.onclick = () => {
    input[i] = 1 - input[i];
    target = isShape(input, shapeById(shapeId));
    selected = i;
    $<HTMLSelectElement>('pattern').value = 'custom';
    cancelTrace();
    drawBench();
    refreshSelects();
  }));
  $('learning-rate').onchange = (e) => { model.rate = Number((e.target as HTMLSelectElement).value); cancelTrace(); };
  $('teacher-answer').onchange = (e) => { target = Number((e.target as HTMLSelectElement).value) as 0 | 1; cancelTrace(); drawBench(); };
  $('pattern').onchange = (e) => {
    const value = (e.target as HTMLSelectElement).value;
    if (value === 'custom') return;
    input = [...shapeById(value as ShapeId).pixels];
    target = isShape(input, shapeById(shapeId));
    cancelTrace();
    drawBench();
  };
  $('target-shape').onchange = (e) => setShape((e.target as HTMLSelectElement).value as ShapeId);
  $('clear-leds').onclick = () => { input.fill(0); target = 0; $<HTMLSelectElement>('pattern').value = 'custom'; cancelTrace(); drawBench(); refreshSelects(); };

  $('trace-step').onclick = () => {
    const result = predict(model, input);
    phase++;
    host.querySelectorAll('.signal-stage').forEach((e) => e.classList.remove('tracing'));
    if (phase === 1) {
      $('signal-input').classList.add('tracing');
      $('trace-caption').textContent = `1. Multiply every light by its knob. Light ${selected + 1} gives ${f(result.contributions[selected])}.`;
      $('trace-step').textContent = 'Next: add it up';
    } else if (phase === 2) {
      $('signal-sum').classList.add('tracing');
      $('trace-caption').textContent = `2. Add them all plus the bias: ${f(result.sum)}. That’s ${result.sum >= 0 ? 'at or over' : 'under'} 0, so it says ${result.prediction}.`;
      $('trace-step').textContent = 'Next: check the answer';
    } else if (phase === 3) {
      $('trace-caption').textContent = `3. Answer ${target} − guess ${result.prediction} = error ${target - result.prediction}. ${target === result.prediction ? 'No error, so nothing will move.' : 'Every light that was on gets its knob nudged.'}`;
      $('trace-step').textContent = 'Turn the knobs';
    } else {
      last = learn(model, input, target);
      model = structuredClone(last.after);
      trainedBy = 'algorithm';
      phase = 0;
      drawAll();
      $('trace-caption').textContent = `4. Done. ${last.error === 0 ? 'Nothing moved.' : `Every lit knob moved ${f(model.rate * last.error)}, and so did the bias.`} The guess up there already uses the new knobs.`;
      $('trace-step').textContent = 'Show me another step';
    }
  };
  $('reset-perceptron').onclick = () => {
    model = createPerceptron();
    $<HTMLSelectElement>('learning-rate').value = '.2';
    last = null;
    history = [];
    trainedBy = 'nobody';
    $('test-result').textContent = '';
    cancelTrace();
    drawAll();
  };

  // ---- wiring: chapter 3 -----------------------------------------------------
  $('train-pass').onclick = () => {
    const r = trainEpoch(model, training);
    model = r.model;
    history.push(r.mistakes);
    afterTraining(`Round ${history.length}: ${r.mistakes} mistake${r.mistakes === 1 ? '' : 's'} fixed along the way.`);
  };
  $('train-converge').onclick = () => {
    const left = MAX_PASSES - history.length;
    if (history.at(-1) === 0) { afterTraining('Already clean: the last round had zero mistakes.'); return; }
    if (left <= 0) { afterTraining(`That’s ${MAX_PASSES} rounds, I’m stopping here.`); return; }
    const r = trainUntilConverged(model, training, left);
    model = r.model;
    history.push(...r.history);
    afterTraining(r.converged ? `Clean round after ${history.length} round${history.length === 1 ? '' : 's'}. Zero mistakes on the practice set.` : `Still making mistakes after ${history.length} rounds. Stopping here.`);
  };
  $('test-all').onclick = () => {
    const s = scoreLinear(model.weights, model.bias, shapeById(shapeId), training);
    $('test-result').innerHTML = `<strong>${pct(s.balanced)} balanced score</strong> Caught ${s.found}/${s.shapeTotal} near-${shapeName()} patterns and said no to ${n(s.rejected)}/${n(s.otherTotal)} of everything else. On the ${s.seenTotal} it practised: ${s.seenCorrect} right. On the ${n(s.unseenTotal)} it never saw: ${n(s.unseenCorrect)} right. Nailing practice doesn’t mean it nails everything, that gap is the whole game in ML. (Nothing trains during this test.)`;
  };

  // ---- wiring: chapters 5–7 --------------------------------------------------
  function slideReport(prefix: string) {
    const right = correctOn(slideModel, slide);
    const best = Math.min(...slideHistory);
    const caught = L_SPOTS.filter((p) => predict(slideModel, p).prediction).length;
    $('slide-result').textContent = `${prefix} Practice: ${right}/${slide.length}. It says yes to ${caught} of the 6 L’s. ${slideHistory.length >= MAX_PASSES ? `Best round ever: ${best} mistakes. It never gets a clean one, and it’s not because I stopped early. It can’t. Chapter 6 shows why.` : ''}`;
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
    slideModel = createPerceptron();
    slideHistory = [];
    proofOverride = null;
    $('slide-result').textContent = 'Fresh knobs. Back to zero.';
    drawSlide();
  };
  let scrambles = 0;
  $('proof-scramble').onclick = () => {
    const rng = makeRng(1000 + ++scrambles);
    proofOverride = { weights: Array.from({ length: SIZE }, () => Math.round((rng() * 4 - 2) * 10) / 10), bias: Math.round((rng() * 4 - 2) * 10) / 10, rate: 0.2 };
    drawSlide();
  };
  $('proof-back').onclick = () => { proofOverride = null; drawSlide(); };
  $('stack-train').onclick = () => {
    stack = trainStack(slide);
    const six = scoreDecisions(stackDecisions(stack), anyLTruthAll(), slide);
    const oneModel = slideHistory.length ? slideModel : trainUntilConverged(createPerceptron(), slide, MAX_PASSES).model;
    const one = scoreDecisions(linearDecisions(oneModel.weights, oneModel.bias), anyLTruthAll(), slide);
    const practice = slide.filter((e) => (stackVotes(stack!, e.input).some(Boolean) ? 1 : 0) === e.target).length;
    $('stack-result').innerHTML = `<strong>${practice}/${slide.length} on practice</strong> Every board got clean (in ${stack.boards.map((b) => b.history.length).join(', ')} rounds). The lone board${slideHistory.length ? '' : ' (trained 50 rounds)'} gets ${one.seenCorrect}/${slide.length}. On all ${n(PATTERN_COUNT)} patterns: six boards ${pct(six.balanced)} balanced, one board ${pct(one.balanced)}. Six boards catch ${six.found}/6 L’s and cry wolf on ${n(six.otherTotal - six.rejected)} patterns; one board catches ${one.found}/6 and cries wolf on ${n(one.otherTotal - one.rejected)}.`;
    drawSlide();
  };

  describeShapes();
  drawAll();
  Object.assign(window, {
    perceptronLab: {
      snapshot: () => ({
        shape: shapeId, model: structuredClone(model), input: [...input], target, phase, rounds: history.length, history: [...history],
        last: structuredClone(last), prediction: predict(model, input), drawing: drawTest.pattern(), handBest, trainedBy,
        slide: { rounds: slideHistory.length, history: [...slideHistory], model: structuredClone(slideModel), practiceRight: correctOn(slideModel, slide), practiceTotal: slide.length },
        stack: stack && { rounds: stack.boards.map((b) => b.history.length), converged: stack.boards.every((b) => b.converged) },
      }),
    },
  });
  return { shapeId: () => shapeId, model: () => model };
}


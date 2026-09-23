/** Tab 1 — "Tell it the answer": the perceptron bench, shape teaching and detector. */
import { createPerceptron, predict, learn, trainEpoch, trainUntilConverged, type LearningStep, type Perceptron } from './perceptron';
import { SHAPES, shapeById, isShape, detectionSet, scoreDetector, type ShapeId } from './shapes';
import { mountDrawTest, miniGrid } from './draw-test';
import { refreshSelects } from '../select-control';

const f = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
const MAX_PASSES = 50;

export interface SupervisedView {
  shapeId(): ShapeId;
  model(): Perceptron;
}

export function mountSupervised(host: HTMLElement): SupervisedView {
  let shapeId: ShapeId = 'cross';
  let model = createPerceptron();
  let input = [...shapeById(shapeId).pixels];
  let target: 0 | 1 = 1;
  let selected = 4;
  let phase = 0;
  let last: LearningStep | null = null;
  let history: number[] = [];
  let training = detectionSet(shapeById(shapeId));
  const shapeName = () => shapeById(shapeId).name;

  host.innerHTML = `
  <section id="perceptron-bench" class="bench" aria-label="Perceptron bench">
    <div class="bench-input">
      <h2>Light it up</h2>
      <p>Tap a light. On is 1, off is 0. That's all the machine ever sees.</p>
      <div class="led-grid">${Array.from({ length: 9 }, (_, i) => `<button class="led" data-led="${i}" aria-label="Input ${i + 1}" aria-pressed="false"><span></span><small>${i + 1}</small></button>`).join('')}</div>
      <label for="pattern">Load a shape</label>
      <select id="pattern"><option value="custom">My own drawing</option>${SHAPES.map((s) => `<option value="${s.id}" data-pixels="${s.pixels.join('')}">${s.name}</option>`).join('')}</select>
      <button class="lesson-quiet" id="clear-leds">Turn everything off</button>
      <div class="teacher">
        <label for="teacher-answer">The answer I'm teaching</label>
        <select id="teacher-answer"><option value="1">1 · yes</option><option value="0">0 · no</option></select>
        <p id="teacher-note"></p>
      </div>
    </div>
    <div class="bench-weights">
      <h2>Nine knobs, one per light</h2>
      <p>Each knob says how much its light counts. Green pushes toward yes, red pushes toward no. Twist them yourself or let training do it.</p>
      <div class="weight-knobs">${Array.from({ length: 9 }, (_, i) => `<div class="knob-cell" data-cell="${i}"><button class="knob-select" data-select="${i}" aria-label="Inspect knob ${i + 1}"><span class="knob-face"><i></i></span><span>Knob ${i + 1}</span><output id="knob-value-${i}">0.00</output></button><input type="range" min="-2" max="2" step=".05" value="0" data-weight="${i}" aria-label="Knob ${i + 1}"></div>`).join('')}</div>
      <div class="bias-control"><label for="bias">Bias <span>Where the yes/no line starts before any light counts</span></label><input id="bias" type="range" min="-3" max="3" step=".05" value="-.5"><output id="bias-value"></output></div>
    </div>
    <div class="bench-result">
      <h2>Follow the math</h2>
      <div class="signal-stage" id="signal-input"><span>Selected light × its knob</span><strong id="contribution"></strong><p id="contribution-words"></p></div>
      <div class="signal-stage" id="signal-sum"><span>Add all nine + bias</span><strong id="weighted-sum"></strong><p>Below 0 is a no. 0 or more is a yes.</p></div>
      <div class="decision" id="decision"><span class="output-led"></span><div><span>The machine says</span><strong id="lesson-prediction"></strong></div></div>
      <p id="match-message"></p>
      <label for="learning-rate">Learning rate</label>
      <select id="learning-rate"><option value=".1">0.10 · baby steps</option><option value=".2" selected>0.20 · normal steps</option><option value=".5">0.50 · big jumps</option></select>
      <button class="lesson-primary" id="trace-step">Show me one learning step</button>
      <p class="trace-caption" id="trace-caption" aria-live="polite">Start here. I'll walk one example from lights to knob change.</p>
      <button class="lesson-quiet" id="reset-perceptron">Reset the knobs</button>
    </div>
  </section>

  <section id="learning-rule" class="rule-section">
    <div>
      <h2>A mistake turns a knob.</h2>
      <p>Knobs are the memory. Guessing only reads them. Learning is the only thing that turns them, and only when it got something wrong.</p>
      <div class="rule-formula">Δknob = rate × (answer − guess) × light</div>
      <p>The bias moves too: Δbias = rate × (answer − guess). Right answer? Nothing moves. Light off? Its knob doesn't move either, it had nothing to do with the mistake.</p>
    </div>
    <div class="worked-update"><h3 id="update-heading"></h3><p id="update-equation"></p><p id="update-detail"></p></div>
  </section>

  <section class="practice-section teach-section">
    <div>
      <h2>Teach it a shape.</h2>
      <p id="teach-copy"></p>
      <label for="target-shape">Shape to teach</label>
      <select id="target-shape">${SHAPES.map((s) => `<option value="${s.id}" data-pixels="${s.pixels.join('')}">${s.name}</option>`).join('')}</select>
      <div class="practice-controls">
        <button id="train-pass" class="lesson-primary">Train one round</button>
        <button id="train-converge" class="lesson-secondary">Train till it stops messing up</button>
        <button id="test-all" class="lesson-secondary">Test every pattern (all 512)</button>
      </div>
      <p id="training-result" aria-live="polite"></p>
      <p id="test-result" class="test-result" aria-live="polite"></p>
    </div>
    <div class="teach-side">
      <h3>Mistakes per round</h3>
      <div class="mistake-chart" id="mistake-chart" role="img" aria-label="Mistakes per training round"></div>
      <h3>What the knobs look like now</h3>
      <div class="knob-picture"><span id="knob-picture"></span><p>Green where the shape's lights are, red everywhere else. After training, the knobs basically <em>are</em> a picture of the shape.</p></div>
    </div>
  </section>
  <section class="draw-panel" id="supervised-draw"></section>`;

  const $ = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector('#' + id) as T;

  const inPractice = (p: number[]) => training.some((e) => e.input.join('') === p.join(''));
  const drawTest = mountDrawTest($('supervised-draw'), {
    id: 'sup',
    title: 'Now try to fool it.',
    hint: 'Draw anything. It goes through the knobs you just trained. Nothing learns here, it only answers.',
    evaluate: (p) => {
      const r = predict(model, p);
      const margin = Math.abs(r.sum);
      const truth = isShape(p, shapeById(shapeId));
      return `<strong class="${r.prediction ? 'yes' : 'no'}">${r.prediction ? `Yep, that's a ${shapeName()}` : `Nope, not a ${shapeName()}`}</strong>
        <span>Sum ${f(r.sum)}, ${margin.toFixed(2)} ${r.sum >= 0 ? 'over' : 'under'} the line.</span>
        <small>${r.prediction === truth ? 'That matches my rule (one light off still counts).' : `You fooled it! By my rule this ${truth ? 'is' : "isn't"} a ${shapeName()}.`}</small>
        ${r.prediction !== truth ? `<button class="lesson-secondary" data-add-practice>${inPractice(p) ? 'Already in practice, train again' : 'Add this to practice'}</button>` : ''}`;
    },
  });

  $('supervised-draw').addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('[data-add-practice]')) return;
    const p = drawTest.pattern();
    if (!inPractice(p)) training = [...training, { input: p, target: isShape(p, shapeById(shapeId)), name: p.join('') }];
    describeShapes();
    $('training-result').textContent = `Added. The practice set is now ${training.length} patterns. Hit "Train till it stops messing up" and try the same drawing again.`;
    $('training-result').scrollIntoView({ block: 'center', behavior: 'smooth' });
  });

  function setShape(id: ShapeId) {
    shapeId = id;
    training = detectionSet(shapeById(id));
    model = createPerceptron();
    model.rate = Number($<HTMLSelectElement>('learning-rate').value);
    history = [];
    last = null;
    $('test-result').textContent = '';
    input = [...shapeById(id).pixels];
    target = 1;
    $<HTMLSelectElement>('pattern').value = id;
    $<HTMLSelectElement>('target-shape').value = id;
    describeShapes();
    cancelTrace();
    draw();
  }

  function describeShapes() {
    const shape = shapeById(shapeId);
    Array.from($<HTMLSelectElement>('pattern').options).slice(1).forEach((o) => (o.dataset.description = o.value === shapeId ? 'Answer 1 · this is the shape' : `Answer 0 · not a ${shape.name}`));
    $('teacher-note').textContent = `Right now I'm teaching "is this a ${shape.name}?". Flip the answer if you want to mess with it.`;
    const pos = training.filter((e) => e.target === 1).length;
    $('teach-copy').textContent = `I built a practice set of ${training.length} patterns: the ${shape.name}, the ${shape.name} with any one light flipped (${pos} yeses), and the other five shapes with their one-light variants (${training.length - pos} nos). One round shows it every pattern once and it fixes each mistake as it goes. Then scroll down and try to fool it.`;
  }

  function drawKnobs() {
    const max = Math.max(1e-6, ...model.weights.map(Math.abs));
    host.querySelectorAll<HTMLElement>('[data-cell]').forEach((el, i) => {
      const w = model.weights[i];
      el.classList.toggle('selected', i === selected);
      const face = el.querySelector<HTMLElement>('.knob-face')!;
      face.style.setProperty('--a', (Math.abs(w) / max).toFixed(3));
      face.classList.toggle('neg', w < 0);
      face.querySelector('i')!.style.transform = `rotate(${Math.max(-1, Math.min(1, w / 2)) * 135}deg)`;
      $('knob-value-' + i).textContent = f(w);
      const slider = el.querySelector<HTMLInputElement>('input')!;
      slider.min = String(Math.min(-2, ...model.weights));
      slider.max = String(Math.max(2, ...model.weights));
      slider.value = String(w);
    });
    $('knob-picture').innerHTML = miniGrid(model.weights, 'signed', 'big');
  }

  function drawChart() {
    const chart = $('mistake-chart');
    if (!history.length) { chart.innerHTML = '<p class="chart-empty">No rounds yet. Hit train.</p>'; return; }
    const peak = Math.max(1, ...history);
    chart.innerHTML = history.map((m, i) => `<span style="--h:${(m / peak).toFixed(3)}" title="Round ${i + 1}: ${m} mistakes"><b>${m}</b></span>`).join('');
  }

  function draw() {
    const result = predict(model, input);
    host.querySelectorAll<HTMLButtonElement>('[data-led]').forEach((el, i) => {
      el.classList.toggle('on', !!input[i]);
      el.setAttribute('aria-pressed', String(!!input[i]));
    });
    drawKnobs();
    const bias = $<HTMLInputElement>('bias');
    bias.min = String(Math.min(-3, model.bias));
    bias.max = String(Math.max(3, model.bias));
    bias.value = String(model.bias);
    $('bias-value').textContent = f(model.bias);
    $('contribution').textContent = `${input[selected]} × ${f(model.weights[selected])} = ${f(result.contributions[selected])}`;
    $('contribution-words').textContent = input[selected] ? `Light ${selected + 1} is on, so its knob ${model.weights[selected] < 0 ? 'pulls the total down' : 'adds to the total'}.` : `Light ${selected + 1} is off. Anything × 0 is 0, so it doesn't count.`;
    $('weighted-sum').textContent = `${f(result.contributions.reduce((a, b) => a + b, 0))} ${model.bias >= 0 ? '+' : '−'} ${Math.abs(model.bias).toFixed(2)} = ${f(result.sum)}`;
    $('lesson-prediction').textContent = result.prediction ? '1 · yes' : '0 · no';
    $('decision').classList.toggle('yes', !!result.prediction);
    $('match-message').textContent = result.prediction === target ? "Matches the answer. Nothing to fix here." : `I say ${target}, it says ${result.prediction}. That's a mistake, so learning will turn some knobs.`;
    $<HTMLSelectElement>('teacher-answer').value = String(target);
    $('update-heading').textContent = `Watch knob ${selected + 1}`;
    if (last) {
      $('update-equation').textContent = `${f(last.before.weights[selected])} + (${last.before.rate} × ${last.error} × ${last.input[selected]}) = ${f(last.after.weights[selected])}`;
      $('update-detail').textContent = `Last update: knob ${selected + 1} moved ${f(last.deltas[selected])}, bias moved ${f(last.biasDelta)}. Error was ${last.target} − ${last.prediction} = ${last.error}.`;
    } else {
      $('update-equation').textContent = 'Run a learning step and the real numbers show up here.';
      $('update-detail').textContent = '';
    }
    drawChart();
    if (!history.length) $('training-result').textContent = 'No training yet. All knobs start at zero.';
    drawTest.refresh();
    refreshSelects();
  }

  function cancelTrace() {
    phase = 0;
    host.querySelectorAll('.signal-stage').forEach((e) => e.classList.remove('tracing'));
    $('trace-step').textContent = 'Show me one learning step';
    $('trace-caption').textContent = "Follow this pattern from lights to knob change.";
  }

  function afterTraining(text: string) {
    last = null;
    cancelTrace();
    const correct = training.filter((ex) => predict(model, ex.input).prediction === ex.target).length;
    $('training-result').textContent = `${text} Practice set right now: ${correct}/${training.length}.`;
    $('test-result').textContent = '';
    draw();
  }

  host.querySelectorAll<HTMLButtonElement>('[data-led]').forEach((el, i) => (el.onclick = () => {
    input[i] = 1 - input[i];
    target = isShape(input, shapeById(shapeId));
    $<HTMLSelectElement>('pattern').value = 'custom';
    cancelTrace();
    draw();
  }));
  host.querySelectorAll<HTMLButtonElement>('[data-select]').forEach((el, i) => (el.onclick = () => { selected = i; draw(); }));
  host.querySelectorAll<HTMLInputElement>('[data-weight]').forEach((el, i) => (el.oninput = () => { model.weights[i] = Number(el.value); selected = i; cancelTrace(); draw(); }));
  $('bias').oninput = (e) => { model.bias = Number((e.target as HTMLInputElement).value); cancelTrace(); draw(); };
  $('learning-rate').onchange = (e) => { model.rate = Number((e.target as HTMLSelectElement).value); cancelTrace(); };
  $('teacher-answer').onchange = (e) => { target = Number((e.target as HTMLSelectElement).value) as 0 | 1; cancelTrace(); draw(); };
  $('pattern').onchange = (e) => {
    const value = (e.target as HTMLSelectElement).value;
    if (value === 'custom') return;
    input = [...shapeById(value as ShapeId).pixels];
    target = isShape(input, shapeById(shapeId));
    cancelTrace();
    draw();
  };
  $('target-shape').onchange = (e) => setShape((e.target as HTMLSelectElement).value as ShapeId);
  $('clear-leds').onclick = () => { input.fill(0); target = 0; $<HTMLSelectElement>('pattern').value = 'custom'; cancelTrace(); draw(); };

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
      $('trace-caption').textContent = `2. Add them all plus the bias: ${f(result.sum)}. That's ${result.sum >= 0 ? 'at or over' : 'under'} 0, so it says ${result.prediction}.`;
      $('trace-step').textContent = 'Next: check the answer';
    } else if (phase === 3) {
      $('trace-caption').textContent = `3. Answer ${target} − guess ${result.prediction} = error ${target - result.prediction}. ${target === result.prediction ? 'No error, so nothing will move.' : 'Every light that was on gets its knob nudged.'}`;
      $('trace-step').textContent = 'Turn the knobs';
    } else {
      last = learn(model, input, target);
      model = structuredClone(last.after);
      phase = 0;
      draw();
      $('trace-caption').textContent = `4. Done. ${last.error === 0 ? 'Nothing moved.' : `Every lit knob moved ${f(model.rate * last.error)}, and so did the bias.`} The guess up there already uses the new knobs.`;
      $('trace-step').textContent = 'Show me another step';
    }
  };

  $('train-pass').onclick = () => {
    const r = trainEpoch(model, training);
    model = r.model;
    history.push(r.mistakes);
    afterTraining(`Round ${history.length}: ${r.mistakes} mistake${r.mistakes === 1 ? '' : 's'} fixed along the way.`);
  };
  $('train-converge').onclick = () => {
    const left = MAX_PASSES - history.length;
    if (history.at(-1) === 0) { afterTraining('Already clean: the last round had zero mistakes.'); return; }
    if (left <= 0) { afterTraining(`That's ${MAX_PASSES} rounds, I'm stopping here.`); return; }
    const r = trainUntilConverged(model, training, left);
    model = r.model;
    history.push(...r.history);
    afterTraining(r.converged ? `Clean round after ${history.length} rounds total. Zero mistakes on the practice set.` : `Still making mistakes after ${history.length} rounds. Stopping here.`);
  };
  $('test-all').onclick = () => {
    const s = scoreDetector((x) => predict(model, x).prediction, shapeById(shapeId), training);
    $('test-result').innerHTML = `<strong>${(s.balanced * 100).toFixed(1)}% balanced score</strong> Caught ${s.found}/${s.shapeTotal} near-${shapeName()} patterns and said no to ${s.rejected}/${s.otherTotal} of everything else. On the ${s.seenTotal} patterns it practised: ${s.seenCorrect} right. On the ${s.unseenTotal} it never saw: ${s.unseenCorrect} right. Nailing practice doesn't mean it nails everything, that gap is the whole game in ML. (Nothing trains during this test.)`;
  };
  $('reset-perceptron').onclick = () => {
    model = createPerceptron();
    $<HTMLSelectElement>('learning-rate').value = '.2';
    last = null;
    history = [];
    $('test-result').textContent = '';
    cancelTrace();
    draw();
  };

  describeShapes();
  draw();
  Object.assign(window, {
    perceptronLab: {
      snapshot: () => ({ shape: shapeId, model: structuredClone(model), input: [...input], target, phase, rounds: history.length, history: [...history], last: structuredClone(last), prediction: predict(model, input), drawing: drawTest.pattern() }),
    },
  });
  return { shapeId: () => shapeId, model: () => model };
}

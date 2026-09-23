/** Tab 3 — "Thumbs up, thumbs down": reward-only learning (REINFORCE). */
import { createPolicy, confidence, sampleGuess, learnFromReward, type Policy, type RewardStep } from './reinforce';
import { createPerceptron, learn, type Perceptron } from './perceptron';
import { SIZE, shapeById, withArticle, isShape, detectionStream, scoreLinear, makeRng, type ShapeId } from './shapes';
import { mountDrawTest, miniGrid } from './draw-test';

const pct = (p: number) => `${Math.round(p * 100)}%`;
const SEED = 17;

interface Race { shape: ShapeId; trials: number; shadow: Perceptron; points: { t: number; reward: number; told: number }[] }

export function mountReward(host: HTMLElement, getShape: () => ShapeId) {
  let policy: Policy = createPolicy();
  let rng = makeRng(SEED);
  let stream = detectionStream(shapeById(getShape()), SEED);
  let current = stream();
  let guess = sampleGuess(policy, current, rng);
  let thumbs = { up: 0, down: 0 };
  let last: RewardStep | null = null;
  let race: Race | null = null;

  host.innerHTML = `
  <section class="bench reward-bench" aria-label="Reward learning bench">
    <div class="bench-input">
      <h2>It sees this</h2>
      <p>Tap lights to change it, or grab a new one. You decide what counts as right.</p>
      <div class="led-grid" id="reward-grid">${Array.from({ length: SIZE }, (_, i) => `<button class="led" data-rled="${i}" aria-label="Light ${i + 1}" aria-pressed="false"><span></span></button>`).join('')}</div>
      <button class="lesson-quiet" id="reward-next">Give me a new pattern</button>
    </div>
    <div class="bench-weights">
      <h2>It takes a guess</h2>
      <div class="guess-card" id="guess-card" aria-live="polite"></div>
      <div class="thumbs">
        <button class="thumb up" id="thumb-up" aria-label="Thumbs up, right answer">👍 <span>Nice</span></button>
        <button class="thumb down" id="thumb-down" aria-label="Thumbs down, wrong answer">👎 <span>Nope</span></button>
      </div>
      <p class="trace-caption" id="reward-caption" aria-live="polite">It has no idea what you want yet, so it's basically flipping a coin. Tell it how it did.</p>
    </div>
    <div class="bench-result">
      <h2>What just changed</h2>
      <div class="rule-formula small">Δknob = rate × reward × (guess − sureness) × light</div>
      <p>👍 is +1, 👎 is −1. The (guess − sureness) part is how surprised it was by its own guess. A shaky guess that gets rewarded moves the knobs a lot. A confident one barely moves them.</p>
      <div class="knob-picture"><span id="reward-knobs"></span><p id="reward-knob-note"></p></div>
      <p class="tally" id="reward-tally"></p>
      <button class="lesson-quiet" id="reward-reset">Wipe its memory</button>
    </div>
  </section>
  <section class="practice-section">
    <div>
      <h2>Too lazy to click? Auto mode.</h2>
      <p id="auto-copy"></p>
      <div class="practice-controls">
        <button class="lesson-primary" id="auto-50">Auto ×50</button>
        <button class="lesson-secondary" id="auto-500">Auto ×500</button>
      </div>
      <p id="auto-result" aria-live="polite"></p>
      <p class="plot-twist"><strong>Plot twist.</strong> I thought thumbs would be way slower than being told the answer. I measured it: nope, not reliably. With only yes or no, a 👎 basically <em>is</em> the answer ("not no" = yes). Reward learning gets painfully slow when there are tons of options, like chess moves, where a 👎 tells you almost nothing about which move was right.</p>
    </div>
    <div class="teach-side">
      <h3>Score on all 65,536 patterns</h3>
      <svg class="race" id="race" viewBox="0 0 320 170" role="img" aria-label="Balanced score over auto trials"></svg>
      <div class="race-key"><span><i class="k-reward"></i>Thumbs only</span><span><i class="k-told"></i>Told the answer (same patterns)</span></div>
    </div>
  </section>
  <section class="draw-panel" id="reward-draw"></section>`;

  const $ = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector('#' + id) as T;
  const drawTest = mountDrawTest($('reward-draw'), {
    id: 'rew',
    title: 'Draw something. What does it think?',
    hint: 'No coin flip and no learning here, just its honest best guess from the knobs you shaped.',
    evaluate: (p) => {
      const c = confidence(policy, p);
      const yes = c >= 0.5;
      return `<strong class="${yes ? 'yes' : 'no'}">Probably ${yes ? 'yes' : 'no'}</strong><span>${pct(yes ? c : 1 - c)} sure</span><small>${Math.abs(c - 0.5) < 0.1 ? "It's on the fence. Give it more thumbs." : 'Built entirely from your thumbs.'}</small>`;
    },
  });

  function newPattern(p?: number[]) {
    current = p ?? stream();
    guess = sampleGuess(policy, current, rng);
  }

  function draw() {
    host.querySelectorAll<HTMLButtonElement>('[data-rled]').forEach((el, i) => {
      el.classList.toggle('on', !!current[i]);
      el.setAttribute('aria-pressed', String(!!current[i]));
    });
    const c = confidence(policy, current);
    const sure = guess ? c : 1 - c;
    $('guess-card').innerHTML = `<span>I think:</span><strong class="${guess ? 'yes' : 'no'}">${guess ? 'Yes' : 'No'}</strong><span>${pct(sure)} sure${Math.abs(c - 0.5) < 0.05 ? ' (so, a coin flip)' : ''}</span>`;
    $('reward-knobs').innerHTML = miniGrid(policy.weights, 'signed', 'big');
    $('reward-knob-note').textContent = `Knobs right now. Bias ${policy.bias >= 0 ? '+' : ''}${policy.bias.toFixed(2)}. Green = pushes toward yes.`;
    $('reward-tally').textContent = `Your thumbs so far: ${thumbs.up} 👍 · ${thumbs.down} 👎`;
    $('auto-copy').textContent = `Auto gives the thumbs for you using one rule: "is it ${withArticle(shapeById(getShape()).name)}?" (the shape picked in the first tab, one light off still counts). Half the patterns are near-copies of the shape, half are random junk. Meanwhile I train a told-the-answer machine on the exact same patterns so you can compare.`;
    drawRace();
    drawTest.refresh();
  }

  function give(reward: 1 | -1) {
    const before = confidence(policy, current);
    last = learnFromReward(policy, current, guess, reward);
    policy = last.after;
    const after = confidence(policy, current);
    reward > 0 ? thumbs.up++ : thumbs.down++;
    const word = guess ? 'yes' : 'no';
    const b = guess ? before : 1 - before, a = guess ? after : 1 - after;
    $('reward-caption').textContent = `${reward > 0 ? '👍' : '👎'} on "${word}": for this pattern, "${word}" went from ${pct(b)} to ${pct(a)}. Every lit light's knob moved ${Math.abs(last.deltas.find((d) => d !== 0) ?? 0).toFixed(2)}. New pattern loaded.`;
    newPattern();
    draw();
  }

  function scorePoint(r: Race) {
    const shape = shapeById(r.shape);
    r.points.push({
      t: r.trials,
      reward: scoreLinear(policy.weights, policy.bias, shape, [], true).balanced,
      told: scoreLinear(r.shadow.weights, r.shadow.bias, shape).balanced,
    });
  }

  function auto(n: number) {
    const shapeId = getShape();
    const shape = shapeById(shapeId);
    if (!race || race.shape !== shapeId) {
      stream = detectionStream(shape, SEED);
      race = { shape: shapeId, trials: 0, shadow: createPerceptron(), points: [] };
      scorePoint(race);
    }
    for (let i = 0; i < n; i++) {
      const x = stream();
      const truth = isShape(x, shape);
      const g = sampleGuess(policy, x, rng);
      policy = learnFromReward(policy, x, g, g === truth ? 1 : -1).after;
      race.shadow = learn(race.shadow, x, truth).after;
      race.trials++;
      if (race.trials % 10 === 0) scorePoint(race);
    }
    const p = race.points.at(-1)!;
    $('auto-result').textContent = `${race.trials} auto trials on "${shape.name}". Thumbs-only: ${pct(p.reward)}. Told the answer: ${pct(p.told)}. (Balanced score, so "always say no" would get 50%, not 99.97%.)`;
    newPattern();
    draw();
  }

  function drawRace() {
    const svg = $('race');
    const pts = race?.points ?? [];
    const W = 320, H = 170, L = 30, B = 22, T = 8, R = 8;
    const maxT = Math.max(50, ...pts.map((p) => p.t));
    const x = (t: number) => L + (t / maxT) * (W - L - R);
    const y = (v: number) => T + (1 - (v - 0.4) / 0.6) * (H - T - B);
    const line = (k: 'reward' | 'told') => pts.map((p) => `${x(p.t).toFixed(1)},${y(Math.max(0.4, p[k])).toFixed(1)}`).join(' ');
    svg.innerHTML = `${[0.5, 0.75, 1].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 5}" y="${y(v) + 3}" text-anchor="end">${v * 100}%</text>`).join('')}
      <text x="${W - R}" y="${H - 5}" text-anchor="end">${maxT} trials</text><text x="${L}" y="${H - 5}">0</text>
      ${pts.length > 1 ? `<polyline class="told" points="${line('told')}"/><polyline class="reward" points="${line('reward')}"/>` : `<text x="${(L + W) / 2}" y="${H / 2}" text-anchor="middle" class="empty">Hit Auto to start the race</text>`}`;
  }

  host.querySelectorAll<HTMLButtonElement>('[data-rled]').forEach((el, i) => (el.onclick = () => {
    const p = [...current];
    p[i] = 1 - p[i];
    newPattern(p);
    draw();
  }));
  $('reward-next').onclick = () => { newPattern(); draw(); };
  $('thumb-up').onclick = () => give(1);
  $('thumb-down').onclick = () => give(-1);
  $('auto-50').onclick = () => auto(50);
  $('auto-500').onclick = () => auto(500);
  $('reward-reset').onclick = () => {
    policy = createPolicy();
    rng = makeRng(SEED);
    stream = detectionStream(shapeById(getShape()), SEED);
    thumbs = { up: 0, down: 0 };
    last = null;
    race = null;
    $('auto-result').textContent = '';
    $('reward-caption').textContent = 'Memory wiped. Back to coin flips.';
    newPattern();
    draw();
  };

  newPattern(current);
  draw();
  Object.assign(window, { rewardLab: { snapshot: () => ({ policy: structuredClone(policy), current: [...current], guess, thumbs: { ...thumbs }, race: race && { shape: race.shape, trials: race.trials, points: race.points.slice(-1) }, drawing: drawTest.pattern() }) } });
  return { refresh: draw };
}

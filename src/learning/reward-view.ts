/**
 * Tab 3 — "Thumbs up, thumbs down": reward-only learning (REINFORCE), told
 * in four short chapters. The dice roll behind every guess, the knobs each
 * thumb moved, and a measured race showing what happens when one thumb has
 * to cover five guesses (credit assignment).
 */
import { createPolicy, confidence, rollGuess, sampleGuess, learnFromReward, learnFromBatch, type Policy, type RewardStep } from './reinforce';
import { createPerceptron, learn, type Perceptron } from './perceptron';
import { SIZE, shapeById, withArticle, isShape, detectionStream, scoreLinear, makeRng, type ShapeId } from './shapes';
import { mountDrawTest, miniGrid } from './draw-test';

const pct = (p: number) => `${Math.round(p * 100)}%`;
const SEED = 17;
const BATCH = 5;
const BLAME_SEEDS = [SEED, SEED + 1, SEED + 2];

const chapterHead = (i: number, title: string, lede: string) =>
  `<header class="chapter-head"><span class="chapter-num" aria-hidden="true">${i}</span><div><h2>${title}</h2><p>${lede}</p></div></header>`;
const CHAPTERS: [string, string][] = [['rw-1', 'It guesses, you judge'], ['rw-2', 'Auto mode'], ['rw-3', 'Who gets the blame?'], ['rw-4', 'What does it think?']];

interface Blame { policy: Policy; rng: () => number; stream: () => number[]; pending: { input: number[]; guess: 0 | 1 }[] }
interface Race {
  shape: ShapeId;
  trials: number;
  shadow: Perceptron;
  blame: Blame[];
  points: { t: number; reward: number; told: number; blame: number[] }[];
}

export function mountReward(host: HTMLElement, getShape: () => ShapeId) {
  let policy: Policy = createPolicy();
  let rng = makeRng(SEED);
  let stream = detectionStream(shapeById(getShape()), SEED);
  let current = stream();
  let roll = rollGuess(policy, current, rng);
  let thumbs = { up: 0, down: 0 };
  let history: number[] = [];
  let last: RewardStep | null = null;
  let race: Race | null = null;

  host.innerHTML = `
  <nav class="chapter-strip" aria-label="Chapters">${CHAPTERS.map(([id, t], i) => `<a href="#${id}"><b>${i + 1}</b>${t}</a>`).join('')}</nav>
  <section class="chapter" id="rw-1">
    ${chapterHead(1, 'It guesses. You judge.', 'Same knobs, but now nobody tells it the answer. It takes a guess, you give it a 👍 or a 👎, and that’s all it ever gets. You decide what counts as right. Try thumbs-upping only Ls.')}
    <section class="bench reward-bench" aria-label="Reward learning bench">
      <div class="bench-input">
        <h3>It sees this</h3>
        <p>Tap lights to change it, or grab a new one.</p>
        <div class="led-grid" id="reward-grid">${Array.from({ length: SIZE }, (_, i) => `<button class="led" data-rled="${i}" aria-label="Light ${i + 1}" aria-pressed="false"><span></span></button>`).join('')}</div>
        <button class="lesson-quiet" id="reward-next">Give me a new pattern</button>
      </div>
      <div class="bench-weights">
        <h3>It rolls the dice</h3>
        <div class="guess-card" id="guess-card" aria-live="polite"></div>
        <div class="thumbs">
          <button class="thumb up" id="thumb-up" aria-label="Thumbs up, right answer">👍 <span>Nice</span></button>
          <button class="thumb down" id="thumb-down" aria-label="Thumbs down, wrong answer">👎 <span>Nope</span></button>
        </div>
        <p class="trace-caption" id="reward-caption" aria-live="polite">It has no idea what you want yet, so it's a coin flip. Tell it how it did.</p>
      </div>
      <div class="bench-result">
        <h3>What your thumb just did</h3>
        <div class="rule-formula small">Δknob = rate × reward × (guess − sureness) × light</div>
        <div class="knob-pair">
          <figure><span id="reward-deltas"></span><figcaption id="reward-delta-note">Knobs your last thumb moved</figcaption></figure>
          <figure><span id="reward-knobs"></span><figcaption>All knobs right now</figcaption></figure>
        </div>
        <p class="knob-key"><i class="k-pos"></i>pushes toward yes <i class="k-neg"></i>pushes toward no. Only lit lights ever move.</p>
        <div class="reward-strip" id="reward-strip" aria-label="Your last thumbs"></div>
        <p class="tally" id="reward-tally"></p>
        <button class="lesson-quiet" id="reward-reset">Wipe its memory</button>
      </div>
    </section>
  </section>

  <section class="chapter" id="rw-2">
    <div class="practice-section">
      <div>
        ${chapterHead(2, 'Too lazy to click? Auto mode.', 'Auto gives the thumbs for you and races three learners on the same kind of patterns.')}
        <p id="auto-copy"></p>
        <div class="practice-controls">
          <button class="lesson-primary" id="auto-50">Auto ×50</button>
          <button class="lesson-secondary" id="auto-500">Auto ×500</button>
          <button class="lesson-secondary" id="auto-3000">Auto ×3000</button>
        </div>
        <p id="auto-result" aria-live="polite"></p>
        <p class="plot-twist"><strong>Plot twist.</strong> I thought thumbs would be way slower than being told the answer. I measured it: nope, not reliably, when there's one thumb per guess. With only yes or no, a 👎 basically <em>is</em> the answer ("not no" = yes). Chapter 3 is where thumbs really hurt.</p>
      </div>
      <div class="teach-side">
        <h3>Score on all 65,536 patterns</h3>
        <svg class="race" id="race" viewBox="0 0 320 170" role="img" aria-label="Balanced score over auto trials for three learners"></svg>
        <div class="race-key"><span><i class="k-reward"></i>👍/👎 every guess</span><span><i class="k-told"></i>Told the answer</span><span><i class="k-blame"></i>One 👍/👎 per 5 guesses (3 tries)</span></div>
      </div>
    </div>
  </section>

  <section class="chapter" id="rw-3">
    <div class="practice-section">
      <div>
        ${chapterHead(3, 'Who gets the blame?', 'Now it guesses five times and only then gets one thumb: 👍 if all five were right, 👎 if any was wrong. Which guess was the bad one? It has no idea.')}
        <p>So the 👎 gets smeared over all five guesses, the right ones too. That's called the <strong>credit assignment problem</strong>, and it's the real reason reward learning is hard. A chess bot that loses after 40 moves has the same headache: which move lost it?</p>
        <p>What I measured, 3,000 guesses each, three shapes, three seeds: <strong>one thumb per guess reached 99%+ in all 9 runs. One thumb per five guesses got stuck at a coin flip (50%) in 6 of 9.</strong> Why stuck: once it gets confident, (guess − sureness) is almost 0, so even a 👎 barely turns a knob. The other 3 runs got lucky early and made it.</p>
        <p>That's the fly's life too. A meal is its 👍, and it only comes after a whole walk of turns. <a href="https://karpathy.github.io/2016/05/31/rl/" target="_blank" rel="noreferrer">Karpathy's "Pong from Pixels" ↗</a> explains this beautifully.</p>
      </div>
      <div class="blame-demo" id="blame-demo" aria-label="Five guesses sharing one thumb"></div>
    </div>
  </section>
  <section class="chapter draw-panel" id="rw-4"></section>`;

  const $ = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector('#' + id) as T;
  const drawTest = mountDrawTest($('rw-4'), {
    id: 'rew',
    title: '<span class="chapter-num" aria-hidden="true">4</span>Draw something. What does it think?',
    hint: 'No dice and no learning here, just its honest best guess from the knobs your thumbs shaped.',
    evaluate: (p) => {
      const c = confidence(policy, p);
      const yes = c >= 0.5;
      return `<strong class="${yes ? 'yes' : 'no'}">Probably ${yes ? 'yes' : 'no'}</strong><span>${pct(yes ? c : 1 - c)} sure</span><small>${Math.abs(c - 0.5) < 0.1 ? "It's on the fence. Give it more thumbs." : 'Built entirely from thumbs.'}</small>`;
    },
  });

  function newPattern(p?: number[]) {
    current = p ?? stream();
    roll = rollGuess(policy, current, rng);
  }

  function drawGuess() {
    const c = roll.confidence, g = roll.guess;
    const sure = g ? c : 1 - c;
    const explored = sure < 0.5 - 1e-9;
    // Bar: "no" on the left (width 1 − c), "yes" on the right. The roll lands at 1 − roll, so it's in the yes part exactly when roll < c.
    const at = (1 - roll.roll) * 100;
    $('guess-card').innerHTML = `<div class="guess-line"><span>I think:</span><strong class="${g ? 'yes' : 'no'}">${g ? 'Yes' : 'No'}</strong></div>
      <div class="sure-bar" role="img" aria-label="${pct(1 - c)} no, ${pct(c)} yes, dice landed in the ${g ? 'yes' : 'no'} part">
        <span class="no-part" style="width:${((1 - c) * 100).toFixed(1)}%">${1 - c >= 0.16 ? `No ${pct(1 - c)}` : ''}</span><span class="yes-part">${c >= 0.16 ? `Yes ${pct(c)}` : ''}</span>
        <i class="dice" style="left:${at.toFixed(1)}%"><b>🎲</b></i>
      </div>
      <p class="dice-note">${Math.abs(c - 0.5) < 0.03 ? 'Coin flip: it has no clue yet.' : explored ? `<b>It went with the less likely answer.</b> That's exploring: without the occasional long shot it would never find out it's wrong.` : `The dice landed in the ${g ? 'yes' : 'no'} part, ${pct(sure)} of the bar.`}</p>`;
  }

  function drawKnobs() {
    $('reward-knobs').innerHTML = miniGrid(policy.weights, 'signed', 'big');
    if (last) {
      $('reward-deltas').innerHTML = miniGrid(last.deltas, 'signed', 'big');
      const moved = Math.abs(last.deltas.find((d) => d !== 0) ?? 0);
      $('reward-delta-note').textContent = moved ? `Your last ${last.reward > 0 ? '👍' : '👎'} moved each lit knob ${moved.toFixed(2)}` : 'Your last thumb moved nothing';
    } else {
      $('reward-deltas').innerHTML = miniGrid(new Array(SIZE).fill(0), 'signed', 'big');
      $('reward-delta-note').textContent = 'Give a thumb to see what moves';
    }
    $('reward-strip').innerHTML = history.slice(-40).map((r) => `<i class="${r > 0 ? 'up' : 'down'}"></i>`).join('') || '<span>Your thumbs will line up here.</span>';
    $('reward-tally').textContent = `Your thumbs so far: ${thumbs.up} 👍 · ${thumbs.down} 👎`;
  }

  function drawBlameDemo() {
    // A tiny, fixed illustration of chapter 3: five guesses, one thumb, blame smeared over all of them.
    const shape = shapeById(getShape());
    const demo = detectionStream(shape, 99);
    const items = Array.from({ length: BATCH }, (_, i) => { const x = demo(); const truth = isShape(x, shape); return { x, guess: (i === 3 ? 1 - truth : truth) as 0 | 1, truth }; });
    $('blame-demo').innerHTML = `<p class="blame-title">Five guesses, one thumb</p>
      <div class="blame-row">${items.map((it) => `<figure class="${it.guess === it.truth ? 'right' : 'wrong'}">${miniGrid(it.x)}<figcaption>said ${it.guess ? 'yes' : 'no'}<b>${it.guess === it.truth ? 'right' : 'wrong'}</b></figcaption></figure>`).join('')}</div>
      <div class="blame-thumb">👎 <span>for all five</span></div>
      <p class="blame-note">Only guess 4 was wrong (I can see that, the learner can't). All five get pushed away from what they said, including the four right ones.</p>`;
  }

  function draw() {
    host.querySelectorAll<HTMLButtonElement>('[data-rled]').forEach((el, i) => {
      el.classList.toggle('on', !!current[i]);
      el.setAttribute('aria-pressed', String(!!current[i]));
    });
    drawGuess();
    drawKnobs();
    $('auto-copy').textContent = `Auto uses one rule for the thumbs: "is it ${withArticle(shapeById(getShape()).name)}?" (the shape picked in the first tab, one light off still counts). Half the patterns are near-copies of the shape, half are random junk. Racing: the thumbs learner above (one thumb per guess), a told-the-answer machine on the same patterns, and three learners that only get one thumb per five guesses.`;
    drawRace();
    drawBlameDemo();
    drawTest.refresh();
  }

  function give(reward: 1 | -1) {
    const before = confidence(policy, current);
    last = learnFromReward(policy, current, roll.guess, reward);
    policy = last.after;
    const after = confidence(policy, current);
    reward > 0 ? thumbs.up++ : thumbs.down++;
    history.push(reward);
    const word = roll.guess ? 'yes' : 'no';
    const b = roll.guess ? before : 1 - before, a = roll.guess ? after : 1 - after;
    $('reward-caption').textContent = `${reward > 0 ? '👍' : '👎'} on "${word}": for that pattern, "${word}" went from ${pct(b)} to ${pct(a)}. New pattern loaded.`;
    newPattern();
    draw();
  }

  function newRace(shapeId: ShapeId): Race {
    const shape = shapeById(shapeId);
    return {
      shape: shapeId,
      trials: 0,
      shadow: createPerceptron(),
      blame: BLAME_SEEDS.map((s) => ({ policy: createPolicy(), rng: makeRng(s + 1000), stream: detectionStream(shape, s + 1000), pending: [] })),
      points: [],
    };
  }

  function scorePoint(r: Race) {
    const shape = shapeById(r.shape);
    r.points.push({
      t: r.trials,
      reward: scoreLinear(policy.weights, policy.bias, shape, [], true).balanced,
      told: scoreLinear(r.shadow.weights, r.shadow.bias, shape).balanced,
      blame: r.blame.map((b) => scoreLinear(b.policy.weights, b.policy.bias, shape, [], true).balanced),
    });
  }

  function auto(n: number) {
    const shapeId = getShape();
    const shape = shapeById(shapeId);
    if (!race || race.shape !== shapeId) {
      stream = detectionStream(shape, SEED);
      race = newRace(shapeId);
      scorePoint(race);
    }
    const every = n > 500 ? 50 : 10;
    for (let i = 0; i < n; i++) {
      const x = stream();
      const truth = isShape(x, shape);
      const g = sampleGuess(policy, x, rng);
      policy = learnFromReward(policy, x, g, g === truth ? 1 : -1).after;
      race.shadow = learn(race.shadow, x, truth).after;
      for (const b of race.blame) {
        const bx = b.stream();
        b.pending.push({ input: bx, guess: sampleGuess(b.policy, bx, b.rng) });
        if (b.pending.length === BATCH) {
          const allRight = b.pending.every((e) => e.guess === isShape(e.input, shape));
          b.policy = learnFromBatch(b.policy, b.pending, allRight ? 1 : -1);
          b.pending = [];
        }
      }
      race.trials++;
      if (race.trials % every === 0) scorePoint(race);
    }
    const p = race.points.at(-1)!;
    $('auto-result').innerHTML = `<b>${race.trials} guesses</b> on "${shape.name}". One thumb per guess: <b>${pct(p.reward)}</b>. Told the answer: <b>${pct(p.told)}</b>. One thumb per five: <b>${p.blame.map(pct).join(', ')}</b>. (Balanced score, so "always say no" gets 50%, not 99.97%.)`;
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
    const line = (get: (p: Race['points'][number]) => number) => pts.map((p) => `${x(p.t).toFixed(1)},${y(Math.max(0.4, get(p))).toFixed(1)}`).join(' ');
    svg.innerHTML = `${[0.5, 0.75, 1].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 5}" y="${y(v) + 3}" text-anchor="end">${v * 100}%</text>`).join('')}
      <text x="${W - R}" y="${H - 5}" text-anchor="end">${maxT} guesses</text><text x="${L}" y="${H - 5}">0</text>
      ${pts.length > 1
        ? `${BLAME_SEEDS.map((_, i) => `<polyline class="blame" points="${line((p) => p.blame[i])}"/>`).join('')}<polyline class="told" points="${line((p) => p.told)}"/><polyline class="reward" points="${line((p) => p.reward)}"/>`
        : `<text x="${(L + W) / 2}" y="${H / 2}" text-anchor="middle" class="empty">Hit Auto to start the race</text>`}`;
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
  $('auto-3000').onclick = () => auto(3000);
  $('reward-reset').onclick = () => {
    policy = createPolicy();
    rng = makeRng(SEED);
    stream = detectionStream(shapeById(getShape()), SEED);
    thumbs = { up: 0, down: 0 };
    history = [];
    last = null;
    race = null;
    $('auto-result').textContent = '';
    $('reward-caption').textContent = 'Memory wiped. Back to coin flips.';
    newPattern();
    draw();
  };

  newPattern(current);
  draw();
  Object.assign(window, {
    rewardLab: {
      snapshot: () => ({
        policy: structuredClone(policy), current: [...current], guess: roll.guess, roll: roll.roll, thumbs: { ...thumbs },
        race: race && { shape: race.shape, trials: race.trials, points: race.points.slice(-1) }, drawing: drawTest.pattern(),
      }),
    },
  });
  return { refresh: draw };
}

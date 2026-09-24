/**
 * Tab 3 — "Thumbs up, thumbs down": reward-only learning (REINFORCE),
 * told one visible guess and one visible nudge at a time.
 */
import {
  createPolicy, confidence, rollGuess, learnFromReward, learnFromBatch, recordJudgedStep, movingAverage, rankCandidates,
  type Policy, type RewardStep, type JudgedRewardStep,
} from './reinforce';
import { createPerceptron, learn, type Perceptron } from './perceptron';
import {
  SIZE, SHAPES, shapeById, withArticle, isShape, detectionStream, scoreLinear, makeRng,
  type ShapeId, type DetectionScore,
} from './shapes';
import { mountDrawTest, miniGrid } from './draw-test';

const pct = (p: number) => `${Math.round(p * 100)}%`;
const SEED = 17;
const BATCH = 5;
const BLAME_SEEDS = [SEED, SEED + 1, SEED + 2];
const SPEEDS = {
  slow: { pattern: 900, guess: 900, judge: 900, update: 1100 },
  normal: { pattern: 360, guess: 450, judge: 500, update: 600 },
  fast: { pattern: 70, guess: 90, judge: 100, update: 120 },
} as const;
type Speed = keyof typeof SPEEDS;
type AutoPhase = 'idle' | 'pattern' | 'guess' | 'judge' | 'update';

const chapterHead = (i: number, title: string, lede: string) =>
  `<header class="chapter-head"><span class="chapter-num" aria-hidden="true">${i}</span><div><h2>${title}</h2><p>${lede}</p></div></header>`;
const CHAPTERS: [string, string][] = [
  ['rw-1', 'It guesses, you judge'], ['rw-2', 'Auto mode'], ['rw-3', 'Who gets the blame?'],
  ['rw-4', 'What does it think?'], ['rw-5', 'Where is this used?'],
];

interface Blame { policy: Policy; rng: () => number; stream: () => number[]; pending: { input: number[]; guess: 0 | 1 }[] }
interface RacePoint { t: number; reward: number; told: number; blame: number[] }
interface Race {
  shape: ShapeId;
  trials: number;
  shadow: Perceptron;
  blame: Blame[];
  points: RacePoint[];
}
interface AutoRun {
  kind: 'slow' | 'skip';
  target: number;
  paused: boolean;
  handle: number;
  usesAnimationFrame: boolean;
}

export function mountReward(host: HTMLElement, getShape: () => ShapeId) {
  let activeShape = getShape();
  let policy: Policy = createPolicy();
  let rng = makeRng(SEED);
  let stream = detectionStream(shapeById(activeShape), SEED);
  let current = stream();
  let roll = rollGuess(policy, current, rng);
  let thumbs = { up: 0, down: 0 };
  let history: number[] = [];
  let last: RewardStep | null = null;
  let race: Race | null = null;
  let latestScore: DetectionScore | null = null;
  let autoStep: JudgedRewardStep | null = null;
  let autoPhase: AutoPhase = 'idle';
  let autoRecent: boolean[] = [];
  let autoMessage = 'Fresh knobs. Tap “Next step” to present it yourself, or Play to let it run.';
  let speed: Speed = 'normal';
  let run: AutoRun | null = null;
  let autoFlashes = new Map<number, 'up' | 'down'>();
  let secretRevealed = false;
  /** The tab-1 shape last seen, so a secret picked here isn't mistaken for a tab-1 change. */
  let globalShape = activeShape;
  /** The room picked this secret on the spot, instead of it coming from tab 1. */
  let roomPicked = false;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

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

  <section class="chapter reward-auto-chapter" id="rw-2">
    ${chapterHead(2, 'Auto mode, one guess at a time.', 'You were the judge a minute ago. Now a robot judge with a secret does it. I’ll leave every step on screen long enough to point at it.')}
    <div class="reward-secret" id="reward-secret"></div>
    <div class="reward-room">
      <p><strong>Let’s play a game!</strong> Pick one of these in secret, tap it, and let’s see if it can figure out which one.</p>
      <div class="room-picks" role="group" aria-label="Pick the secret shape">${SHAPES.map((s) => `<button data-room-pick="${s.id}" aria-pressed="false" aria-label="Make ${s.name} the secret">${miniGrid(s.pixels)}<span>${s.name}</span></button>`).join('')}</div>
    </div>
    <div class="auto-dock reward-auto-dock">
      <div class="auto-controls">
        <button class="lesson-primary" id="auto-next">Next step</button>
        <button class="lesson-primary" id="auto-play">Play</button>
        <button class="lesson-secondary" id="reward-auto-pause" hidden disabled>Pause</button>
        <button class="lesson-secondary" id="reward-auto-stop" hidden disabled>Stop</button>
        <button class="lesson-secondary auto-skip" id="auto-skip">Skip to 3,000</button>
        <div class="reward-options"><div class="speed" role="group" aria-label="Playback speed">${(['slow', 'normal', 'fast'] as Speed[]).map((s) => `<button data-reward-speed="${s}" aria-pressed="${s === speed}">${s[0].toUpperCase() + s.slice(1)}</button>`).join('')}</div></div>
      </div>
      <p class="auto-status" id="auto-status" aria-live="polite"></p>
      <div class="reward-auto-layout">
        <div class="reward-auto-stage" id="reward-auto-stage" aria-live="polite"></div>
        <div class="reward-race-panel">
          <h3>The same stream, four ways</h3>
          <svg class="race" id="race" viewBox="0 0 360 220" role="img" aria-label="How often each learner is right as guesses increase"></svg>
          <p class="race-winner" id="race-winner" hidden></p>
          <details class="race-details"><summary>What the lines mean</summary><div class="race-explain">
            <p><i class="k-reward"></i><strong>Green</strong> gets one 👍/👎 after every guess.</p>
            <p><i class="k-told"></i><strong>Blue</strong> is a cheat that’s told the right answer every time.</p>
            <p><i class="k-blame"></i><strong>Three faded lines</strong> get only one thumb per five guesses, so they can’t tell which guess was wrong.</p>
          </div></details>
        </div>
      </div>
      <div class="auto-tally">
        <strong id="auto-tally">No guesses yet.</strong>
        <div class="reward-strip" id="auto-strip" aria-label="Recent automatic thumbs"></div>
      </div>
      <div class="reward-learned" id="reward-learned"></div>
      <div class="reward-mind" id="reward-mind" aria-live="polite"></div>
    </div>
    <p class="plot-twist"><strong>Plot twist.</strong> I thought thumbs would be way slower than being told the answer. I measured it: nope, not reliably, when there’s one thumb per guess. With only yes or no, a 👎 almost gives the answer away. Chapter 3 is where thumbs really hurt.</p>
  </section>

  <section class="chapter" id="rw-3">
    <div class="practice-section">
      <div>
        ${chapterHead(3, 'Who gets the blame?', 'Now it guesses five times and only then gets one thumb: 👍 if all five were right, 👎 if any was wrong. Which guess was the bad one? It has no idea.')}
        <p>So the 👎 gets smeared over all five guesses, the right ones too. That’s called the <strong>credit assignment problem</strong>, and it’s the real reason reward learning is hard. A chess bot that loses after 40 moves has the same headache: which move lost it?</p>
        <p>What I measured, 3,000 guesses each, three shapes, three seeds: <strong>one thumb per guess reached 99%+ in all 9 runs. One thumb per five guesses got stuck at a coin flip (50%) in 6 of 9.</strong> Why stuck: once it gets confident, (guess − sureness) is almost 0, so even a 👎 barely turns a knob. The other 3 runs got lucky early and made it.</p>
        <p>That’s the fly’s life too. A meal is its 👍, and it only comes after a whole walk of turns. <a href="https://karpathy.github.io/2016/05/31/rl/" target="_blank" rel="noreferrer">Karpathy’s “Pong from Pixels” ↗</a> explains this beautifully.</p>
      </div>
      <div class="blame-demo" id="blame-demo" aria-label="Five guesses sharing one thumb"></div>
    </div>
  </section>
  <section class="chapter draw-panel" id="rw-4"></section>
  <section class="chapter reward-uses" id="rw-5">
    ${chapterHead(5, 'Where is this used?', 'The pattern changes. The move you just watched stays the same: try something, get a reward, nudge the knobs.')}
    <div class="reward-use-grid">
      <article><h3>Chatbots</h3><p>People rate answers 👍 or 👎. Those ratings become a reward signal, and the model gets nudged toward answers people liked. That’s RLHF. Same move, billions of knobs.</p></article>
      <article><h3>Game AIs like AlphaGo</h3><p>A whole game can run for around 200 moves before the final win or loss arrives. That’s chapter 3’s blame problem, but huge.</p></article>
      <article><h3>Recommendation feeds</h3><p>Watching can act like a 👍. Skipping can act like a 👎. The feed nudges what it shows next.</p></article>
      <article><h3>Robots learning to walk</h3><p>The reward can be how far the robot got. Each try nudges the moves that made progress more likely.</p></article>
      <article><h3>My fly</h3><p>Food is its 👍. Bitter is its 👎. It nudges real mushroom-body synapses instead of these sixteen knobs.</p><a href="#arena">Go watch the fly ↗</a></article>
      <article class="menace-card"><h3>Matchboxes before screens</h3><p>Donald Michie’s MENACE (1961) learned noughts and crosses with 304 matchboxes of coloured beads. A win added 3 beads to each move it played, a draw added 1, and a loss removed the bead played. Same idea as my knobs, with beads.</p><a href="https://en.wikipedia.org/wiki/Matchbox_Educable_Noughts_and_Crosses_Engine" target="_blank" rel="noreferrer">Read about MENACE ↗</a></article>
    </div>
  </section>`;

  const $ = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector('#' + id) as T;
  const drawTest = mountDrawTest($('rw-4'), {
    id: 'rew',
    title: '<span class="chapter-num" aria-hidden="true">4</span>Draw something. What does it think?',
    hint: 'Nothing learns here. Give it thumbs in 1 or run Auto in 2 first, then draw something and see if it says YES. Fresh knobs means 50/50 on everything.',
    evaluate: (p) => {
      const c = confidence(policy, p);
      const yes = c >= 0.5;
      return `<strong class="${yes ? 'yes' : 'no'}">Probably ${yes ? 'yes' : 'no'}</strong><span>${pct(yes ? c : 1 - c)} sure</span><small>${Math.abs(c - 0.5) < 0.1 ? "It’s on the fence. Give it more thumbs." : 'Built entirely from thumbs.'}</small>`;
    },
  });

  function newPattern(p?: number[]) {
    current = p ?? stream();
    roll = rollGuess(policy, current, rng);
  }

  const dieIcon = () => `<svg class="die-icon" viewBox="0 0 20 20" aria-hidden="true"><rect x="1.5" y="1.5" width="17" height="17" rx="4"/><circle cx="6" cy="6" r="1.3"/><circle cx="14" cy="6" r="1.3"/><circle cx="10" cy="10" r="1.3"/><circle cx="6" cy="14" r="1.3"/><circle cx="14" cy="14" r="1.3"/></svg>`;

  function decisionVisual(c: number, dice: number, guess: 0 | 1) {
    const explored = (guess ? c : 1 - c) < 0.5 - 1e-9;
    const below = dice < c;
    return `<div class="decision-sequence">
      <div class="probability-read"><span class="decision-label">How sure</span><div class="probability-bar" role="img" aria-label="${pct(c)} chance of YES and ${pct(1 - c)} chance of NO"><i class="yes-chance" style="width:${(c * 100).toFixed(1)}%"></i><i class="no-chance"></i></div><p><strong>${pct(c)}</strong> chance of YES</p></div>
      <div class="dice-read"><span class="decision-label">Dice roll</span><div class="dice-track" role="img" aria-label="Dice rolled ${dice.toFixed(2)}; YES cutoff is ${c.toFixed(2)}"><i class="yes-zone" style="width:${(c * 100).toFixed(1)}%"></i><i class="dice-cut" style="left:${(c * 100).toFixed(1)}%"></i><i class="roll-pin" style="left:${(dice * 100).toFixed(1)}%">${dieIcon()}</i></div><p>${dice.toFixed(2)} ${below ? 'below' : 'above'} the ${c.toFixed(2)} cutoff</p></div>
      <div class="guess-decision ${guess ? 'yes' : 'no'}"><span class="decision-label">Decision</span><strong>${guess ? 'YES' : 'NO'}</strong></div>
      <p class="decision-why">It’s ${pct(c)} sure of YES. Dice says ${dice.toFixed(2)}. That’s ${below ? 'below' : 'above'} ${c.toFixed(2)}, so this time it says ${guess ? 'YES' : 'NO'}.${explored ? ' That’s exploring: it picked the less likely answer.' : ''}</p>
    </div>`;
  }

  function drawGuess() {
    $('guess-card').innerHTML = decisionVisual(roll.confidence, roll.roll, roll.guess);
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

  function drawSecret() {
    const shape = shapeById(activeShape);
    host.querySelectorAll<HTMLButtonElement>('[data-room-pick]').forEach((b) => b.setAttribute('aria-pressed', String(roomPicked && b.dataset.roomPick === activeShape)));
    if (secretRevealed) {
      $('reward-secret').classList.add('is-revealed');
      $('reward-secret').innerHTML = `<div class="secret-punchline"><span>It was:</span><h3>Is it ${withArticle(shape.name)}?</h3><strong>It worked that out from thumbs alone.</strong></div><figure>${miniGrid(shape.pixels, 'bright', 'big')}<figcaption>The secret the machine never saw</figcaption></figure>`;
      return;
    }
    $('reward-secret').classList.remove('is-revealed');
    if (roomPicked) {
      $('reward-secret').innerHTML = `<div class="secret-intro"><p>You picked. It’s face-down.</p><h3>Can it figure out what you picked?</h3><p>It never sees your pick. It says YES or NO to random patterns and the judge gives one thumb. Watch the bars below, one should pull ahead.</p></div><div class="secret-back"><i class="secret-lock" aria-hidden="true"></i><strong>Locked in.</strong><span>It only gets thumbs.</span><button class="lesson-secondary" id="secret-reveal">Reveal the secret</button></div>`;
      $<HTMLButtonElement>('secret-reveal').onclick = () => { secretRevealed = true; drawAuto(); };
      return;
    }
    const oneOff = [...shape.pixels];
    oneOff[oneOff.findIndex(Boolean)] = 0;
    const examples = detectionStream(shape, 401);
    let junk = examples();
    while (isShape(junk, shape)) junk = examples();
    const cards = [
      { input: shape.pixels, thumb: '👍', tone: 'up' },
      { input: junk, thumb: '👎', tone: 'down' },
      { input: oneOff, thumb: '👍', tone: 'up' },
    ];
    $('reward-secret').innerHTML = `<div class="secret-intro"><p>You were the judge a minute ago. Here are the robot judge’s examples.</p><h3>What do you think my secret is?</h3><div class="judge-examples">${cards.map((card) => `<figure class="${card.tone}">${miniGrid(card.input, 'bright')}<figcaption><b>Judge: ${card.thumb}</b> if you say YES to this one</figcaption></figure>`).join('')}</div></div><div class="secret-back"><i class="secret-lock" aria-hidden="true"></i><strong>My secret is face-down.</strong><span>The machine only gets these thumbs.</span><button class="lesson-secondary" id="secret-reveal">Reveal my secret</button></div>`;
    $<HTMLButtonElement>('secret-reveal').onclick = () => { secretRevealed = true; drawAuto(); };
  }

  function autoKnobGrid(weights: number[], step: JudgedRewardStep | null, flash: boolean) {
    const max = Math.max(1e-6, ...weights.map(Math.abs));
    return `<span class="mini-grid big auto-knobs">${weights.map((w, i) => {
      const direction = flash ? autoFlashes.get(i) : null;
      return `<i style="--a:${(Math.abs(w) / max).toFixed(3)}" class="${w >= 0 ? 'pos' : 'neg'} ${direction ?? ''} ${step?.input[i] ? 'lit' : ''}"></i>`;
    }).join('')}</span>`;
  }

  function nudgeCaption(step: JudgedRewardStep) {
    if (step.nudgeSize === 'tiny' && step.right) return 'Tiny nudge. It was already confident and right, so there is almost nothing to change.';
    if (step.right) return `${step.nudgeSize === 'big' ? 'Big' : 'Medium'} nudge. It was unsure, then the judge said that guess was right.`;
    return `${step.nudgeSize === 'big' ? 'Big' : step.nudgeSize === 'tiny' ? 'Tiny' : 'Medium'} nudge. The answer surprised it, so it pushes away from that guess.`;
  }

  function drawAutoStage() {
    const step = autoStep;
    if (!step) {
      $('reward-auto-stage').innerHTML = `<div class="auto-empty"><strong>Ready for the first pattern.</strong><p>Tap Next step to present it yourself, or Play to let the steps advance.</p></div>`;
      return;
    }
    const showGuess = autoPhase === 'guess' || autoPhase === 'judge' || autoPhase === 'update';
    const showJudge = autoPhase === 'judge' || autoPhase === 'update';
    const showUpdate = autoPhase === 'update';
    const shape = shapeById(activeShape);
    const hiddenTruth = step.truth ? 'it matches my secret' : 'it does not match my secret';
    const revealedTruth = step.truth ? `it was ${withArticle(shape.name)}` : 'that’s junk';
    const judgeWords = `${step.right ? 'Right' : 'Wrong'}, ${secretRevealed ? revealedTruth : hiddenTruth}.`;
    const weights = showUpdate ? policy.weights : step.update.before.weights;
    const movedDelta = step.update.deltas.find((d) => d !== 0);
    const amount = step.nudge < 0.001 ? 'less than 0.001' : step.nudge.toFixed(3);
    const moveLabel = movedDelta === undefined
      ? `No lit knobs moved. The bias moved ${amount} ${step.update.biasDelta >= 0 ? 'up' : 'down'}.`
      : `Each lit knob moved ${amount} ${movedDelta >= 0 ? 'up' : 'down'}.`;
    $('reward-auto-stage').dataset.phase = autoPhase;
    $('reward-auto-stage').innerHTML = `
      <div class="auto-step pattern-step"><span class="auto-step-num">1</span><h3>Look</h3>${miniGrid(step.input, 'bright', 'big')}<p>A new pattern appears.</p></div>
      <div class="auto-step guess-step ${showGuess ? 'is-shown' : ''}"><span class="auto-step-num">2</span><h3>Chance, roll, decision</h3>${decisionVisual(step.confidence, step.roll, step.guess)}</div>
      <div class="auto-step judge-step ${showJudge ? 'is-shown' : ''} ${step.right ? 'right' : 'wrong'}"><span class="auto-step-num">3</span><h3>Judge</h3><b class="judge-thumb">${step.right ? '👍' : '👎'}</b><strong>${judgeWords}</strong></div>
      <div class="auto-step update-step ${showUpdate ? 'is-shown' : ''}"><span class="auto-step-num">4</span><h3>Nudge</h3>${autoKnobGrid(weights, step, showUpdate)}<strong class="nudge-size">${moveLabel}</strong><p>${nudgeCaption(step)}</p></div>`;
  }

  function learnedCaption() {
    const shape = shapeById(activeShape);
    const lit = shape.pixels.reduce((n, v) => n + v, 0);
    const overlap = policy.weights.filter((w, i) => w > 0 && shape.pixels[i]).length;
    const extra = policy.weights.filter((w, i) => w > 0 && !shape.pixels[i]).length;
    const resembles = overlap / lit >= 0.75 && extra <= 2;
    const named = secretRevealed ? withArticle(shape.name) : 'the secret';
    return `${resembles ? `Yes, the green knobs resemble ${named}.` : `Not a clean copy of ${named} yet.`} They overlap ${overlap} of its ${lit} lit spots, with ${extra} green knob${extra === 1 ? '' : 's'} elsewhere.`;
  }

  function drawLearned() {
    if (!race || !latestScore) {
      $('reward-learned').innerHTML = `<div><h3>What did it learn?</h3><p>Run Auto and the learned knob picture will build here.</p></div>${miniGrid(policy.weights, 'signed', 'big')}`;
      return;
    }
    const shape = shapeById(activeShape);
    const yesRate = latestScore.found / latestScore.shapeTotal;
    const noRate = latestScore.rejected / latestScore.otherTotal;
    $('reward-learned').innerHTML = `<div><h3>What did it learn after ${race.trials.toLocaleString('en-US')} guesses?</h3><p>${learnedCaption()}</p><p class="plain-score">It now says YES to <strong>${Math.round(yesRate * 100)} of every 100 ${secretRevealed ? shape.name : 'secret-shape'} patterns</strong>, and NO to <strong>${Math.round(noRate * 100)} of every 100 junk patterns</strong>.</p></div>${miniGrid(policy.weights, 'signed', 'big')}`;
  }

  function drawMind() {
    const ranked = rankCandidates(policy, SHAPES);
    const top = ranked[0];
    const count = race?.trials ?? history.length;
    const secret = shapeById(activeShape);
    const sureness = new Map(ranked.map((r) => [r.item.id, r.confidence]));
    const stuck = count > 0 && top.confidence < 0.5;
    const n = count.toLocaleString('en-US');
    let head: string;
    if (!count) head = `<h3>Which one’s the secret?</h3><p>No thumbs yet, so every shape is a coin flip. Hit Next step or Play.</p>`;
    else if (!race) head = `<h3>Your chapter 1 thumbs point at ${withArticle(top.item.name)}</h3><p>Hit Play and the robot judge takes over from fresh knobs.</p>`;
    else if (!secretRevealed) head = stuck
      ? `<h3>It’s saying NO to everything right now</h3><p>It got burned saying YES and stopped trying. Keep going and see if it gets out.</p>`
      : `<h3>After ${n} thumbs it thinks: ${withArticle(top.item.name)}</h3><p>It never saw the secret. I just ask its knobs which of these 8 it’d say YES to.</p>`;
    else if (top.item.id === secret.id && !stuck) head = `<h3>It said ${withArticle(top.item.name)}. It was ${withArticle(secret.name)}!</h3><p>${n} thumbs. That’s all it got.</p>`;
    else if (stuck) head = `<h3>It gave up. The secret was ${withArticle(secret.name)}.</h3><p>Early on it got 👎 for saying YES to busy junk, so it learned to say NO to everything. Now it almost never rolls a YES, so it never gets the 👍 that’d fix it. More thumbs don’t save it here.</p>`;
    else head = `<h3>It said ${withArticle(top.item.name)}. The secret was ${withArticle(secret.name)}.</h3><p>Not enough thumbs yet. Hit Play for more.</p>`;
    $('reward-mind').innerHTML = `<div class="mind-head">${head}</div>
      <ol class="mind-bars">${SHAPES.map((s) => {
        const c = sureness.get(s.id)!;
        const cls = [count && !stuck && s.id === top.item.id ? 'top' : '', secretRevealed && race && s.id === secret.id ? 'secret' : ''].join(' ');
        return `<li class="${cls}">${miniGrid(s.pixels)}<span>${s.name}</span><i class="mind-bar"><b style="width:${(c * 100).toFixed(1)}%"></b></i><em>${pct(c)}</em></li>`;
      }).join('')}</ol>
      <p class="mind-note">Okay, it’s not actually reading minds. The judge knows the pick and leaks it one thumb at a time, and it only has to choose from 8. But it never sees the answer and still gets there. That’s the cool bit.</p>`;
  }

  function drawAutoTally() {
    const recent = autoRecent.slice(-20);
    $('auto-tally').textContent = recent.length ? `Last ${recent.length} guesses: ${recent.filter(Boolean).length} right` : 'No guesses yet.';
    $('auto-strip').innerHTML = recent.map((right) => `<i class="${right ? 'up' : 'down'}" title="${right ? 'Right' : 'Wrong'}"></i>`).join('') || '<span>Recent thumbs will line up here.</span>';
  }

  function drawAutoControls() {
    const running = !!run;
    const stepping = !running && !secretRevealed && !!autoStep && autoPhase !== 'idle';
    const controls = host.querySelector<HTMLElement>('.reward-auto-dock .auto-controls')!;
    controls.classList.toggle('is-running', running);
    controls.classList.toggle('is-stepping', stepping);
    const next = $<HTMLButtonElement>('auto-next');
    const play = $<HTMLButtonElement>('auto-play');
    const pause = $<HTMLButtonElement>('reward-auto-pause');
    const stop = $<HTMLButtonElement>('reward-auto-stop');
    const skip = $<HTMLButtonElement>('auto-skip');
    next.hidden = running;
    play.hidden = running;
    // Skip and speed stay up during Play, so you can jump ahead or speed it up mid-run.
    const skipping = run?.kind === 'skip';
    skip.hidden = skipping;
    skip.disabled = skipping;
    host.querySelector<HTMLElement>('.reward-options')!.hidden = skipping;
    pause.hidden = !running;
    stop.hidden = !running;
    next.disabled = running;
    play.disabled = running;
    pause.textContent = run?.paused ? 'Resume' : 'Pause';
    pause.disabled = !running;
    stop.disabled = !running;
    host.querySelectorAll<HTMLButtonElement>('[data-reward-speed]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.rewardSpeed === speed)));
    $('auto-status').textContent = autoMessage;
  }

  function drawRace() {
    const svg = $('race');
    const pts = race?.points ?? [];
    const W = 360, H = 220, L = 52, B = 42, T = 12, R = 12;
    const maxT = run?.kind === 'skip' ? run.target : Math.max(50, ...(pts.map((p) => p.t)));
    const x = (t: number) => L + (t / maxT) * (W - L - R);
    const y = (v: number) => T + (1 - (v - 0.4) / 0.6) * (H - T - B);
    const line = (values: number[]) => values.map((v, i) => `${x(pts[i].t).toFixed(1)},${y(Math.max(0.4, v)).toFixed(1)}`).join(' ');
    const series = [
      ...BLAME_SEEDS.map((_, i) => ({ key: `blame-${i}`, name: `faded run ${i + 1}`, cls: 'blame', values: movingAverage(pts.map((p) => p.blame[i]), 5) })),
      { key: 'told', name: 'blue', cls: 'told', values: movingAverage(pts.map((p) => p.told), 5) },
      { key: 'reward', name: 'green', cls: 'reward', values: movingAverage(pts.map((p) => p.reward), 5) },
    ];
    const finished = !!race && race.trials >= 3000 && !run;
    // The thumbs learner is the star of this race, so it's the line that gets the finish dot.
    const winner = finished ? series.find((item) => item.key === 'reward')! : null;
    const winnerPoint = winner && pts.length ? `<circle class="winner-dot ${winner.cls}" cx="${x(pts.at(-1)!.t)}" cy="${y(Math.max(0.4, winner.values.at(-1)!))}" r="5"/>` : '';
    svg.innerHTML = `${[0.5, 0.75, 1].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 7}" y="${y(v) + 3}" text-anchor="end">${v * 100}%</text>`).join('')}
      <text class="axis-label" transform="translate(13 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">how often it’s right</text>
      <text class="axis-label" x="${(L + W - R) / 2}" y="${H - 7}" text-anchor="middle">guesses</text>
      <text x="${L}" y="${H - 25}">0</text><text x="${W - R}" y="${H - 25}" text-anchor="end">${maxT.toLocaleString('en-US')}</text>
      ${pts.length > 1 ? `${series.map((item) => `<polyline class="${item.cls}${winner?.key === item.key ? ' winner' : ''}" points="${line(item.values)}"/>`).join('')}${winnerPoint}` : `<text x="${(L + W) / 2}" y="${H / 2}" text-anchor="middle" class="empty">Play or skip ahead</text>`}`;
    const winnerNote = $<HTMLElement>('race-winner');
    winnerNote.hidden = !winner;
    const end = (key: string) => series.find((item) => item.key === key)!.values.at(-1) ?? 0;
    const stuck = BLAME_SEEDS.filter((_, i) => end(`blame-${i}`) < 0.6).length;
    winnerNote.textContent = winner
      ? `Thumbs only (green): ${pct(end('reward'))} right. The one that's told the answer (blue): ${pct(end('told'))}. One thumb per five guesses: ${stuck} of ${BLAME_SEEDS.length} stuck near a coin flip.`
      : '';
  }

  function drawBlameDemo() {
    const shape = shapeById(globalShape);
    const demo = detectionStream(shape, 99);
    const items = Array.from({ length: BATCH }, (_, i) => { const x = demo(); const truth = isShape(x, shape); return { x, guess: (i === 3 ? 1 - truth : truth) as 0 | 1, truth }; });
    $('blame-demo').innerHTML = `<p class="blame-title">Five guesses, one thumb</p><div class="blame-row">${items.map((it) => `<figure class="${it.guess === it.truth ? 'right' : 'wrong'}">${miniGrid(it.x)}<figcaption>said ${it.guess ? 'yes' : 'no'}<b>${it.guess === it.truth ? 'right' : 'wrong'}</b></figcaption></figure>`).join('')}</div><div class="blame-thumb">👎 <span>for all five</span></div><p class="blame-note">Only guess 4 was wrong (I can see that, the learner can’t). All five get pushed away from what they said, including the four right ones.</p>`;
  }

  function drawAuto() {
    drawSecret();
    drawAutoControls();
    drawAutoStage();
    drawAutoTally();
    drawLearned();
    drawMind();
    drawRace();
  }

  function resetState(shapeId = getShape()) {
    stopRun(false);
    activeShape = shapeId;
    policy = createPolicy();
    rng = makeRng(SEED);
    stream = detectionStream(shapeById(activeShape), SEED);
    current = stream();
    roll = rollGuess(policy, current, rng);
    thumbs = { up: 0, down: 0 };
    history = [];
    last = null;
    race = null;
    latestScore = null;
    autoStep = null;
    autoPhase = 'idle';
    autoRecent = [];
    autoFlashes.clear();
    secretRevealed = false;
  }

  function ensureShape() {
    const shapeId = getShape();
    if (shapeId !== globalShape) {
      globalShape = shapeId;
      roomPicked = false;
      resetState(shapeId);
      autoMessage = 'The secret changed with tab 1. I hid it again and wiped the old knobs so the new game starts fair.';
      $('reward-caption').textContent = 'New secret, fresh memory. Back to coin flips.';
    }
  }

  function draw() {
    ensureShape();
    host.querySelectorAll<HTMLButtonElement>('[data-rled]').forEach((el, i) => {
      el.classList.toggle('on', !!current[i]);
      el.setAttribute('aria-pressed', String(!!current[i]));
    });
    drawGuess();
    drawKnobs();
    drawAuto();
    drawBlameDemo();
    drawTest.refresh();
  }

  function give(reward: 1 | -1) {
    stopRun(false);
    race = null;
    latestScore = null;
    autoRecent = [];
    autoStep = null;
    autoPhase = 'idle';
    const before = confidence(policy, current);
    last = learnFromReward(policy, current, roll.guess, reward);
    policy = last.after;
    const after = confidence(policy, current);
    reward > 0 ? thumbs.up++ : thumbs.down++;
    history.push(reward);
    const word = roll.guess ? 'yes' : 'no';
    const b = roll.guess ? before : 1 - before, a = roll.guess ? after : 1 - after;
    $('reward-caption').textContent = `${reward > 0 ? '👍' : '👎'} on “${word}”: for that pattern, “${word}” went from ${pct(b)} to ${pct(a)}. New pattern loaded.`;
    newPattern();
    draw();
  }

  function newRace(shapeId: ShapeId): Race {
    const shape = shapeById(shapeId);
    return {
      shape: shapeId, trials: 0, shadow: createPerceptron(), points: [],
      blame: BLAME_SEEDS.map((s) => ({ policy: createPolicy(), rng: makeRng(s + 1000), stream: detectionStream(shape, s + 1000), pending: [] })),
    };
  }

  function scorePoint(r: Race) {
    const shape = shapeById(r.shape);
    latestScore = scoreLinear(policy.weights, policy.bias, shape, [], true);
    r.points.push({
      t: r.trials,
      reward: latestScore.balanced,
      told: scoreLinear(r.shadow.weights, r.shadow.bias, shape).balanced,
      blame: r.blame.map((b) => scoreLinear(b.policy.weights, b.policy.bias, shape, [], true).balanced),
    });
  }

  function prepareRace() {
    ensureShape();
    if (race?.shape === activeShape) return;
    policy = createPolicy();
    rng = makeRng(SEED);
    stream = detectionStream(shapeById(activeShape), SEED);
    thumbs = { up: 0, down: 0 };
    history = [];
    last = null;
    autoRecent = [];
    autoStep = null;
    autoPhase = 'idle';
    race = newRace(activeShape);
    scorePoint(race);
    $('reward-caption').textContent = 'Auto started from fresh knobs. The hand-thumbs game is back to coin flips too.';
  }

  function advanceAutoStep(step: JudgedRewardStep, scoreEvery: number) {
    if (!race) return;
    policy = step.update.after;
    last = step.update;
    race.shadow = learn(race.shadow, step.input, step.truth).after;
    const shape = shapeById(activeShape);
    for (const b of race.blame) {
      const bx = b.stream();
      b.pending.push({ input: bx, guess: rollGuess(b.policy, bx, b.rng).guess });
      if (b.pending.length === BATCH) {
        const allRight = b.pending.every((e) => e.guess === isShape(e.input, shape));
        b.policy = learnFromBatch(b.policy, b.pending, allRight ? 1 : -1);
        b.pending = [];
      }
    }
    race.trials++;
    autoRecent.push(step.right);
    if (autoRecent.length > 40) autoRecent.shift();
    autoFlashes = new Map();
    step.update.deltas.forEach((d, i) => { if (d) autoFlashes.set(i, d > 0 ? 'up' : 'down'); });
    if (race.trials % scoreEvery === 0) scorePoint(race);
  }

  function cancelHandle(r: AutoRun) {
    if (!r.handle) return;
    if (r.usesAnimationFrame) cancelAnimationFrame(r.handle);
    else clearTimeout(r.handle);
    r.handle = 0;
  }

  function stopRun(announce = true) {
    if (!run) return;
    cancelHandle(run);
    const stoppedAt = race?.trials ?? 0;
    if (race && race.points.at(-1)?.t !== race.trials) scorePoint(race);
    run = null;
    if (announce) autoMessage = `Stopped after ${stoppedAt.toLocaleString('en-US')} guesses. The knobs stay where they got to.`;
  }

  function scheduleSlow(ms: number) {
    if (!run || run.kind !== 'slow' || run.paused) return;
    run.usesAnimationFrame = false;
    run.handle = window.setTimeout(tickSlow, reduceMotion ? Math.min(ms, 140) : ms);
  }

  function finishRun(message: string) {
    if (!run || !race) return;
    cancelHandle(run);
    if (race.points.at(-1)?.t !== race.trials) scorePoint(race);
    run = null;
    secretRevealed = true;
    autoMessage = message;
    newPattern();
    draw();
  }

  function tickSlow() {
    if (!run || run.kind !== 'slow' || run.paused || !race) return;
    const timing = SPEEDS[speed];
    if (autoPhase === 'idle' || autoPhase === 'update') {
      if (race.trials >= run.target) {
        finishRun(`That’s ${race.trials.toLocaleString('en-US')} guesses. I stopped so you can inspect the knobs, or press Play to carry on.`);
        return;
      }
      const x = stream();
      autoStep = recordJudgedStep(policy, x, isShape(x, shapeById(activeShape)), rng);
      autoPhase = 'pattern';
      autoMessage = `Guess ${race.trials + 1}: first it only sees the lights.`;
      drawAuto();
      scheduleSlow(timing.pattern);
      return;
    }
    if (autoPhase === 'pattern') {
      autoPhase = 'guess';
      autoMessage = `The dice picked ${autoStep!.guess ? 'YES' : 'NO'}. The judge hasn’t answered yet.`;
      drawAuto();
      scheduleSlow(timing.guess);
      return;
    }
    if (autoPhase === 'guess') {
      autoPhase = 'judge';
      autoMessage = 'The robot judge checks its face-down secret and gives one thumb.';
      drawAuto();
      scheduleSlow(timing.judge);
      return;
    }
    advanceAutoStep(autoStep!, 10);
    autoPhase = 'update';
    autoMessage = nudgeCaption(autoStep!);
    drawAuto();
    scheduleSlow(timing.update);
  }

  function nextManual() {
    if (run) stopRun(false);
    prepareRace();
    if (!race) return;
    const timingStep = race.trials + 1;
    if (autoPhase === 'idle' || autoPhase === 'update') {
      const x = stream();
      autoStep = recordJudgedStep(policy, x, isShape(x, shapeById(activeShape)), rng);
      autoPhase = 'pattern';
      autoMessage = `Guess ${timingStep}: first it only sees the lights.`;
    } else if (autoPhase === 'pattern') {
      autoPhase = 'guess';
      autoMessage = 'Now read the chance, the dice roll, and the decision as three separate things.';
    } else if (autoPhase === 'guess') {
      autoPhase = 'judge';
      autoMessage = 'Now the robot judge checks its face-down secret.';
    } else {
      advanceAutoStep(autoStep!, 10);
      autoPhase = 'update';
      autoMessage = nudgeCaption(autoStep!);
    }
    drawAuto();
    if (innerWidth <= 600) requestAnimationFrame(() => $('reward-auto-stage').scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' }));
  }

  function startSlow() {
    if (run?.kind === 'slow' && run.paused) {
      run.paused = false;
      autoMessage = 'Carrying on from the same guess.';
      drawAuto();
      tickSlow();
      return;
    }
    stopRun(false);
    prepareRace();
    run = { kind: 'slow', target: race!.trials + 40, paused: false, handle: 0, usesAnimationFrame: false };
    autoMessage = autoPhase === 'idle' || autoPhase === 'update' ? 'Fresh pattern coming up. Watch left to right.' : 'Play is carrying on from the step on screen.';
    drawAuto();
    if (innerWidth <= 600) requestAnimationFrame(() => $('reward-auto-stage').scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' }));
    tickSlow();
  }

  function skipFrame() {
    if (!run || run.kind !== 'skip' || run.paused || !race) return;
    const count = reduceMotion ? 50 : 20;
    for (let i = 0; i < count && race.trials < run.target; i++) {
      const x = stream();
      autoStep = recordJudgedStep(policy, x, isShape(x, shapeById(activeShape)), rng);
      advanceAutoStep(autoStep, 50);
    }
    autoPhase = 'update';
    autoMessage = `Fast-forwarding: ${race.trials.toLocaleString('en-US')} of ${run.target.toLocaleString('en-US')} guesses. The lines and knobs are still live.`;
    drawAuto();
    if (race.trials >= run.target) {
      finishRun(`Done: ${race.trials.toLocaleString('en-US')} guesses. The scores below come from all 65,536 possible light patterns.`);
      return;
    }
    run.usesAnimationFrame = true;
    run.handle = requestAnimationFrame(skipFrame);
  }

  function startSkip() {
    stopRun(false);
    prepareRace();
    if (race!.trials >= 3000) {
      race = null;
      prepareRace();
    }
    run = { kind: 'skip', target: 3000, paused: false, handle: 0, usesAnimationFrame: true };
    autoMessage = 'Fast-forwarding in small chunks. Watch the chart draw and the knob picture change.';
    drawAuto();
    if (innerWidth <= 600) requestAnimationFrame(() => host.querySelector<HTMLElement>('.reward-race-panel')!.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' }));
    run.handle = requestAnimationFrame(skipFrame);
  }

  function pauseRun() {
    if (!run || run.paused) return;
    cancelHandle(run);
    run.paused = true;
    autoMessage = `Paused after ${race?.trials.toLocaleString('en-US') ?? 0} guesses. Nothing is learning now.`;
    drawAuto();
  }

  function resumeRun() {
    if (!run?.paused) return;
    run.paused = false;
    autoMessage = 'Carrying on from the same knobs.';
    drawAuto();
    if (run.kind === 'slow') tickSlow();
    else { run.usesAnimationFrame = true; run.handle = requestAnimationFrame(skipFrame); }
  }

  host.querySelectorAll<HTMLButtonElement>('[data-rled]').forEach((el, i) => (el.onclick = () => {
    stopRun();
    const p = [...current];
    p[i] = 1 - p[i];
    newPattern(p);
    draw();
  }));
  $('reward-next').onclick = () => { stopRun(); newPattern(); draw(); };
  $('thumb-up').onclick = () => give(1);
  $('thumb-down').onclick = () => give(-1);
  $('auto-next').onclick = nextManual;
  $('auto-play').onclick = startSlow;
  $('reward-auto-pause').onclick = () => run?.paused ? resumeRun() : pauseRun();
  $('reward-auto-stop').onclick = () => { stopRun(); drawAuto(); };
  $('auto-skip').onclick = startSkip;
  host.querySelectorAll<HTMLButtonElement>('[data-room-pick]').forEach((button) => (button.onclick = () => {
    resetState(button.dataset.roomPick as ShapeId);
    roomPicked = true;
    autoMessage = 'Locked in. Fresh knobs, and all it’ll ever get is thumbs. Hit Play.';
    $('reward-caption').textContent = 'New secret, fresh memory. Back to coin flips.';
    draw();
    requestAnimationFrame(() => $('reward-secret').scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' }));
  }));
  host.querySelectorAll<HTMLButtonElement>('[data-reward-speed]').forEach((button) => (button.onclick = () => {
    speed = button.dataset.rewardSpeed as Speed;
    if (run?.kind === 'slow' && !run.paused) autoMessage = `${speed[0].toUpperCase() + speed.slice(1)} speed. Same knobs, it just carries on.`;
    drawAutoControls();
  }));
  $('reward-reset').onclick = () => {
    resetState(activeShape);
    autoMessage = 'Memory wiped. The hand game and Auto are both back to coin flips.';
    $('reward-caption').textContent = 'Memory wiped. Back to coin flips.';
    draw();
  };

  const visibilityObserver = new MutationObserver(() => {
    if (host.hidden && run) {
      stopRun(false);
      autoMessage = `Stopped when you left this tab after ${race?.trials.toLocaleString('en-US') ?? 0} guesses.`;
    }
  });
  visibilityObserver.observe(host, { attributes: true, attributeFilter: ['hidden'] });

  draw();
  Object.assign(window, {
    rewardLab: {
      snapshot: () => ({
        policy: structuredClone(policy), current: [...current], guess: roll.guess, roll: roll.roll, thumbs: { ...thumbs },
        race: race && { shape: race.shape, trials: race.trials, points: race.points.slice(-1) },
        auto: { phase: autoPhase, speed, running: !!run, paused: !!run?.paused, recentRight: autoRecent.slice(-20).filter(Boolean).length },
        drawing: drawTest.pattern(),
      }),
    },
  });
  return { refresh: draw };
}

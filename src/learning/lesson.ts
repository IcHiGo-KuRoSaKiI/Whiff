import type { Snapshot } from '../simulation/types';
import { mountSupervised } from './supervised-view';
import { mountCluster } from './cluster-view';
import { mountReward } from './reward-view';
import { refreshSelects } from '../select-control';

const f = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
const TABS = [
  { id: 'told', label: 'Tell it the answer', sub: 'supervised' },
  { id: 'none', label: 'Let it figure it out', sub: 'unsupervised' },
  { id: 'thumbs', label: 'Thumbs up, thumbs down', sub: 'reward' },
] as const;

export function mountLesson(host: HTMLElement, getFly: () => Snapshot) {
  host.innerHTML = `
  <section class="lesson-intro"><div><h1>One grid. Three teachers.</h1><p>Sixteen lights and a few knobs. Same little machine every time, the only thing I change is how it gets taught.<br>Everything here is real math running in your browser. Poke it.</p></div><a href="#arena">Back to the fly ↗</a></section>
  <div class="teacher-tabs" role="tablist" aria-label="How it gets taught">${TABS.map((t, i) => `<button role="tab" id="tab-${t.id}" aria-controls="panel-${t.id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}"><strong>${t.label}</strong><span>${t.sub}</span></button>`).join('')}</div>
  ${TABS.map((t, i) => `<div role="tabpanel" id="panel-${t.id}" aria-labelledby="tab-${t.id}" class="teacher-panel" ${i ? 'hidden' : ''}></div>`).join('')}
  <section id="fly-connection" class="fly-bridge">
    <h2>Same trick, three teachers.</h2>
    <p>Look at the three rules side by side. Every one of them is "nudge the knob by rate × something × the light". The only thing that changes is the something, and that's the teacher.</p>
    <div class="three-rules">
      <div><span>Tell it the answer</span><code>rate × (answer − guess) × light</code><p>Needs someone who already knows the answer for every example.</p></div>
      <div><span>Let it figure it out</span><code>rate × (light − knob)</code><p>Needs nothing but data. Finds groups, can't name them.</p></div>
      <div><span>Thumbs up, thumbs down</span><code>rate × reward × surprise × light</code><p>Needs someone to say good or bad after it acts. That's how the fly learns.</p></div>
    </div>
    <h3 class="bridge-title">The fly is on team thumbs.</h3>
    <p>Nobody tells the fly which smell means food. It walks around, eats, and food is its 👍, bitter stuff is its 👎. Here's its actual brain state right now:</p>
    <div class="bridge-flow"><div><strong>Smell</strong><span>Two antennae, two scents</span><p id="bridge-sense"></p></div><b>→</b><div><strong>Guess</strong><span>Scent × how much it likes it</span><p id="bridge-predict"></p></div><b>→</b><div><strong>Taste</strong><span>Food +1 · bitter −0.5 · empty 0</span><p id="bridge-reward"></p></div><b>→</b><div><strong>Update</strong><span>0.35 × surprise × scent</span><p id="bridge-memory"></p></div></div>
    <p class="bridge-note">Numbers from your paused fly. "Last" means its most recent meal or taste, so the antennae might read differently now.</p>
    <p>One honest limit, and you saw it yourself in “Slide the L”: a single layer of knobs can only draw one straight line between yes and no, so some jobs are flat-out impossible for it. Real networks stack layers and learn how to split the job with backprop. That’s a story for another day.</p>
    <a class="lesson-primary return-link" href="#arena">Go watch the fly learn ↗</a>
  </section>
  <footer><p class="credit">The knob board goes all the way back to Rosenblatt’s Mark I Perceptron (1958), which literally used motor-driven potentiometers as its weights. And shout-out to <a href="https://www.youtube.com/watch?v=l-9ALe3U-Fg" target="_blank" rel="noreferrer">this video ↗</a>, the hand-built knob machine in it is what got me hooked on building my own.</p><span><a href="https://www.cs.cornell.edu/courses/cs4780/2018fa/lectures/lecturenote03.html" target="_blank" rel="noreferrer">Perceptron notes ↗</a> · <a href="https://playground.tensorflow.org/" target="_blank" rel="noreferrer">Bigger networks ↗</a></span></footer>`;

  const $ = (id: string) => host.querySelector<HTMLElement>('#' + id)!;
  const supervised = mountSupervised($('panel-told'));
  mountCluster($('panel-none'));
  const reward = mountReward($('panel-thumbs'), supervised.shapeId);

  const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role=tab]'));
  function select(i: number, focus = false) {
    tabs.forEach((t, k) => {
      t.setAttribute('aria-selected', String(k === i));
      t.tabIndex = k === i ? 0 : -1;
      $(t.getAttribute('aria-controls')!).hidden = k !== i;
    });
    if (TABS[i].id === 'thumbs') reward.refresh();
    refreshSelects();
    if (focus) tabs[i].focus();
  }
  tabs.forEach((t, i) => {
    t.onclick = () => select(i);
    t.onkeydown = (e: KeyboardEvent) => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (d) { e.preventDefault(); select((i + d + tabs.length) % tabs.length, true); }
    };
  });

  function refreshBridge() {
    const s = getFly();
    $('bridge-sense').textContent = `A: left ${s.sensors.left[0].toFixed(2)}, right ${s.sensors.right[0].toFixed(2)}`;
    $('bridge-predict').textContent = `Last guess: ${f(s.brain.prediction)}`;
    $('bridge-reward').textContent = s.trial ? `Last taste: ${f(s.brain.reward)} · surprise ${f(s.brain.error)}` : "Hasn't eaten yet.";
    $('bridge-memory').textContent = `Likes A ${f(s.brain.weights[0])} · B ${f(s.brain.weights[1])}`;
  }
  refreshBridge();
  return { refreshBridge };
}

import type { Snapshot } from '../simulation/types';
import { mountSupervised } from './supervised-view';
import { mountCluster } from './cluster-view';
import { mountReward } from './reward-view';
import { refreshSelects } from '../select-control';

const f = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
const TABS = [
  { id: 'told', label: 'Tell it the answer', shortLabel: 'Told', sub: 'supervised' },
  { id: 'none', label: 'Let it figure it out', shortLabel: 'No labels', sub: 'unsupervised' },
  { id: 'thumbs', label: 'Thumbs up, thumbs down', shortLabel: 'Thumbs', sub: 'reward' },
] as const;

export function mountLesson(host: HTMLElement, getFly: () => Snapshot) {
  host.innerHTML = `
  <section class="lesson-intro"><div><h1>One grid. Three teachers.</h1><p>Sixteen lights and a few knobs. Same little machine every time, the only thing I change is how it gets taught.<br>Everything here is real math running in your browser. Poke it.</p></div><a href="#arena">Back to the fly ↗</a></section>
  <div class="teacher-tabs" role="tablist" aria-label="How it gets taught">${TABS.map((t, i) => `<button role="tab" id="tab-${t.id}" aria-controls="panel-${t.id}" aria-selected="${i === 0}" aria-label="${t.label}: ${t.sub}" tabindex="${i === 0 ? 0 : -1}"><strong aria-hidden="true"><span class="tab-label-full">${t.label}</span><span class="tab-label-short">${t.shortLabel}</span></strong><span class="tab-method" aria-hidden="true">${t.sub}</span></button>`).join('')}</div>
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
    <p>Nobody tells the fly which smell means food. It walks around, eats, and food is its 👍, bitter stuff is its 👎. It's the real wiring of a fly's mushroom body, and here's what it's doing right now:</p>
    <div class="bridge-flow"><div><strong>Smell</strong><span>Two antennae, two scents</span><p id="bridge-sense"></p></div><b>→</b><div><strong>Guess</strong><span>Scent × how much it likes it</span><p id="bridge-predict"></p></div><b>→</b><div><strong>Taste</strong><span>Food +1 · bitter −0.5 · empty 0</span><p id="bridge-reward"></p></div><b>→</b><div><strong>Update</strong><span>Dopamine: surprise weakens the active Kenyon cells' synapses</span><p id="bridge-memory"></p></div></div>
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
  const chapterLinks = Array.from(host.querySelectorAll<HTMLAnchorElement>('.chapter-strip a'));
  const currentChapter = new Map<HTMLElement, HTMLAnchorElement>();
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function setCurrentChapter(link: HTMLAnchorElement, center = true) {
    const panel = link.closest<HTMLElement>('.teacher-panel');
    const strip = link.closest<HTMLElement>('.chapter-strip');
    if (!panel || !strip) return;
    const previous = currentChapter.get(panel);
    if (previous !== link) {
      previous?.classList.remove('is-current');
      previous?.removeAttribute('aria-current');
      link.classList.add('is-current');
      link.setAttribute('aria-current', 'location');
      currentChapter.set(panel, link);
    }
    if (center && strip.scrollWidth > strip.clientWidth) {
      const inset = 20;
      const leftEdge = link.offsetLeft;
      const rightEdge = leftEdge + link.offsetWidth;
      const visibleLeft = strip.scrollLeft + inset;
      const visibleRight = strip.scrollLeft + strip.clientWidth - inset;
      const nextLeft = leftEdge < visibleLeft
        ? Math.max(0, leftEdge - inset)
        : rightEdge > visibleRight
          ? rightEdge - strip.clientWidth + inset
          : strip.scrollLeft;
      if (nextLeft !== strip.scrollLeft) {
        strip.scrollTo({ left: nextLeft, behavior: reduceMotion ? 'auto' : 'smooth' });
      }
    }
  }

  host.querySelectorAll<HTMLElement>('.chapter-strip').forEach((strip) => {
    const first = strip.querySelector<HTMLAnchorElement>('a');
    if (first) setCurrentChapter(first, false);
  });
  chapterLinks.forEach((link) => link.addEventListener('click', () => setCurrentChapter(link)));

  const visibleChapters = new Set<HTMLElement>();
  const chapterObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      const chapter = entry.target as HTMLElement;
      if (entry.isIntersecting) visibleChapters.add(chapter);
      else visibleChapters.delete(chapter);
    });
    const panel = host.querySelector<HTMLElement>('.teacher-panel:not([hidden])');
    if (!panel) return;
    const candidates = Array.from(visibleChapters).filter((chapter) => panel.contains(chapter));
    const strip = panel.querySelector<HTMLElement>('.chapter-strip');
    const marker = strip && getComputedStyle(strip).position === 'sticky'
      ? strip.getBoundingClientRect().bottom + 12
      : 24;
    const passed = candidates
      .filter((chapter) => chapter.getBoundingClientRect().top <= marker)
      .sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top);
    const chapter = passed[0] ?? candidates.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
    if (!chapter) return;
    const link = chapterLinks.find((candidate) => candidate.closest('.teacher-panel') === panel && candidate.hash === `#${chapter.id}`);
    if (link) setCurrentChapter(link);
  }, { rootMargin: '0px 0px -55% 0px', threshold: [0, 0.25, 0.6] });
  host.querySelectorAll<HTMLElement>('.chapter').forEach((chapter) => chapterObserver.observe(chapter));

  function select(i: number, focus = false) {
    tabs.forEach((t, k) => {
      t.setAttribute('aria-selected', String(k === i));
      t.tabIndex = k === i ? 0 : -1;
      $(t.getAttribute('aria-controls')!).hidden = k !== i;
    });
    if (TABS[i].id === 'thumbs') reward.refresh();
    refreshSelects();
    const panel = $(tabs[i].getAttribute('aria-controls')!);
    const chapterLink = currentChapter.get(panel) ?? panel.querySelector<HTMLAnchorElement>('.chapter-strip a');
    if (chapterLink) requestAnimationFrame(() => setCurrentChapter(chapterLink));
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

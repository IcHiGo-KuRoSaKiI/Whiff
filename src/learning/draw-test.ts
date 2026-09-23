/**
 * Shared "draw and test" panel: a tappable 3x3 grid whose pattern is run
 * through whatever model a tab has trained. It never trains anything.
 */
import { SHAPES } from './shapes';

export interface DrawTest {
  /** Re-run the current drawing through the model (after training, say). */
  refresh(): void;
  pattern(): number[];
}

export function mountDrawTest(host: HTMLElement, opts: { id: string; title: string; hint: string; evaluate: (pattern: number[]) => string }): DrawTest {
  let pattern = [...SHAPES[0].pixels];
  host.classList.add('draw-test');
  host.innerHTML = `<div class="draw-copy"><h3>${opts.title}</h3><p>${opts.hint}</p></div>
    <div class="draw-body">
      <div class="draw-grid" role="group" aria-label="Your drawing">${Array.from({ length: 9 }, (_, i) => `<button class="led" data-draw="${i}" aria-label="Light ${i + 1}" aria-pressed="false"><span></span></button>`).join('')}</div>
      <div class="draw-side">
        <div class="draw-result" id="${opts.id}-result" aria-live="polite"></div>
        <div class="draw-presets"><span>Start from</span>${SHAPES.map((s) => `<button data-preset="${s.id}" aria-label="Load ${s.name}"><span class="mini-grid">${s.pixels.map((v) => `<i class="${v ? 'on' : ''}"></i>`).join('')}</span>${s.name}</button>`).join('')}<button data-preset="clear">Clear</button></div>
      </div>
    </div>`;
  const cells = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-draw]'));
  const result = host.querySelector<HTMLElement>(`#${opts.id}-result`)!;
  function refresh() {
    cells.forEach((el, i) => {
      el.classList.toggle('on', !!pattern[i]);
      el.setAttribute('aria-pressed', String(!!pattern[i]));
    });
    result.innerHTML = opts.evaluate(pattern);
  }
  cells.forEach((el, i) => (el.onclick = () => { pattern[i] = 1 - pattern[i]; refresh(); }));
  host.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((el) => (el.onclick = () => {
    const shape = SHAPES.find((s) => s.id === el.dataset.preset);
    pattern = shape ? [...shape.pixels] : new Array(9).fill(0);
    refresh();
  }));
  refresh();
  return { refresh, pattern: () => [...pattern] };
}

/** Small read-only 3x3 picture; values 0..1 become brightness (or signed tint). */
export function miniGrid(values: number[], mode: 'bright' | 'signed' = 'bright', cls = ''): string {
  const max = Math.max(1e-6, ...values.map(Math.abs));
  return `<span class="mini-grid ${cls}">${values.map((v) => {
    if (mode === 'bright') return `<i style="--a:${Math.max(0, Math.min(1, v)).toFixed(3)}" class="lvl"></i>`;
    const a = Math.abs(v) / max;
    return `<i style="--a:${a.toFixed(3)}" class="${v >= 0 ? 'pos' : 'neg'}"></i>`;
  }).join('')}</span>`;
}

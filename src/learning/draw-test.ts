/**
 * Shared "draw and test" panel: a tappable 4x4 grid whose pattern is run
 * through whatever model a tab has trained. It never trains anything.
 */
import { SHAPES, SIZE } from './shapes';

export interface DrawTest {
  /** Re-run the current drawing through the model (after training, say). */
  refresh(): void;
  pattern(): number[];
}

export interface Preset { id: string; name: string; pixels: number[] }

export function mountDrawTest(
  host: HTMLElement,
  opts: { id: string; title: string; hint: string; evaluate: (pattern: number[]) => string; presets?: Preset[]; start?: number[] },
): DrawTest {
  const presets = opts.presets ?? SHAPES;
  let pattern = [...(opts.start ?? presets[0].pixels)];
  host.classList.add('draw-test');
  host.innerHTML = `<div class="draw-copy"><h3>${opts.title}</h3><p>${opts.hint}</p></div>
    <div class="draw-body">
      <div class="draw-grid" role="group" aria-label="Your drawing">${Array.from({ length: SIZE }, (_, i) => `<button class="led" data-draw="${i}" aria-label="Light ${i + 1}" aria-pressed="false"><span></span></button>`).join('')}</div>
      <div class="draw-side">
        <div class="draw-result" id="${opts.id}-result" aria-live="polite"></div>
        <div class="draw-presets"><span>Start from</span>${presets.map((s) => `<button data-preset="${s.id}" aria-label="Load ${s.name}">${miniGrid(s.pixels)}${s.name}</button>`).join('')}<button data-preset="clear">Clear</button></div>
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
    const preset = presets.find((s) => s.id === el.dataset.preset);
    pattern = preset ? [...preset.pixels] : new Array(SIZE).fill(0);
    refresh();
  }));
  refresh();
  return { refresh, pattern: () => [...pattern] };
}

/** Small read-only 4x4 picture; values 0..1 become brightness (or signed tint). */
export function miniGrid(values: number[], mode: 'bright' | 'signed' = 'bright', cls = ''): string {
  const max = Math.max(1e-6, ...values.map(Math.abs));
  return `<span class="mini-grid ${cls}">${values.map((v) => {
    if (mode === 'bright') return `<i style="--a:${Math.max(0, Math.min(1, v)).toFixed(3)}" class="lvl"></i>`;
    const a = Math.abs(v) / max;
    return `<i style="--a:${a.toFixed(3)}" class="${v >= 0 ? 'pos' : 'neg'}"></i>`;
  }).join('')}</span>`;
}

/** 4x4 picture with a number in each cell (used by the proof card). */
export function countGrid(values: number[], cls = ''): string {
  return `<span class="count-grid ${cls}">${values.map((v) => `<i class="c${Math.min(v, 2)}">${v || ''}</i>`).join('')}</span>`;
}

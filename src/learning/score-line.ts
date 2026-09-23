/**
 * The score line: every pattern becomes one dot at its score (sum of
 * knob × light + bias), because to the machine that's all a pattern is.
 * Dots whose true answer is yes stack upward, no stacks downward; the
 * yes/no threshold is the vertical line at 0. A dot on the wrong side of
 * that line is a mistake, and gets a ring.
 */
export interface Dot { sum: number; truth: 0 | 1 }

const H = 180, AXIS = 96, PAD = 26, BIN = 7, TOP = 44;

// Redraw when a line changes size (or first becomes visible in a hidden tab).
const lastDrawn = new WeakMap<SVGSVGElement, { W: number; dots: Dot[]; marker: number | null }>();
const resizer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => {
  for (const e of entries) {
    const svg = e.target as SVGSVGElement;
    const last = lastDrawn.get(svg);
    if (last && Math.round(e.contentRect.width) > 0 && Math.abs(Math.round(e.contentRect.width) - last.W) > 2) renderScoreLine(svg, last.dots, last.marker);
  }
});

export function renderScoreLine(svg: SVGSVGElement, dots: Dot[], marker: number | null = null): void {
  // Draw at the element's real width so text stays text-sized on any screen
  // (a hidden tab measures 0, so fall back to a sensible width).
  const W = Math.max(300, Math.round(svg.getBoundingClientRect().width) || 640);
  if (!lastDrawn.has(svg)) resizer?.observe(svg);
  lastDrawn.set(svg, { W, dots, marker });
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  // Whole-number ends, so notch boards read as plain integers.
  const reach = Math.ceil(Math.max(1, ...dots.map((d) => Math.abs(d.sum)), marker === null ? 0 : Math.abs(marker)) * 1.08);
  const x = (v: number) => W / 2 + (v / reach) * (W / 2 - PAD);

  // Stack dots that land in the same few pixels so every one stays visible.
  const piles = new Map<string, number>();
  const placed = dots.map((d) => {
    const bin = Math.round(x(d.sum) / BIN);
    const k = `${d.truth}:${bin}`;
    const n = piles.get(k) ?? 0;
    piles.set(k, n + 1);
    return { ...d, cx: bin * BIN, n };
  });
  const tallest = Math.max(1, ...placed.map((p) => p.n + 1));
  const step = Math.min(8, (AXIS - TOP) / tallest);
  const wrong = (d: Dot) => (d.sum >= 0 ? 1 : 0) !== d.truth;

  const zero = x(0);
  svg.innerHTML = `
    <rect x="${zero}" y="8" width="${W - PAD - zero}" height="${H - 30}" class="yes-zone"/>
    <line x1="${PAD}" x2="${W - PAD}" y1="${AXIS}" y2="${AXIS}" class="axis"/>
    <line x1="${zero}" x2="${zero}" y1="8" y2="${H - 22}" class="threshold"/>
    <text x="${zero + 6}" y="20" class="side">says YES →</text>
    <text x="${zero - 6}" y="20" text-anchor="end" class="side">← says NO</text>
    <text x="${zero}" y="${H - 8}" text-anchor="middle">0</text>
    <text x="${PAD}" y="${H - 8}">−${reach}</text>
    <text x="${W - PAD}" y="${H - 8}" text-anchor="end">+${reach}</text>
    ${placed.map((p) => `<circle cx="${p.cx}" cy="${p.truth ? AXIS - 6 - p.n * step : AXIS + 6 + p.n * step}" r="3.3" class="${p.truth ? 'is-yes' : 'is-no'}${wrong(p) ? ' wrong' : ''}"/>`).join('')}
    ${marker === null ? '' : `<g class="marker" transform="translate(${x(marker)},${AXIS})"><line y1="${TOP - AXIS - 2}" y2="-8"/><path d="M0 -8 L7 0 L0 8 L-7 0Z"/><text y="${TOP - AXIS - 6}" text-anchor="${x(marker) > W - 90 ? 'end' : x(marker) < 90 ? 'start' : 'middle'}">the lights now</text></g>`}`;
  const mistakes = dots.filter(wrong).length;
  svg.setAttribute('aria-label', `${dots.length} patterns on a line by score; ${mistakes} on the wrong side of zero.`);
}

export const scoreLineKey = `<div class="line-key"><span><i class="k-yes"></i>should be YES</span><span><i class="k-no"></i>should be NO</span><span><i class="k-wrong"></i>ring = on the wrong side, a mistake</span></div>`;

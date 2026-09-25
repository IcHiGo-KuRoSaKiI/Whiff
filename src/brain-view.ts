/**
 * The whole-brain viewer: all 138,639 FlyWire v783 neurons at their real positions,
 * as one THREE.Points cloud, lit by real activity.
 *
 *  - Mushroom-body mode (default): the selected fly's live rate model (lab.circuit())
 *    lights the right mushroom body's PNs, Kenyon cells and MBONs where they really sit.
 *  - Full-brain mode (opt-in): the Shiu et al. 2024 spiking model runs in a worker
 *    (full-brain.ts) and every neuron that spiked flares.
 *
 * Activity lives on the GPU as (flare time, amplitude) per neuron; the shader decays it,
 * so the CPU only touches neurons that fire.
 */
import * as THREE from 'three';
import type { BrainGroup, BrainLayout, BrainMeta, BrainActivity } from './simulation/whole-brain-types';
import type { CircuitView } from './simulation/engine';
import { fullBrain, type FullBrainReadout, type FullBrainState } from './full-brain';

// ------------------------------------------------------------------ data
/** brain-783-pos.bin: Int16[N*3] (/32767), Uint8 flow[N], Uint8 superClass[N]. */
export function decodePositions(buffer: ArrayBuffer, N: number): BrainLayout {
  if (buffer.byteLength < N * 8) throw new Error(`Positions file is ${buffer.byteLength} bytes, expected ${N * 8}`);
  const q = new Int16Array(buffer, 0, N * 3), xyz = new Float32Array(N * 3);
  for (let i = 0; i < N * 3; i++) xyz[i] = q[i] / 32767;
  return { N, xyz, flow: new Uint8Array(buffer, N * 6, N), superClass: new Uint8Array(buffer, N * 7, N) };
}

let assets: Promise<{ meta: BrainMeta; layout: BrainLayout }> | null = null;
/** Meta (20 KB) + positions (1.1 MB). Cached; the 8.7 MB wiring is the worker's business. */
export function loadBrainLayout(base = '/brain/'): Promise<{ meta: BrainMeta; layout: BrainLayout }> {
  return assets ??= (async () => {
    const [metaRes, posRes] = await Promise.all([fetch(`${base}brain-783.json`), fetch(`${base}brain-783-pos.bin`)]);
    if (!metaRes.ok || !posRes.ok) throw new Error(`Brain files missing (${metaRes.status} / ${posRes.status})`);
    const meta = await metaRes.json() as BrainMeta;
    return { meta, layout: decodePositions(await posRes.arrayBuffer(), meta.N) };
  })().catch((error) => { assets = null; throw error; });
}

/** Same rule as mushroom-body.ts keptKcIndices: which of the 2,597 KCs a trimmed brain keeps. */
export function keptKcIndices(nKc: number, fraction: number): number[] {
  const kept: number[] = [];
  for (let k = 0; k < nKc; k++) if (Math.floor(k * fraction) !== Math.floor((k - 1) * fraction)) kept.push(k);
  if (kept.length === 0 && nKc > 0) kept.push(0);
  return kept;
}

// ------------------------------------------------------------------ what each neuron is
const FLOW_NAMES = ['Afferent (input)', 'Intrinsic (inside the brain)', 'Efferent (output)', 'Unclassified'];
const SUPER_TEXT: Record<string, string> = {
  sensory: 'sensory neuron: brings a sense in from the body (smell, taste, touch, hearing)',
  sensory_ascending: 'sensory neuron arriving up the neck from the body',
  optic: 'optic lobe neuron: early vision, the biggest part of a fly brain',
  visual_projection: 'visual projection neuron: carries processed vision into the central brain',
  visual_centrifugal: 'visual centrifugal neuron: carries signals from the central brain back to the eye',
  central: 'central brain neuron',
  descending: 'descending neuron: sends commands down the neck to the body',
  ascending: 'ascending neuron: brings news up from the body',
  motor: 'motor neuron: drives muscles directly',
  endocrine: 'endocrine neuron: releases hormones',
};
const GROUP_TEXT: Record<BrainGroup, string> = {
  mn9: 'MN9, the proboscis motor neuron. When it fires, the fly sticks out its proboscis to feed.',
  sugarR: 'Sugar taste neuron (right labellum). Sweet in, “eat” out.',
  sugarL: 'Sugar taste neuron (left labellum). Sweet in, “eat” out.',
  bitterR: 'Bitter taste neuron (right labellum). It vetoes feeding.',
  lc4L: 'LC4, a looming detector (left eye). Fires when something gets big fast.',
  lc4R: 'LC4, a looming detector (right eye). Fires when something gets big fast.',
  lplc2L: 'LPLC2, a looming detector (left eye), tuned to things coming straight at it.',
  lplc2R: 'LPLC2, a looming detector (right eye), tuned to things coming straight at it.',
  gfL: 'The giant fibre (DNp01, left): the escape command. It can launch a take-off.',
  gfR: 'The giant fibre (DNp01, right): the escape command. It can launch a take-off.',
  dna02L: 'DNa02 (left), a descending neuron that steers turns.',
  dna02R: 'DNa02 (right), a descending neuron that steers turns.',
  mdnL: 'MDN (left), the “moonwalker” neuron: it makes the fly walk backwards.',
  mdnR: 'MDN (right), the “moonwalker” neuron: it makes the fly walk backwards.',
};
const TAG_KC = 1, TAG_PN = 2, TAG_MBON = 3, TAG_GROUP = 10;
const CLASS_MB = 4;

// Flow classes (FlyGM): afferent cyan, intrinsic green, efferent orange; mushroom body gold.
const CLASS_COLORS = ['#50dcff', '#3dd68c', '#ff8a3d', '#8a978c', '#ffd700'];

const VERT = /* glsl */`
attribute float aClass;
attribute vec2 aFlare;
attribute float aJit;
uniform float uTime, uSize, uPR, uTau, uBase, uMbBase, uCam;
uniform vec3 uColors[5];
uniform vec4 uMask;
uniform float uMaskMb;
varying vec3 vColor;
varying float vAlpha;
void main(){
  float c = aClass;
  vec3 col = c < .5 ? uColors[0] : c < 1.5 ? uColors[1] : c < 2.5 ? uColors[2] : c < 3.5 ? uColors[3] : uColors[4];
  float mask = c < .5 ? uMask.x : c < 1.5 ? uMask.y : c < 2.5 ? uMask.z : c < 3.5 ? uMask.w : uMaskMb;
  float dt = uTime - aFlare.x;
  float act = dt < 0. ? 0. : aFlare.y * exp(-dt / uTau);
  vec4 mv = modelViewMatrix * vec4(position, 1.);
  gl_Position = projectionMatrix * mv;
  float depth = clamp(1.3 - (-mv.z - uCam) * .55, .35, 1.35);
  float base = (c > 3.5 ? uMbBase : uBase) * (.55 + .9 * aJit);
  vAlpha = min(1., (base + act * 1.1) * depth) * mask;
  vColor = mix(col, vec3(1.), min(.55, act * .45));
  gl_PointSize = uPR * (uSize * (.75 + .5 * aJit) + act * uSize * 2.6) * (uCam / -mv.z);
}`;
const FRAG = /* glsl */`
varying vec3 vColor;
varying float vAlpha;
void main(){
  float d = length(gl_PointCoord - .5);
  float a = smoothstep(.5, .0, d);
  a *= a;
  if (a * vAlpha < .004) discard;
  gl_FragColor = vec4(vColor, a * vAlpha);
}`;

export type PickInfo = { index: number; title: string; body: string };
type Pin = { el: HTMLElement; indices: number[]; centre: THREE.Vector3 };

/** The Three.js cloud. Knows nothing about workers or the lab. */
export class BrainView {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, .1, 20);
  private points: THREE.Points;
  private geometry = new THREE.BufferGeometry();
  private material: THREE.ShaderMaterial;
  private flare: Float32Array;
  private flareAttr: THREE.BufferAttribute;
  private dirty = false;
  private positions: Float32Array;
  private yaw = -.35; private pitch = .18;
  private dragging: { x: number; y: number; moved: number; id: number } | null = null;
  private lastInteract = -1e9;
  private raf = 0;
  private visible = false;
  private t0 = performance.now();
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private observers: { disconnect(): void }[] = [];
  private marker: HTMLElement;
  private picked = -1;
  private pins: Pin[] = [];
  private hoverPending: { x: number; y: number } | null = null;
  private mask = [1, 1, 1, 1, 1];
  private readonly phone = matchMedia('(pointer: coarse)').matches || innerWidth < 700;
  onFrame: ((t: number) => void) | null = null;
  onPick: ((info: PickInfo | null, tapped: boolean) => void) | null = null;
  describe: (index: number) => PickInfo = (i) => ({ index: i, title: `Neuron ${i}`, body: '' });

  constructor(private host: HTMLElement, readonly meta: BrainMeta, readonly layout: BrainLayout) {
    const N = layout.N;
    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.phone ? 1.5 : 2));
    this.renderer.setClearColor(0x000000, 0);
    this.canvas = this.renderer.domElement;
    this.canvas.className = 'wb-canvas';
    host.prepend(this.canvas);
    this.marker = document.createElement('div'); this.marker.className = 'wb-marker'; this.marker.hidden = true; host.append(this.marker);

    // FlyWire: x right, y down, z depth. Three: y up, camera looks down -z.
    this.positions = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      this.positions[i * 3] = layout.xyz[i * 3];
      this.positions[i * 3 + 1] = -layout.xyz[i * 3 + 1];
      this.positions[i * 3 + 2] = -layout.xyz[i * 3 + 2];
    }
    const cls = new Float32Array(N), jit = new Float32Array(N);
    const mbSet = new Set([...meta.mb.kc, ...meta.mb.pn, ...meta.mb.mbon]);
    let seed = 7;
    for (let i = 0; i < N; i++) {
      cls[i] = mbSet.has(i) ? CLASS_MB : Math.min(3, layout.flow[i]);
      seed = (seed * 1664525 + 1013904223) >>> 0; jit[i] = seed / 4294967296;
    }
    this.flare = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) this.flare[i * 2] = -1e4;
    this.flareAttr = new THREE.BufferAttribute(this.flare, 2).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aClass', new THREE.BufferAttribute(cls, 1));
    this.geometry.setAttribute('aJit', new THREE.BufferAttribute(jit, 1));
    this.geometry.setAttribute('aFlare', this.flareAttr);
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.2);
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 }, uSize: { value: this.phone ? 2.4 : 2.9 }, uPR: { value: this.renderer.getPixelRatio() },
        uTau: { value: .3 }, uBase: { value: .07 }, uMbBase: { value: .3 }, uCam: { value: 2.9 },
        uColors: { value: CLASS_COLORS.map((c) => new THREE.Color(c)) },
        uMask: { value: new THREE.Vector4(1, 1, 1, 1) }, uMaskMb: { value: 1 },
      },
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.scene.add(this.points);
    this.camera.position.set(0, 0, 2.9);

    this.bindInput();
    const resize = new ResizeObserver(() => this.fit()); resize.observe(host); this.observers.push(resize);
    const io = new IntersectionObserver(([entry]) => { this.visible = entry.isIntersecting; this.loop(); });
    io.observe(host); this.observers.push(io);
    const onVisibility = () => this.loop();
    document.addEventListener('visibilitychange', onVisibility);
    this.observers.push({ disconnect: () => document.removeEventListener('visibilitychange', onVisibility) });
    this.fit();
  }

  get now(): number { return (performance.now() - this.t0) / 1000; }

  /** Look: base brightness of the rest of the brain vs. the mushroom body, and how fast flares fade. */
  setLook(look: { base?: number; mbBase?: number; tau?: number }): void {
    const u = this.material.uniforms;
    if (look.base !== undefined) u.uBase.value = look.base;
    if (look.mbBase !== undefined) u.uMbBase.value = look.mbBase;
    if (look.tau !== undefined) u.uTau.value = look.tau;
  }

  /** Class 0..3 = flow, 4 = mushroom body. Off classes stay as a faint ghost. */
  setClassVisible(cls: number, on: boolean): void {
    this.mask[cls] = on ? 1 : .07;
    const m = this.mask;
    (this.material.uniforms.uMask.value as THREE.Vector4).set(m[0], m[1], m[2], m[3]);
    this.material.uniforms.uMaskMb.value = m[4];
  }

  /** Flare neuron i to `level` (0..1) unless it's already brighter. `delay` staggers it (s). */
  excite(i: number, level: number, delay = 0): void {
    const now = this.now, f = this.flare, t = f[i * 2], dt = now - t;
    const current = dt < 0 ? f[i * 2 + 1] : f[i * 2 + 1] * Math.exp(-dt / this.material.uniforms.uTau.value);
    if (level <= current + .02) return;
    f[i * 2] = now + delay; f[i * 2 + 1] = Math.min(1.4, level);
    this.dirty = true;
  }

  clearActivity(): void {
    for (let i = 0; i < this.layout.N; i++) { this.flare[i * 2] = -1e4; this.flare[i * 2 + 1] = 0; }
    this.dirty = true;
  }

  /** Small HTML labels pinned to the centre of a neuron group. */
  setPins(pins: { label: string; indices: number[]; hint?: string }[]): void {
    for (const pin of this.pins) pin.el.remove();
    this.pins = pins.filter((p) => p.indices.length).map((p) => {
      const el = document.createElement('span'); el.className = 'wb-pin'; el.textContent = p.label;
      if (p.hint) el.title = p.hint;
      this.host.append(el);
      const centre = new THREE.Vector3();
      for (const i of p.indices) centre.add(new THREE.Vector3(this.positions[i * 3], this.positions[i * 3 + 1], this.positions[i * 3 + 2]));
      centre.divideScalar(p.indices.length);
      return { el, indices: p.indices, centre };
    });
  }

  setPinHot(label: string, hot: boolean): void {
    for (const pin of this.pins) if (pin.el.textContent === label) pin.el.classList.toggle('hot', hot);
  }

  select(index: number): void { this.picked = index; this.marker.hidden = index < 0; }

  dispose(): void {
    cancelAnimationFrame(this.raf); this.raf = 0;
    for (const o of this.observers) o.disconnect();
    this.geometry.dispose(); this.material.dispose(); this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove(); this.marker.remove(); for (const pin of this.pins) pin.el.remove();
  }

  // ---------------------------------------------------------------- internals
  private fit(): void {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Keep the whole brain (x spans -1..1) in frame on narrow viewports.
    const dist = Math.max(2.45, 1.18 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / this.camera.aspect);
    this.camera.position.z = dist; this.material.uniforms.uCam.value = dist;
    this.camera.updateProjectionMatrix();
    if (!this.raf) this.render();
  }

  private loop = (): void => {
    const run = this.visible && document.visibilityState === 'visible';
    if (!run) { cancelAnimationFrame(this.raf); this.raf = 0; return; }
    if (this.raf) return;
    let last = performance.now();
    const frame = (now: number) => {
      if (!(this.visible && document.visibilityState === 'visible')) { this.raf = 0; return; }
      const dt = Math.min(.1, (now - last) / 1000); last = now;
      if (!this.reduced && !this.dragging && now - this.lastInteract > 2500) this.yaw += dt * .12;
      this.onFrame?.(this.now);
      if (this.hoverPending) { const { x, y } = this.hoverPending; this.hoverPending = null; this.pickAt(x, y, false); }
      this.render();
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  };

  private render(): void {
    this.points.rotation.set(this.pitch, this.yaw, 0, 'XYZ');
    this.points.updateMatrixWorld();
    this.material.uniforms.uTime.value = this.now;
    if (this.dirty) { this.flareAttr.needsUpdate = true; this.dirty = false; }
    this.renderer.render(this.scene, this.camera);
    this.placeOverlays();
  }

  private project(x: number, y: number, z: number, out: { x: number; y: number }): boolean {
    const v = new THREE.Vector3(x, y, z).applyMatrix4(this.points.matrixWorld).project(this.camera);
    out.x = (v.x + 1) / 2 * this.host.clientWidth; out.y = (1 - v.y) / 2 * this.host.clientHeight;
    return v.z < 1;
  }

  private placeOverlays(): void {
    const p = { x: 0, y: 0 }, w = this.host.clientWidth;
    if (this.picked >= 0) {
      const i = this.picked;
      this.project(this.positions[i * 3], this.positions[i * 3 + 1], this.positions[i * 3 + 2], p);
      this.marker.style.transform = `translate(${p.x}px, ${p.y}px)`;
    }
    // Labels never sit on top of each other: nudge later ones down (then up) until clear.
    const placed: { x: number; y: number; left: boolean }[] = [];
    for (const pin of this.pins) {
      this.project(pin.centre.x, pin.centre.y, pin.centre.z, p);
      const left = p.x > w * .62, width = pin.el.offsetWidth || 90;
      const clash = (y: number) => placed.some((o) => Math.abs(o.y - y) < 15 && (left ? p.x - width : p.x) < (o.left ? o.x : o.x + 120) && (left ? p.x : p.x + width) > (o.left ? o.x - 120 : o.x));
      let y = p.y;
      for (let k = 1; k < 8 && clash(y); k++) y = p.y + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 15;
      placed.push({ x: p.x, y, left });
      pin.el.classList.toggle('left', left);
      pin.el.style.transform = `translate(${p.x}px, ${y}px)`;
    }
  }

  private bindInput(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      this.dragging = { x: e.clientX, y: e.clientY, moved: 0, id: e.pointerId };
      this.lastInteract = performance.now();
    });
    c.addEventListener('pointermove', (e) => {
      const d = this.dragging;
      if (d && d.id === e.pointerId) {
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        d.moved += Math.abs(dx) + Math.abs(dy); d.x = e.clientX; d.y = e.clientY;
        if (d.moved > 6) {
          if (!c.hasPointerCapture(e.pointerId)) c.setPointerCapture(e.pointerId);
          this.yaw += dx * .008; this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch + dy * .006));
          this.lastInteract = performance.now();
          if (!this.raf) this.render();
        }
        return;
      }
      if (e.pointerType === 'mouse') { const r = c.getBoundingClientRect(); this.hoverPending = { x: e.clientX - r.left, y: e.clientY - r.top }; }
    });
    const end = (e: PointerEvent) => {
      const d = this.dragging; this.dragging = null;
      if (!d || d.id !== e.pointerId) return;
      if (c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId);
      if (d.moved <= 6 && e.type === 'pointerup') { const r = c.getBoundingClientRect(); this.pickAt(e.clientX - r.left, e.clientY - r.top, true); }
    };
    c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
    c.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !this.dragging && this.picked >= 0 && !this.pinned) { this.select(-1); this.onPick?.(null, false); } });
  }
  private pinned = false;

  /** Nearest visible neuron to a screen point (within ~14 px), front-most on ties. */
  private pickAt(sx: number, sy: number, tapped: boolean): void {
    const m = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).multiply(this.points.matrixWorld);
    const e = m.elements, w = this.host.clientWidth, h = this.host.clientHeight, P = this.positions;
    const cls = this.geometry.getAttribute('aClass').array as Float32Array;
    const radius = tapped && this.phone ? 18 : 12;
    let best = -1, bestScore = radius * radius;
    for (let i = 0, n = this.layout.N; i < n; i++) {
      if (this.mask[cls[i]] < 1) continue;
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      const cw = e[3] * x + e[7] * y + e[11] * z + e[15];
      const px = ((e[0] * x + e[4] * y + e[8] * z + e[12]) / cw + 1) / 2 * w - sx;
      if (px > radius || px < -radius) continue;
      const py = (1 - (e[1] * x + e[5] * y + e[9] * z + e[13]) / cw) / 2 * h - sy;
      if (py > radius || py < -radius) continue;
      // Prefer lit and front-most neurons slightly.
      const lit = this.flare[i * 2 + 1] > .05 && this.now - this.flare[i * 2] < .6 ? .6 : 1;
      const score = (px * px + py * py) * lit + cw * 2;
      if (score < bestScore) { bestScore = score; best = i; }
    }
    if (best < 0) {
      if (tapped) { this.pinned = false; this.select(-1); this.onPick?.(null, true); }
      return;
    }
    if (!tapped && this.pinned) return;
    this.pinned = tapped;
    this.select(best);
    this.onPick?.(this.describe(best), tapped);
    if (!this.raf) this.render();
  }
}

// ------------------------------------------------------------------ the panel
export interface WholeBrainOptions {
  /** The selected fly's live mushroom body (read-only). */
  circuit: () => CircuitView;
  /** kcFraction the lab was built with (phones may run fewer Kenyon cells). */
  kcFraction: number;
  flyName: () => string;
}

const nf = (v: number) => Math.round(v).toLocaleString('en-US');
const hz = (v: number) => v < 10 ? v.toFixed(1) : Math.round(v).toString();

/** Mount the "whole brain" section. Loads nothing until it's about to scroll into view. */
export function mountWholeBrain(section: HTMLElement, opts: WholeBrainOptions): { dispose(): void } {
  section.innerHTML = `
  <div class="wb-copy">
    <h2>The whole brain.</h2>
    <p class="wb-lede">Every dot is a real neuron. All <strong>138,639</strong> that FlyWire mapped in one adult fly, each where it really sits. The gold ones are the mushroom body. <span id="wb-fly">Your fly</span> is running that part right now, and its own activity lights them up.</p>
    <div class="wb-mode" role="group" aria-label="What lights the brain">
      <button id="wb-mode-mb" class="active" aria-pressed="true">Mushroom body<small>live, from your fly</small></button>
      <button id="wb-mode-full" aria-pressed="false">Whole brain<small>spiking, on this device</small></button>
    </div>
    <div class="wb-full" id="wb-full">
      <button class="primary-button wb-run" id="wb-run">Run the whole brain <span>≈7 MB</span></button>
      <p class="wb-note" id="wb-run-note">Every neuron spiking, 2.7 million connections, in a background thread. Nothing leaves your device.</p>
      <div class="wb-status" id="wb-status" role="status" aria-live="polite" hidden></div>
      <div class="wb-readouts" id="wb-readouts" hidden>
        <p class="wb-banner"><strong>138,639</strong> real fly neurons running on this device</p>
        <dl>
          <div><dt>MN9 · feeding</dt><dd><output id="wb-mn9">0</output> Hz</dd></div>
          <div><dt>Giant fibre · L / R</dt><dd><output id="wb-gf">0 / 0</output> Hz</dd></div>
          <div><dt>Spikes / s</dt><dd><output id="wb-spikes">0</output></dd></div>
          <div><dt>Active or settling</dt><dd><output id="wb-awake">0</output></dd></div>
        </dl>
        <p class="wb-speed" id="wb-speed"></p>
      </div>
      <div class="wb-demos" id="wb-demos" role="group" aria-label="Give the brain something" hidden>
        <button data-demo="sugar">Taste sugar</button>
        <button data-demo="bitter">Sugar + bitter</button>
        <button data-demo="loom">Something looms (left)</button>
        <button data-demo="rest">Rest</button>
      </div>
      <div class="wb-drive" id="wb-drive-row" hidden>
        <label><input type="checkbox" id="wb-drive" checked> Let it drive <b id="wb-drive-name">your fly</b> in the room</label>
        <p>Its feet feed the taste neurons; other flies rushing at it feed the looming detectors. It only bites when its MN9 fires, and it jumps when its giant fibre does. The room runs at 1× while this is on: the brain can only think in real time.</p>
        <button type="button" id="wb-swoop">Swoop at it from the left</button>
      </div>
      <p class="wb-watch" id="wb-watch" aria-live="polite" hidden></p>
    </div>
    <details class="wb-honest"><summary>What's real here</summary>
      <p>Positions are real: FlyWire v783, one dot per neuron. The colours are FlyWire's flow classes: cyan brings signals in, green stays inside, orange sends them out.</p>
      <p>The spiking model is Shiu et al. 2024: leaky integrate-and-fire neurons, fixed synapses, every connection with at least 5 synapses. Nothing in it learns.</p>
      <p>I don't feed smell into it. In this model odour input runs away: about 8,000 neurons join in, around 600,000 spikes a second. So smell, and learning, stay in the mushroom-body model your flies run.</p>
    </details>
  </div>
  <div class="wb-stage">
    <div class="wb-viewport" id="wb-viewport" aria-label="All 138,639 neurons of a fruit fly brain at their real positions. Drag to turn." role="img">
      <div class="wb-empty" id="wb-empty">Loading 138,639 neuron positions…</div>
    </div>
    <div class="wb-legend" role="group" aria-label="Highlight by class">
      <button data-cls="0" aria-pressed="true"><i style="--dot:#50dcff"></i>In <small>afferent</small></button>
      <button data-cls="1" aria-pressed="true"><i style="--dot:#3dd68c"></i>Inside <small>intrinsic</small></button>
      <button data-cls="2" aria-pressed="true"><i style="--dot:#ff8a3d"></i>Out <small>efferent</small></button>
      <button data-cls="4" aria-pressed="true"><i style="--dot:#ffd700"></i>Mushroom body</button>
    </div>
    <p class="wb-detail" id="wb-detail" aria-live="polite">Drag to turn it. Point at or tap any dot to see what it is.</p>
  </div>`;
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => section.querySelector<T>(`#${id}`)!;
  const viewport = $('wb-viewport'), empty = $('wb-empty'), detail = $('wb-detail');
  const brain = fullBrain();
  let view: BrainView | null = null;
  let mode: 'mb' | 'full' = 'mb';
  let disposed = false;
  let kcMap: number[] | null = null; // circuit.kc index -> whole-brain index
  let kcMapFor = -1;
  let tag: Uint8Array, tagIndex: Int32Array;
  let lastMb = 0, loomEndMs = -1;
  const cleanups: (() => void)[] = [];

  const buildKcMap = (meta: BrainMeta, length: number) => {
    kcMapFor = length;
    if (length === meta.mb.kc.length) { kcMap = meta.mb.kc; return; }
    const kept = keptKcIndices(meta.mb.kc.length, opts.kcFraction);
    kcMap = kept.length === length ? kept.map((k) => meta.mb.kc[k]) : null;
  };

  const describe = (meta: BrainMeta, layout: BrainLayout) => (i: number): PickInfo => {
    const flow = FLOW_NAMES[layout.flow[i]] ?? 'Unclassified';
    const sc = meta.superClasses[layout.superClass[i]];
    const what = sc ? SUPER_TEXT[sc] ?? sc.replace(/_/g, ' ') : 'no class in the annotations';
    const t = tag[i];
    let title = `Neuron ${nf(i + 1)} of 138,639`, body = `${flow} · ${what}.`;
    if (t >= TAG_GROUP) {
      const group = GROUP_KEYS[t - TAG_GROUP];
      title = GROUP_TEXT[group].split(/[.,:]/)[0]; body = `${GROUP_TEXT[group]} ${flow}.`;
    } else if (t === TAG_KC) {
      const k = tagIndex[i], run = kcMap ? kcMap.includes(i) : true;
      title = `Kenyon cell ${nf(k + 1)} of 2,597`;
      body = `A memory cell in the right mushroom body. ${run ? `${opts.flyName()} runs this one live.` : 'Not run on this device (lite mode keeps fewer).'}`;
    } else if (t === TAG_PN) {
      title = `Projection neuron ${tagIndex[i] + 1} of 139`;
      body = `Relays one smell channel from the antennal lobe to the mushroom body. ${opts.flyName()} runs this one live.`;
    } else if (t === TAG_MBON) {
      const type = opts.circuit().mbonTypes[tagIndex[i]];
      title = `Mushroom body output neuron${type ? ` ${type}` : ''}`;
      body = `Reads the Kenyon cells. Dopamine changes its synapses, and that change is the memory. ${opts.flyName()} runs this one live.`;
    }
    return { index: i, title, body };
  };

  const init = async () => {
    let data: { meta: BrainMeta; layout: BrainLayout };
    try { data = await loadBrainLayout(); } catch (error) {
      empty.textContent = `Couldn't load the neuron positions. ${(error as Error).message}`; return;
    }
    if (disposed) return;
    const { meta, layout } = data;
    tag = new Uint8Array(meta.N); tagIndex = new Int32Array(meta.N).fill(-1);
    meta.mb.kc.forEach((n, k) => { tag[n] = TAG_KC; tagIndex[n] = k; });
    meta.mb.pn.forEach((n, k) => { tag[n] = TAG_PN; tagIndex[n] = k; });
    meta.mb.mbon.forEach((n, k) => { tag[n] = TAG_MBON; tagIndex[n] = k; });
    GROUP_KEYS.forEach((g, k) => { for (const n of meta.groups[g] ?? []) tag[n] = TAG_GROUP + k; });
    try { view = new BrainView(viewport, meta, layout); } catch (error) {
      empty.textContent = 'This browser could not start WebGL, so I can\'t draw the brain here. The rest of the page still works.';
      console.error('Whole-brain viewer: WebGL failed', error); return;
    }
    empty.hidden = true;
    view.describe = describe(meta, layout);
    view.onPick = (info) => {
      detail.innerHTML = info ? `<strong></strong> <span></span>` : 'Drag to turn it. Point at or tap any dot to see what it is.';
      if (info) { detail.querySelector('strong')!.textContent = info.title; detail.querySelector('span')!.textContent = info.body; }
    };
    view.onFrame = (now) => { if (mode === 'mb' && now - lastMb > 1 / 15) { lastMb = now; lightMushroomBody(meta); } };
    applyMode();
  };

  const lightMushroomBody = (meta: BrainMeta) => {
    if (!view) return;
    const c = opts.circuit();
    for (let i = 0; i < c.pn.length && i < meta.mb.pn.length; i++) if (c.pn[i] > .01) view.excite(meta.mb.pn[i], Math.min(1, c.pn[i]));
    if (kcMapFor !== c.kc.length) buildKcMap(meta, c.kc.length);
    if (kcMap) for (let k = 0; k < c.kc.length; k++) if (c.kc[k] > 0) view.excite(kcMap[k], Math.min(1, .35 + c.kc[k] * 3));
    let peak = 1e-6; for (const v of c.mbon) peak = Math.max(peak, v);
    for (let i = 0; i < c.mbon.length && i < meta.mb.mbon.length; i++) if (c.mbon[i] > .02 * peak) view.excite(meta.mb.mbon[i], .3 + .7 * c.mbon[i] / peak);
  };

  const applyMode = () => {
    const full = mode === 'full';
    $('wb-mode-mb').classList.toggle('active', !full); $('wb-mode-mb').setAttribute('aria-pressed', String(!full));
    $('wb-mode-full').classList.toggle('active', full); $('wb-mode-full').setAttribute('aria-pressed', String(full));
    section.classList.toggle('full-mode', full);
    if (full) brain.resume(); else brain.pause();
    paint();
    if (!view) return;
    view.clearActivity();
    if (full) {
      view.setLook({ base: .1, mbBase: .14, tau: .22 });
      const g = view.meta.groups;
      view.setPins([
        { label: 'MN9 · feeding', indices: g.mn9 }, { label: 'Giant fibre', indices: [...g.gfL, ...g.gfR] },
        { label: 'Taste', indices: [...g.sugarR, ...g.bitterR] }, { label: 'Looming · left eye', indices: [...g.lc4L, ...g.lplc2L] },
      ]);
    } else {
      view.setLook({ base: .11, mbBase: .4, tau: .35 });
      view.setPins([{ label: 'Mushroom body', indices: view.meta.mb.kc }, { label: 'Projection neurons', indices: view.meta.mb.pn }]);
      brain.pause();
    }
  };

  const setWatch = (text: string) => { const w = $('wb-watch'); w.hidden = !text || mode !== 'full'; w.textContent = text; };
  let loadTimer = 0, loadStart = 0, errorMessage = '';
  /** One place decides what the controls show: mode (what lights the brain) x worker state. */
  const paint = () => {
    const state = brain.state, full = mode === 'full', live = state === 'running' || state === 'paused';
    const status = $('wb-status'), run = $<HTMLButtonElement>('wb-run'), label = run.firstChild!, size = run.querySelector('span')!;
    run.hidden = full && (live || state === 'loading');
    $('wb-run-note').hidden = run.hidden || live;
    label.textContent = live ? 'Back to the whole brain ' : state === 'loading' ? 'Loading the whole brain… ' : state === 'error' ? 'Try the whole brain again ' : 'Run the whole brain ';
    size.hidden = live || state === 'loading';
    $('wb-readouts').hidden = !(full && live); $('wb-demos').hidden = !(full && live); $('wb-drive-row').hidden = !live;
    $('wb-watch').hidden = !(full && live) || !$('wb-watch').textContent;
    status.hidden = !full || !(state === 'loading' || state === 'error');
    status.classList.toggle('error', state === 'error');
    if (state === 'error') status.textContent = `The whole brain didn't start. ${errorMessage} The mushroom-body view still works.`;
  };
  const paintState = (state: FullBrainState, message?: string) => {
    clearInterval(loadTimer);
    if (state === 'loading') {
      loadStart = performance.now();
      $('wb-status').innerHTML = '<span class="wb-bar"><i></i></span><span id="wb-load-text">Loading 2.7 million connections…</span>';
      loadTimer = window.setInterval(() => { const el = section.querySelector('#wb-load-text'); if (el) el.textContent = `Loading 2.7 million connections… ${Math.round((performance.now() - loadStart) / 1000)} s`; }, 500);
    }
    if (state === 'error') errorMessage = (message ?? 'Unknown error.').replace(/([^.])$/, '$1.');
    if (state === 'running' && brain.loadMs) $('wb-speed').dataset.load = `Loaded in ${(brain.loadMs / 1000).toFixed(1)} s.`;
    paint();
  };
  cleanups.push(brain.onState(paintState));
  cleanups.push(brain.onActivity((activity: BrainActivity, r: FullBrainReadout) => {
    if (loomEndMs >= 0 && activity.tMs >= loomEndMs) { brain.setDemoInputs({ loomL: 0 }); loomEndMs = -1; }
    $('wb-mn9').textContent = hz(r.mn9Hz);
    $('wb-gf').textContent = `${hz(r.gfLHz)} / ${hz(r.gfRHz)}`;
    $('wb-spikes').textContent = nf(r.spikesPerSec);
    $('wb-awake').textContent = nf(r.awake);
    const f = r.realTimeFactor;
    $('wb-speed').textContent = `${f >= .95 ? 'Running in real time.' : `Brain time runs at ${f.toFixed(2)}× real time here: your device is doing ${nf(activity.windowMs)} ms of brain in ${nf(activity.windowMs / Math.max(.01, f))} ms.`} ${(activity.tMs / 1000).toFixed(1)} s of brain time so far. ${$('wb-speed').dataset.load ?? ''}`;
    if (!view || mode !== 'full') return;
    // Spread the window's spikes across the wall time until the next reply, so it reads as a flicker, not a strobe.
    const spread = Math.min(.5, activity.windowMs / 1000 / Math.max(.05, f));
    const s = activity.spiked;
    for (let k = 0; k < s.length; k++) view.excite(s[k], 1, Math.random() * spread);
    view.setPinHot('MN9 · feeding', r.mn9Hz > 20);
    view.setPinHot('Giant fibre', Math.max(r.gfLHz, r.gfRHz) > 20);
    view.setPinHot('Taste', brain.inputHz('sugarR') > 0 || brain.inputHz('bitterR') > 0);
    view.setPinHot('Looming · left eye', brain.inputHz('lc4L') > 0);
  }));

  const startFull = () => {
    mode = 'full'; applyMode();
    if (brain.state === 'idle' || brain.state === 'error') brain.start('/brain/').catch(() => { /* painted by onState */ });
  };
  $('wb-run').onclick = startFull;
  $('wb-mode-full').onclick = () => { mode = 'full'; applyMode(); };
  $('wb-mode-mb').onclick = () => { mode = 'mb'; applyMode(); };
  section.querySelectorAll<HTMLButtonElement>('[data-demo]').forEach((b) => b.onclick = () => {
    section.querySelectorAll('[data-demo]').forEach((o) => o.classList.toggle('active', o === b && b.dataset.demo !== 'rest'));
    const demo = b.dataset.demo;
    if (demo === 'sugar') { brain.setDemoInputs({ sugar: 1, bitter: 0, loomL: 0 }); loomEndMs = -1; setWatch('Sugar lights the taste neurons, and MN9 starts firing: the brain decides to stick its proboscis out and eat.'); }
    if (demo === 'bitter') { brain.setDemoInputs({ sugar: 1, bitter: 1, loomL: 0 }); loomEndMs = -1; setWatch('Same sugar, plus bitter. Watch MN9 go quiet: bitter vetoes eating. Same result as Shiu et al. 2024, in the same wiring.'); }
    if (demo === 'loom') {
      brain.setDemoInputs({ sugar: 0, bitter: 0, loomL: 1 }); loomEndMs = (brain.latest()?.tMs ?? 0) + 500;
      setWatch('Half a second of something looming at the left eye. LC4 and LPLC2 fire, then the giant fibre does: that is the escape jump.');
    }
    if (demo === 'rest') { brain.rest(); loomEndMs = -1; setWatch('All inputs off. Watch the activity die down.'); }
  });
  section.querySelectorAll<HTMLButtonElement>('[data-cls]').forEach((b) => b.onclick = () => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    view?.setClassVisible(Number(b.dataset.cls), on);
    if (Number(b.dataset.cls) === 1) view?.setClassVisible(3, on); // the 14 unclassified ride with "inside"
  });

  // Fly name in the copy.
  let nameTimer = 0;
  const paintName = () => { const el = section.querySelector('#wb-fly'); if (el) el.textContent = opts.flyName(); };
  paintName(); nameTimer = window.setInterval(paintName, 1000);

  // Lazy: the 1.1 MB positions load only as the section approaches. Off-screen: the worker pauses too.
  let started = false;
  const near = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting && !started) { started = true; void init(); }
  }, { rootMargin: '600px 0px' });
  near.observe(section);
  const onScreen = new IntersectionObserver(([entry]) => {
    if (mode !== 'full') return;
    if (entry.isIntersecting && document.visibilityState === 'visible') brain.resume(); else if (brain.state === 'running') brain.pause();
  });
  onScreen.observe(section);
  const onVisibility = () => { if (mode !== 'full') return; if (document.visibilityState === 'visible') brain.resume(); else brain.pause(); };
  document.addEventListener('visibilitychange', onVisibility);

  return {
    dispose() {
      disposed = true; clearInterval(nameTimer); clearInterval(loadTimer);
      near.disconnect(); onScreen.disconnect(); document.removeEventListener('visibilitychange', onVisibility);
      for (const c of cleanups) c();
      view?.dispose(); view = null;
      brain.dispose();
    },
  };
}

const GROUP_KEYS: BrainGroup[] = ['mn9', 'sugarR', 'sugarL', 'bitterR', 'lc4L', 'lc4R', 'lplc2L', 'lplc2R', 'gfL', 'gfR', 'dna02L', 'dna02R', 'mdnL', 'mdnR'];

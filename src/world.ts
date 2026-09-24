import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Snapshot, Odor, WorldItem, WorldItemKind, FlyView, TerrainBlock } from './simulation/types';
import { groundAt } from './simulation/terrain';
import { cssColor } from './theme';

const HALF = 16; // must match the engine's WORLD_HALF
const ITEM_BOUND = 15;
const PLUME_SIGMA = 4;
const PLUME_SIZE = 30;
const groundY = 0.03;
const phone = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
const TRAIL_CAPACITY = 240;
const TRAIL_STEP = .08;
const TRAIL_TELEPORT = 3;
const TRAIL_LIFE = 8;
const SELECTED_TRAIL_LIFE = 10;
const TRAIL_Y_OFFSET = .11;
const TRAIL_WIDTH = .14;
const SELECTED_TRAIL_WIDTH = .24;

const sphere = new THREE.SphereGeometry(1, phone ? 12 : 18, phone ? 8 : 12);
const legGeoUpper = new THREE.CylinderGeometry(.022, .032, 1, 6);
const legGeoLower = new THREE.CylinderGeometry(.009, .021, 1, 6);
function themed<T extends THREE.Material>(material:T,token:string):T{material.userData.themeColor=token;return material;}
function mat(token: string, roughness = .75) { return themed(new THREE.MeshStandardMaterial({ color: cssColor(token), roughness }),token); }
function flyMat(base:string,tint:string,mix:number,roughness:number){const material=new THREE.MeshStandardMaterial({color:new THREE.Color(cssColor(base)).lerp(new THREE.Color(tint),mix),roughness});material.userData.flyTheme={base,tint,mix};return material;}
function ellipsoid(parent: THREE.Object3D, material: THREE.Material, position: number[], scale: number[], shadow = true) {
  const mesh = new THREE.Mesh(sphere, material);
  mesh.position.set(position[0], position[1], position[2]); mesh.scale.set(scale[0], scale[1], scale[2]);
  mesh.castShadow = shadow; parent.add(mesh); return mesh;
}
function cylinderBetween(a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material) {
  const d = new THREE.Vector3().subVectors(b, a);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius * .7, radius, d.length(), 6), material);
  mesh.position.copy(a).add(b).multiplyScalar(.5); mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); return mesh;
}

interface FlyRig {
  id: string;
  group: THREE.Group;
  body: THREE.Group;
  legs: { upper: THREE.Mesh; lower: THREE.Mesh; side: number; i: number }[];
  wings: THREE.Mesh[];
  proboscis: THREE.Group;
  head: THREE.Mesh;
  antennae: THREE.Mesh[];
  shadow: THREE.Mesh;
  heightLine: THREE.Line;
  ring: THREE.Mesh;
  label: HTMLButtonElement;
}

interface FlyTrail {
  color: string;
  ribbon: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  material: THREE.ShaderMaterial;
  positions: Float32Array;
  sides: Float32Array;
  born: Float32Array;
  along: Float32Array;
  indices: Uint16Array;
  positionAttribute: THREE.BufferAttribute;
  sideAttribute: THREE.BufferAttribute;
  bornAttribute: THREE.BufferAttribute;
  alongAttribute: THREE.BufferAttribute;
  indexAttribute: THREE.BufferAttribute;
  head: number;
  count: number;
  hasLast: boolean;
  lastX: number;
  lastY: number;
  lastZ: number;
  lastSideX: number;
  lastSideZ: number;
}

// Trail palette lives here: darker ribbons on the pale floor, lighter ones on the dark floor.
function trailColor(flyColor: string) {
  const color = new THREE.Color(flyColor), hsl = { h: 0, s: 0, l: 0 };
  const floor = { h: 0, s: 0, l: 0 };
  new THREE.Color(cssColor('--world-background')).getHSL(floor);
  color.getHSL(hsl);
  const [lo, hi] = floor.l < .4 ? [.58, .72] : [.38, .56];
  return color.setHSL(hsl.h, Math.min(1, hsl.s + .16), THREE.MathUtils.clamp(hsl.l - .05, lo, hi));
}

const wingMat = themed(new THREE.MeshPhysicalMaterial({ color: cssColor('--world-wing'), transparent: true, opacity: .5, roughness: .2, metalness: .05, side: THREE.DoubleSide, depthWrite: false }),'--world-wing');
const blurMat = themed(new THREE.MeshBasicMaterial({ color: cssColor('--world-wing-blur'), transparent: true, opacity: .22, side: THREE.DoubleSide, depthWrite: false }),'--world-wing-blur');
const shadowMat = themed(new THREE.MeshBasicMaterial({ color: cssColor('--world-shadow'), transparent: true, opacity: .28, depthWrite: false }),'--world-shadow');
const shadowGeo = new THREE.CircleGeometry(.42, 20);
const ringGeo = new THREE.RingGeometry(.62, .72, 32);

export class FlyWorld {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, .1, 220);
  private controls: OrbitControls;
  private rigs = new Map<string, FlyRig>();
  private foodMeshes: THREE.Mesh[][] = [];
  private dishes: THREE.Group[] = [];
  private plumes: THREE.Mesh[] = [];
  private markMeshes: THREE.Mesh[] = [];
  private trails = new Map<string, FlyTrail>();
  private trace = true;
  private following = false;
  private lastTime = -1;
  private resize: ResizeObserver;
  private snapshot: Snapshot | null = null;
  private raycaster = new THREE.Raycaster();
  private placement: Odor | WorldItemKind | 'remove' | null = null;
  private itemViews = new Map<string, { group: THREE.Group; food: THREE.Mesh[]; plume: THREE.Mesh | null; label: HTMLElement }>();
  private itemLabels: HTMLElement;
  private flyLabels: HTMLElement;
  private showPlumes = false;
  private selectedItem: string | null = null;
  private selectionRing = new THREE.Mesh(new THREE.RingGeometry(.84, .92, 48), themed(new THREE.MeshBasicMaterial({ color: cssColor('--world-selection'), side: THREE.DoubleSide, depthWrite: false }),'--world-selection'));
  /** names = fly names + compact dish counts (+ selected/hovered/close-up object labels); all = everything; off = selected only. */
  private labelMode: 'names' | 'all' | 'off' = 'all';
  private hoveredItem: string | null = null;
  private flashes: THREE.Mesh[] = [];
  private terrainKey = '';
  private terrainMeshes: THREE.Mesh[] = [];
  private blocks: TerrainBlock[] = [];
  private frameTimes: number[] = [];
  private lastFrame = performance.now();
  private pixelRatio: number;
  public onSelect: ((uid: string | null) => void) | null = null;
  public onSelectFly: ((id: string) => void) | null = null;
  public onDrop: ((kind: WorldItemKind, x: number, z: number) => void) | null = null;
  public onRemove: ((uid: string) => void) | null = null;
  public onPlace: ((id: Odor, x: number, z: number) => void) | null = null;
  /** Drag-to-move for the selected object: preview validity while dragging, commit on release. */
  public canMove: ((uid: string, x: number, z: number) => boolean) | null = null;
  public onMove: ((uid: string, x: number, z: number) => void) | null = null;
  private drag: { uid: string; startX: number; startY: number; active: boolean; x: number; z: number; ok: boolean; ox: number; oz: number } | null = null;
  private ghost = new THREE.Mesh(new THREE.RingGeometry(.9, 1.05, 40), themed(new THREE.MeshBasicMaterial({ color: cssColor('--world-valid'), side: THREE.DoubleSide, transparent: true, opacity: .85, depthWrite: false }),'--world-valid'));

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: !phone, alpha: true, powerPreference: 'high-performance' });
    this.pixelRatio = Math.min(window.devicePixelRatio, phone ? 1.5 : 2);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.2;
    this.renderer.domElement.setAttribute('aria-label', 'Interactive three-dimensional fly room. Drag to orbit, scroll to zoom, tap a fly to inspect its brain.');
    this.renderer.domElement.setAttribute('role', 'img');
    host.prepend(this.renderer.domElement);
    this.selectionRing.rotation.x = -Math.PI / 2; this.selectionRing.position.y = .13; this.selectionRing.visible = false; this.scene.add(this.selectionRing);
    this.itemLabels = document.createElement('div'); this.itemLabels.className = 'item-labels'; host.append(this.itemLabels);
    this.flyLabels = document.createElement('div'); this.flyLabels.className = 'fly-labels'; host.append(this.flyLabels);
    this.scene.background = new THREE.Color(cssColor('--world-background')); this.scene.fog = new THREE.Fog(cssColor('--world-background'), 62, 125);
    this.camera.position.set(...(phone ? [22, 27, 29] : [30, 32, 36]) as [number, number, number]);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 1, 0); this.controls.enableDamping = true; this.controls.dampingFactor = .08;
    this.controls.maxPolarAngle = Math.PI / 2.05; this.controls.minDistance = 3; this.controls.maxDistance = 85;
    this.controls.addEventListener('start', () => { this.following = false; });
    const hemi=new THREE.HemisphereLight(cssColor('--world-hemi-sky'),cssColor('--world-hemi-ground'),2.6);hemi.userData.themeSky='--world-hemi-sky';hemi.userData.themeGround='--world-hemi-ground';this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(cssColor('--world-sun'), 3); sun.userData.themeColor='--world-sun'; sun.position.set(-18, 34, 12); sun.castShadow = true;
    sun.shadow.mapSize.set(phone ? 1024 : 2048, phone ? 1024 : 2048);
    Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, far: 90 }); sun.shadow.bias = -.0006; this.scene.add(sun);

    const base = new THREE.Mesh(new THREE.CylinderGeometry(25, 25.4, .8, 96), mat('--world-base')); base.position.y = -.5; base.receiveShadow = true; this.scene.add(base);
    const soil = new THREE.Mesh(new THREE.CylinderGeometry(24.6, 24.6, .18, 96), mat('--world-soil')); soil.position.y = -.06; soil.receiveShadow = true; this.scene.add(soil);
    const arena = new THREE.Mesh(new THREE.BoxGeometry(HALF * 2 + .2, .1, HALF * 2 + .2), mat('--world-arena')); arena.position.y = -.01; arena.receiveShadow = true; this.scene.add(arena);
    // Surveying lines describe world coordinates for the audience; flies never see them.
    const grid = new THREE.GridHelper(HALF * 2, HALF, cssColor('--world-grid-center'), cssColor('--world-grid')); grid.userData.themeGrid=true; grid.position.y = .046;
    (grid.material as THREE.Material).transparent = true; (grid.material as THREE.Material).opacity = .32; this.scene.add(grid);
    const rimMat = mat('--world-rim');
    for (const side of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(HALF * 2 + .6, .3, .2), rimMat); wall.position.set(0, .12, side * (HALF + .2)); wall.castShadow = true; this.scene.add(wall);
      const other = new THREE.Mesh(new THREE.BoxGeometry(.2, .3, HALF * 2 + .6), rimMat); other.position.set(side * (HALF + .2), .12, 0); other.castShadow = true; this.scene.add(other);
    }
    // Faint corner posts mark the top of the flight space (8 units of sky).
    const postMat = themed(new THREE.MeshBasicMaterial({ color: cssColor('--world-post'), transparent: true, opacity: .35 }),'--world-post');
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(.05, .05, 8, 6), postMat); post.position.set(sx * (HALF + .2), 4, sz * (HALF + .2)); this.scene.add(post);
    }
    this.createGarden();
    for (let i = 0; i < 2; i++) {
      const dish = new THREE.Group();
      const saucer = new THREE.Mesh(new THREE.CylinderGeometry(.65, .58, .12, 40), mat('--world-dish')); saucer.receiveShadow = true; saucer.castShadow = true; dish.add(saucer);
      const content = new THREE.Mesh(new THREE.CylinderGeometry(.48, .48, .05, 40), mat('--world-dish-content')); content.position.y = .09; dish.add(content);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(.57, .04, 8, 40), mat('--world-dish-rim')); rim.rotation.x = Math.PI / 2; rim.position.y = .09; dish.add(rim);
      const food: THREE.Mesh[] = [];
      for (let j = 0; j < 6; j++) { const angle = j * 2.4, r = j === 0 ? 0 : .22; food.push(ellipsoid(dish, mat('--world-food'), [Math.sin(angle) * r, .16, Math.cos(angle) * r], [.12, .07, .1])); }
      this.foodMeshes.push(food);
      this.scene.add(dish); this.dishes.push(dish);
      const scentToken=i?'--scent-b':'--scent-a';
      const plumeMaterial=new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        uniforms: { uColor: { value: new THREE.Color(cssColor(scentToken)) } },
        vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader: `varying vec2 vUv; uniform vec3 uColor; void main(){float d=length(vUv-.5)*${PLUME_SIZE.toFixed(1)};float c=exp(-d*d/(2.*${PLUME_SIGMA.toFixed(1)}*${PLUME_SIGMA.toFixed(1)}));gl_FragColor=vec4(uColor,c*.46);}`,
      });plumeMaterial.userData.themeUniform=scentToken;
      const plume = new THREE.Mesh(new THREE.PlaneGeometry(PLUME_SIZE, PLUME_SIZE), plumeMaterial);
      plume.rotation.x = -Math.PI / 2; plume.position.y = .06 + i * .001; plume.visible = false; this.scene.add(plume); this.plumes.push(plume);
    }
    const markMat = themed(new THREE.MeshBasicMaterial({ color: cssColor('--world-mark'), transparent: true, opacity: .3, depthWrite: false, side: THREE.DoubleSide }),'--world-mark');
    for (let i = 0; i < 40; i++) {
      const m = new THREE.Mesh(new THREE.CircleGeometry(2, 28), markMat.clone()); m.rotation.x = -Math.PI / 2; m.position.y = .07; m.visible = false; this.scene.add(m); this.markMeshes.push(m);
    }
    this.resize = new ResizeObserver(() => this.fit()); this.resize.observe(host); this.fit();
    // A tap selects/places; drags and multi-touch gestures never edit the world.
    const pointers = new Set<number>(); let startX = 0, startY = 0, moved = false;
    this.ghost.rotation.x = -Math.PI / 2; this.ghost.visible = false; this.scene.add(this.ghost);
    this.renderer.domElement.addEventListener('pointerdown', e => {
      pointers.add(e.pointerId);
      if (pointers.size === 1) { startX = e.clientX; startY = e.clientY; moved = false; this.maybeStartDrag(e); }
      else { moved = true; this.cancelDrag(); }
    }, { capture: true });
    this.renderer.domElement.addEventListener('pointermove', e => { if (pointers.size && Math.hypot(e.clientX - startX, e.clientY - startY) > 9) moved = true; this.dragMove(e); if (e.pointerType === 'mouse' && !pointers.size) this.hover(e); });
    this.renderer.domElement.addEventListener('pointerleave', () => { this.hoveredItem = null; });
    this.renderer.domElement.addEventListener('pointercancel', e => { pointers.delete(e.pointerId); moved = true; this.cancelDrag(); });
    this.renderer.domElement.addEventListener('pointerup', e => {
      const tap = pointers.size === 1 && !moved && e.button === 0; pointers.delete(e.pointerId);
      if (this.drag?.active) { this.endDrag(); return; }
      this.cancelDrag();
      if (tap) this.place(e);
    });
    this.renderer.domElement.addEventListener('dragover', e => { if (this.placement) e.preventDefault(); });
    this.renderer.domElement.addEventListener('drop', e => { e.preventDefault(); this.place(e); });
  }

  private createGarden() {
    const leafMat = mat('--world-leaf'), paleLeaf = mat('--world-pale-leaf'), stemMat = mat('--world-stem'), stone = mat('--world-stone'), bloom = mat('--world-bloom'), bloom2 = mat('--world-bloom-2');
    // A ring of plants outside the walls: scenery only, never obstacles or smells.
    const count = phone ? 12 : 20;
    for (let p = 0; p < count; p++) {
      const angle = p / count * Math.PI * 2 + .2, r = 19.5 + (p % 3) * 1.4;
      const x = Math.cos(angle) * r, z = Math.sin(angle) * r;
      const plant = new THREE.Group(); plant.position.set(x, 0, z);
      const stems = 5 + (p % 3);
      for (let j = 0; j < stems; j++) {
        const a = j * 2.4 + p, h = .9 + (j % 3) * .55 + (p % 4) * .25;
        const tip = new THREE.Vector3(Math.sin(a) * .6, h, Math.cos(a) * .6);
        const stem = cylinderBetween(new THREE.Vector3(), tip, .03, stemMat); plant.add(stem);
        const leaf = ellipsoid(plant, j % 2 ? leafMat : paleLeaf, [tip.x, tip.y, tip.z], [.3, .07, .85]);
        leaf.rotation.set(.5 + j * .08, a, .25);
        if (j === 0 && p % 3 === 0) ellipsoid(plant, p % 2 ? bloom : bloom2, [tip.x, tip.y + .25, tip.z], [.22, .16, .22]);
      }
      this.scene.add(plant);
      ellipsoid(this.scene, stone, [x + .8, .15, z + .3], [.6, .26, .4]);
    }
    // Grass tufts and pebbles, instanced so they're cheap on phones.
    const tuftGeo = new THREE.ConeGeometry(.08, .55, 4);
    const tufts = new THREE.InstancedMesh(tuftGeo, mat('--world-tuft'), phone ? 160 : 360);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    for (let i = 0; i < tufts.count; i++) {
      const a = i * 2.39996, r = 17.3 + (i * 37 % 70) / 10;
      e.set(((i * 13) % 7 - 3) * .06, a, ((i * 11) % 7 - 3) * .06); q.setFromEuler(e);
      m.compose(new THREE.Vector3(Math.cos(a) * r, .22, Math.sin(a) * r), q, new THREE.Vector3(1, .7 + (i % 5) * .15, 1));
      tufts.setMatrixAt(i, m);
    }
    this.scene.add(tufts);
    const pebbles = new THREE.InstancedMesh(sphere, mat('--world-pebble'), 60);
    for (let i = 0; i < 60; i++) {
      const a = i * 1.7, r = 17 + (i * 29 % 60) / 10;
      m.compose(new THREE.Vector3(Math.cos(a) * r, .05, Math.sin(a) * r), q.identity(), new THREE.Vector3(.14 + (i % 3) * .06, .07, .17));
      pebbles.setMatrixAt(i, m);
    }
    this.scene.add(pebbles);
  }

  private createFly(view: FlyView): FlyRig {
    const tint = new THREE.Color(view.color);
    const shell = flyMat('--world-fly-shell',view.color,.45,.5), dark = flyMat('--world-fly-dark',view.color,.25,.5), leg = mat('--world-leg', .7), eye = mat('--world-eye', .32);
    const group = new THREE.Group(), body = new THREE.Group();
    group.add(body); body.scale.setScalar(.78);
    ellipsoid(body, shell, [0, .45, -.24], [.26, .23, .43], false);
    ellipsoid(body, dark, [0, .50, .17], [.23, .25, .27], false);
    const head = ellipsoid(body, shell, [0, .51, .46], [.24, .19, .20], false);
    ellipsoid(body, eye, [-.19, .56, .51], [.105, .14, .12], false); ellipsoid(body, eye, [.19, .56, .51], [.105, .14, .12], false);
    const proboscis = new THREE.Group();
    proboscis.add(cylinderBetween(new THREE.Vector3(0, .43, .58), new THREE.Vector3(0, .18, .86), .025, mat('--world-proboscis')));
    ellipsoid(proboscis, mat('--world-proboscis-tip'), [0, .17, .88], [.065, .025, .045], false);
    proboscis.visible = false; body.add(proboscis);
    for (let i = 0; i < 3; i++) {
      const stripe = new THREE.Mesh(new THREE.TorusGeometry(.18 - i * .018, .025, 5, 20), dark);
      stripe.position.set(0, .44, -.13 - i * .13); stripe.scale.y = .8; body.add(stripe);
    }
    const wings: THREE.Mesh[] = [], antennae: THREE.Mesh[] = [], legs: FlyRig['legs'] = [];
    for (const side of [-1, 1]) {
      const wing = ellipsoid(body, wingMat, [side * .29, .72, -.27], [.20, .014, .56], false); wing.rotation.y = side * .38; wing.rotation.z = side * .12; wings.push(wing);
      body.add(cylinderBetween(new THREE.Vector3(side * .1, .58, .59), new THREE.Vector3(side * .20, .63, .85), .014, leg));
      antennae.push(ellipsoid(body, mat('--world-antenna'), [side * .20, .63, .85], [.038, .025, .045], false));
      for (let i = 0; i < 3; i++) {
        const upper = new THREE.Mesh(legGeoUpper, leg), lower = new THREE.Mesh(legGeoLower, leg);
        body.add(upper, lower); legs.push({ upper, lower, side, i });
      }
    }
    // Wing blur discs, shown only in flight.
    for (const side of [-1, 1]) {
      const blur = new THREE.Mesh(new THREE.CircleGeometry(.55, 20), blurMat); blur.rotation.x = -Math.PI / 2; blur.position.set(side * .42, .74, -.2); blur.visible = false; body.add(blur); wings.push(blur);
    }
    const shadow = new THREE.Mesh(shadowGeo, shadowMat); shadow.rotation.x = -Math.PI / 2; this.scene.add(shadow);
    const heightLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]), new THREE.LineDashedMaterial({ color: tint, dashSize: .18, gapSize: .14, transparent: true, opacity: .6 }));
    this.scene.add(heightLine);
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: tint, side: THREE.DoubleSide, transparent: true, opacity: .9, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.visible = false; this.scene.add(ring);
    const label = document.createElement('button'); label.type = 'button'; label.className = 'fly-label';
    label.style.setProperty('--fly', view.color); label.textContent = view.name;
    label.onclick = () => this.onSelectFly?.(view.id);
    this.flyLabels.append(label);
    this.scene.add(group);
    return { id: view.id, group, body, legs, wings, proboscis, head, antennae, shadow, heightLine, ring, label };
  }

  private createTrail(view: FlyView): FlyTrail {
    // Two fixed vertices per ring-buffer point; six indices join each pair into a ribbon segment.
    const positions = new Float32Array(TRAIL_CAPACITY * 2 * 3);
    const sides = new Float32Array(TRAIL_CAPACITY * 2 * 2);
    const born = new Float32Array(TRAIL_CAPACITY * 2);
    const along = new Float32Array(TRAIL_CAPACITY * 2);
    const indices = new Uint16Array((TRAIL_CAPACITY - 1) * 6);
    const positionAttribute = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
    const sideAttribute = new THREE.BufferAttribute(sides, 2).setUsage(THREE.DynamicDrawUsage);
    const bornAttribute = new THREE.BufferAttribute(born, 1).setUsage(THREE.DynamicDrawUsage);
    const alongAttribute = new THREE.BufferAttribute(along, 1).setUsage(THREE.DynamicDrawUsage);
    const indexAttribute = new THREE.BufferAttribute(indices, 1).setUsage(THREE.DynamicDrawUsage);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', positionAttribute);
    geometry.setAttribute('aSide', sideAttribute);
    geometry.setAttribute('aBorn', bornAttribute);
    geometry.setAttribute('aAlong', alongAttribute);
    geometry.setIndex(indexAttribute);
    geometry.setDrawRange(0, 0);
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      uniforms: {
        uColor: { value: trailColor(view.color) },
        uNow: { value: 0 },
        uLife: { value: TRAIL_LIFE },
        uOpacity: { value: .55 },
        uWidth: { value: TRAIL_WIDTH },
      },
      vertexShader: `
        attribute vec2 aSide;
        attribute float aBorn;
        attribute float aAlong;
        uniform float uNow;
        uniform float uLife;
        uniform float uOpacity;
        uniform float uWidth;
        varying float vAlpha;
        void main() {
          float age = max(0.0, uNow - aBorn);
          float lengthFade = pow(max(aAlong, 0.0), 0.45);
          float ageFade = 1.0 - smoothstep(uLife * 0.12, uLife, age);
          vAlpha = lengthFade * ageFade * uOpacity;
          vec3 ribbonPosition = position + vec3(aSide.x * uWidth * 0.5, 0.0, aSide.y * uWidth * 0.5);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(ribbonPosition, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.001) discard;
          gl_FragColor = vec4(uColor, vAlpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const ribbon = new THREE.Mesh(geometry, material);
    ribbon.frustumCulled = false;
    ribbon.renderOrder = 4;
    ribbon.visible = this.trace;
    this.scene.add(ribbon);
    return {
      color: view.color, ribbon, geometry, material, positions, sides, born, along, indices,
      positionAttribute, sideAttribute, bornAttribute, alongAttribute, indexAttribute,
      head: 0, count: 0, hasLast: false, lastX: 0, lastY: 0, lastZ: 0, lastSideX: 1, lastSideZ: 0,
    };
  }

  private setTrailColor(trail: FlyTrail, color: string) {
    trail.material.uniforms.uColor.value.copy(trailColor(color));
    trail.color = color;
  }

  private setTrailSide(trail: FlyTrail, slot: number, x: number, z: number) {
    const p = slot * 4;
    trail.sides[p] = -x; trail.sides[p + 1] = -z;
    trail.sides[p + 2] = x; trail.sides[p + 3] = z;
  }

  private disposeTrail(trail: FlyTrail) {
    this.scene.remove(trail.ribbon);
    trail.geometry.dispose();
    trail.material.dispose();
  }

  private updateTrail(trail: FlyTrail, fly: FlyView, selected: boolean, time: number, sample: boolean) {
    if (trail.color !== fly.color) this.setTrailColor(trail, fly.color);
    trail.material.uniforms.uNow.value = time;
    trail.material.uniforms.uLife.value = selected ? SELECTED_TRAIL_LIFE : TRAIL_LIFE;
    trail.material.uniforms.uOpacity.value = selected ? .8 : .55;
    trail.material.uniforms.uWidth.value = selected ? SELECTED_TRAIL_WIDTH : TRAIL_WIDTH;
    trail.ribbon.renderOrder = selected ? 5 : 4;
    trail.ribbon.visible = this.trace;
    if (!sample) return;

    const floor = this.g(fly.x, fly.z);
    const y = (fly.airborne ? Math.max(fly.y, floor) : floor) + TRAIL_Y_OFFSET;
    const dx = fly.x - trail.lastX, dy = y - trail.lastY, dz = fly.z - trail.lastZ;
    const distanceSq = dx * dx + dy * dy + dz * dz;
    if (trail.hasLast && distanceSq > TRAIL_TELEPORT * TRAIL_TELEPORT) {
      trail.head = 0; trail.count = 0; trail.hasLast = false;
      trail.lastSideX = 1; trail.lastSideZ = 0;
      trail.geometry.setDrawRange(0, 0);
    }
    if (trail.hasLast && distanceSq <= TRAIL_STEP * TRAIL_STEP) return;

    let sideX = trail.lastSideX, sideZ = trail.lastSideZ;
    const horizontalSq = dx * dx + dz * dz;
    if (trail.hasLast && horizontalSq > 1e-6) {
      const inverseLength = 1 / Math.sqrt(horizontalSq);
      sideX = -dz * inverseLength; sideZ = dx * inverseLength;
    }
    const slot = trail.head;
    if (trail.hasLast) {
      const previous = (slot + TRAIL_CAPACITY - 1) % TRAIL_CAPACITY;
      let jointX = sideX, jointZ = sideZ;
      if (trail.count > 1) {
        const before = (slot + TRAIL_CAPACITY - 2) % TRAIL_CAPACITY, bp = before * 6;
        const tangentX = fly.x - trail.positions[bp], tangentZ = fly.z - trail.positions[bp + 2];
        const tangentSq = tangentX * tangentX + tangentZ * tangentZ;
        if (tangentSq > 1e-6) {
          const inverseTangent = 1 / Math.sqrt(tangentSq);
          jointX = -tangentZ * inverseTangent; jointZ = tangentX * inverseTangent;
        }
      }
      this.setTrailSide(trail, previous, jointX, jointZ);
    }
    this.setTrailSide(trail, slot, sideX, sideZ);

    const p = slot * 6, b = slot * 2;
    trail.positions[p] = fly.x; trail.positions[p + 1] = y; trail.positions[p + 2] = fly.z;
    trail.positions[p + 3] = fly.x; trail.positions[p + 4] = y; trail.positions[p + 5] = fly.z;
    trail.born[b] = time; trail.born[b + 1] = time;
    trail.head = (trail.head + 1) % TRAIL_CAPACITY;
    trail.count = Math.min(trail.count + 1, TRAIL_CAPACITY);
    trail.lastX = fly.x; trail.lastY = y; trail.lastZ = fly.z;
    trail.lastSideX = sideX; trail.lastSideZ = sideZ; trail.hasLast = true;

    const oldest = trail.count === TRAIL_CAPACITY ? trail.head : 0;
    for (let i = 0; i < trail.count; i++) {
      const point = (oldest + i) % TRAIL_CAPACITY, vertex = point * 2;
      const progress = trail.count > 1 ? i / (trail.count - 1) : 1;
      trail.along[vertex] = progress; trail.along[vertex + 1] = progress;
      if (i === trail.count - 1) continue;
      const next = ((oldest + i + 1) % TRAIL_CAPACITY) * 2, k = i * 6;
      trail.indices[k] = vertex; trail.indices[k + 1] = vertex + 1; trail.indices[k + 2] = next;
      trail.indices[k + 3] = vertex + 1; trail.indices[k + 4] = next + 1; trail.indices[k + 5] = next;
    }
    trail.positionAttribute.needsUpdate = true;
    trail.sideAttribute.needsUpdate = true;
    trail.bornAttribute.needsUpdate = true;
    trail.alongAttribute.needsUpdate = true;
    trail.indexAttribute.needsUpdate = true;
    trail.geometry.setDrawRange(0, Math.max(0, trail.count - 1) * 6);
  }

  /** Fly names stay readable: when two overlap on screen, lift the lower-priority one above the other. */
  private spreadFlyNames() {
    const boxes: { el: HTMLElement; x: number; y: number; w: number; sel: boolean }[] = [];
    this.rigs.forEach(r => { if (r.label.hidden) return; boxes.push({ el: r.label, x: parseFloat(r.label.style.left), y: parseFloat(r.label.style.top), w: r.label.offsetWidth || 50, sel: r.label.classList.contains('selected') }); });
    boxes.sort((a, b) => Number(b.sel) - Number(a.sel) || b.y - a.y);
    const H = phone ? 17 : 20;
    for (let i = 0; i < boxes.length; i++) {
      for (let pass = 0; pass < 4; pass++) {
        let moved = false;
        for (let j = 0; j < i; j++) {
          const a = boxes[i], b = boxes[j];
          if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < H) { a.y = b.y - H; moved = true; }
        }
        if (!moved) break;
      }
      boxes[i].el.style.top = `${boxes[i].y}px`;
    }
  }
  /**
   * Object cards never cover fly names: a card that overlaps a fly pill drops to its bite bubble
   * (food) or fades out (anything else). Selected/dragged objects keep their card.
   */
  private yieldObjectLabels() {
    const pills: DOMRect[] = [];
    this.rigs.forEach(r => { if (!r.label.hidden) pills.push(r.label.getBoundingClientRect()); });
    if (!pills.length) return;
    const hits = (r: DOMRect) => pills.find(p => p.left < r.right && p.right > r.left && p.top < r.bottom && p.bottom > r.top);
    this.itemViews.forEach((view, uid) => {
      const el = view.label as HTMLElement;
      if (el.hidden || el.classList.contains('faded') || uid === this.selectedItem || this.drag?.uid === uid) return;
      if (!hits(el.getBoundingClientRect())) return;
      // 1) A food card shrinks to its bite bubble first.
      const item = this.snapshot?.items.find(i => i.uid === uid);
      if (!el.classList.contains('compact') && item?.kind.startsWith('food')) { el.classList.add('compact'); el.textContent = String(item.foodPortions); }
      // 2) Whatever is still covered slides below the pill that covers it (never on top of a fly name).
      for (let k = 0; k < 3; k++) {
        const r = el.getBoundingClientRect(), p = hits(r);
        if (!p) return;
        el.style.top = `${parseFloat(el.style.top) + (p.bottom - r.top) + 2}px`;
      }
    });
  }
  private disposeRig(rig: FlyRig) {
    for (const o of [rig.group, rig.shadow, rig.heightLine, rig.ring]) this.scene.remove(o);
    rig.label.remove();
  }

  private fit() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  private segment(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3) {
    const d = new THREE.Vector3().subVectors(b, a); mesh.scale.y = d.length(); mesh.position.copy(a).add(b).multiplyScalar(.5); mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  }
  private project(x: number, y: number, z: number) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { left: (v.x * .5 + .5) * this.host.clientWidth, top: (-v.y * .5 + .5) * this.host.clientHeight, visible: v.z > -1 && v.z < 1 };
  }

  /** Drops resolution a notch if frames are slow (phones), never below 0.75. */
  private adaptResolution() {
    const now = performance.now(); this.frameTimes.push(now - this.lastFrame); this.lastFrame = now;
    if (this.frameTimes.length < 90) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length; this.frameTimes = [];
    if (avg > 24 && this.pixelRatio > .75) { this.pixelRatio = Math.max(.75, this.pixelRatio - .25); this.renderer.setPixelRatio(this.pixelRatio); this.fit(); }
  }

  update(s: Snapshot, realTime: number) {
    this.adaptResolution();
    this.syncTerrain(s.terrain ?? []);
    // A tiny flash where a lunge happened (red if it hit someone).
    const lunges = s.lunges ?? [];
    while (this.flashes.length < lunges.length) { const m = new THREE.Mesh(new THREE.RingGeometry(.25, .42, 24), themed(new THREE.MeshBasicMaterial({ color: cssColor('--world-invalid'), transparent: true, depthWrite: false, side: THREE.DoubleSide }),'--world-invalid')); m.rotation.x = -Math.PI / 2; this.scene.add(m); this.flashes.push(m); }
    this.flashes.forEach((m, i) => {
      const l = lunges[i]; m.visible = !!l; if (!l) return;
      const age = Math.max(0, s.time - l.time) / .6;
      m.position.set(l.x, this.g(l.x, l.z) + .12, l.z); m.scale.setScalar(1 + age * 2.2);
      const mm = m.material as THREE.MeshBasicMaterial; mm.opacity = .9 * (1 - age); mm.userData.themeColor=l.hit?'--world-invalid':'--world-lunge-miss';mm.color.set(cssColor(mm.userData.themeColor));
    });
    this.syncItems(s.items);
    const selected = s.items.find(it => it.uid === this.selectedItem); this.selectionRing.visible = !!selected; if (selected) this.selectionRing.position.set(selected.x, .13, selected.z);
    this.snapshot = s;
    const ids = new Set(s.flies.map(f => f.id));
    this.rigs.forEach((rig, id) => { if (!ids.has(id)) { this.disposeRig(rig); this.rigs.delete(id); } });
    this.trails.forEach((trail, id) => { if (!ids.has(id)) { this.disposeTrail(trail); this.trails.delete(id); } });
    const sampleTrails = s.time !== this.lastTime;
    for (const f of s.flies) {
      let rig = this.rigs.get(f.id);
      if (!rig) { rig = this.createFly(f); this.rigs.set(f.id, rig); }
      let trail = this.trails.get(f.id);
      if (!trail) { trail = this.createTrail(f); this.trails.set(f.id, trail); }
      this.pose(rig, f, s, realTime);
      this.updateTrail(trail, f, f.id === s.selectedFly, s.time, sampleTrails);
    }
    if (sampleTrails) this.lastTime = s.time;
    this.spreadFlyNames();
    this.yieldObjectLabels();
    this.dishes.forEach((dish, i) => { const source = s.sources[i]; dish.visible = !!source; this.plumes[i].visible = this.showPlumes && !!source; if (!source) return; dish.position.set(source.x, .10, source.z); this.plumes[i].position.x = source.x; this.plumes[i].position.z = source.z; this.foodMeshes[i].forEach((food, j) => food.visible = j < (source.foodPortions ?? 6)); });
    this.markMeshes.forEach((mesh, i) => {
      const mark = s.marks[i]; mesh.visible = this.showPlumes && !!mark;
      if (mark) { mesh.position.set(mark.x, .07 + i * .0005, mark.z); (mesh.material as THREE.MeshBasicMaterial).opacity = .32 * mark.strength; }
    });
    const me = s.flies.find(f => f.id === s.selectedFly);
    if (this.following && me) {
      const target = new THREE.Vector3(me.x, me.y + .3, me.z); this.controls.target.lerp(target, .07);
      this.camera.position.lerp(new THREE.Vector3(me.x + 5, me.y + 6, me.z + 7), .04);
    }
    this.controls.update(); this.renderer.render(this.scene, this.camera);
    const labelLayer = this.host.querySelector('.source-labels') as HTMLElement | null;
    if (labelLayer) s.sources.forEach(source => {
      const el = labelLayer.querySelector(`[data-source="${source.id}"]`) as HTMLElement;
      const p = this.project(source.x, .42, source.z);
      el.style.left = `${p.left}px`; el.style.top = `${p.top}px`; el.style.display = p.visible ? '' : 'none';
      el.textContent = `${source.id} · ${source.foodPortions ?? 6}`;
    });
    const feedLabel = this.host.querySelector('.feeding-label') as HTMLElement | null;
    if (feedLabel && me) {
      const mouth = me.behavior !== 'exploring'; feedLabel.hidden = !mouth;
      if (mouth) { const p = this.project(me.x, me.y + 1.6, me.z); feedLabel.style.left = `${p.left}px`; feedLabel.style.top = `${p.top}px`; feedLabel.textContent = me.behavior === 'feeding' ? `${me.name} eating · ${Math.round(me.feedingProgress * 100)}%` : `${me.name} tasting`; }
    }
  }

  private pose(rig: FlyRig, f: FlyView, s: Snapshot, realTime: number) {
    const selected = f.id === s.selectedFly;
    rig.group.position.set(f.x, f.y + groundY, f.z); rig.group.rotation.y = f.heading;
    // Bank a little in flight so turns read in 3D.
    rig.body.rotation.x = f.airborne ? -.12 : 0;
    const mouth = f.behavior !== 'exploring';
    rig.proboscis.visible = mouth;
    rig.head.position.y = .51 - (mouth ? .035 + Math.sin(s.time * 16) * .008 : 0);
    const t = s.time + f.x * .01;
    for (const { upper, lower, side, i } of rig.legs) {
      const root = new THREE.Vector3(side * .14, .43, .25 - i * .23);
      if (f.airborne) {
        // Legs tucked under the body in flight.
        this.segment(upper, root, new THREE.Vector3(side * .28, .3, .2 - i * .25));
        this.segment(lower, new THREE.Vector3(side * .28, .3, .2 - i * .25), new THREE.Vector3(side * .2, .12, .05 - i * .25));
        continue;
      }
      const phase = t * 12 + i * 2.1 + (side > 0 ? Math.PI : 0), stride = Math.min(f.speed, .9) * .22;
      const knee = new THREE.Vector3(side * (.46 + (f.speed > 0 ? Math.sin(phase) * .06 : 0)), .32, .40 - i * .40);
      const foot = new THREE.Vector3(side * .72, .015 + Math.max(0, Math.sin(phase)) * stride, .45 - i * .45 + Math.cos(phase) * stride);
      this.segment(upper, root, knee); this.segment(lower, knee, foot);
    }
    rig.wings.forEach((w, i) => {
      if (i < 2) { w.visible = !f.airborne; w.rotation.z = (i ? 1 : -1) * (.12 + Math.sin(t * 9) * .025); }
      else w.visible = f.airborne; // blur discs
    });
    rig.antennae.forEach((a, i) => { if (!selected) return; const v = Math.max(...(i ? s.sensors.right : s.sensors.left)); (a.material as THREE.MeshStandardMaterial).emissive.copy(new THREE.Color(cssColor('--scent-a')).multiplyScalar(v*.2)); });
    const floor = this.g(f.x, f.z);
    rig.shadow.position.set(f.x, floor + .055, f.z);
    const h = Math.max(0, f.y - floor);
    rig.shadow.scale.setScalar(1 + h * .12); (rig.shadow.material as THREE.MeshBasicMaterial).opacity = .28;
    rig.heightLine.visible = f.airborne && h > .25;
    if (rig.heightLine.visible) { rig.heightLine.position.set(f.x, floor + .06, f.z); rig.heightLine.scale.set(1, h, 1); rig.heightLine.computeLineDistances(); }
    rig.ring.visible = selected; rig.ring.position.set(f.x, floor + .075, f.z);
    const p = this.project(f.x, f.y + 1.15, f.z);
    rig.label.style.left = `${p.left}px`; rig.label.style.top = `${p.top}px`; rig.label.hidden = !p.visible;
    rig.label.classList.toggle('selected', selected); rig.label.hidden = !p.visible || (this.labelMode === 'off' && !selected); rig.label.setAttribute('aria-pressed', String(selected));
    rig.label.setAttribute('aria-label', `${f.name}${selected ? ', selected' : ''}. ${f.airborne ? 'Flying' : 'Walking'}, ${f.meals} bites.`);
    void realTime;
  }

  applyTheme() {
    this.trails.forEach(trail => this.setTrailColor(trail, trail.color));
    const background=cssColor('--world-background');
    (this.scene.background as THREE.Color).set(background);
    if(this.scene.fog instanceof THREE.Fog)this.scene.fog.color.set(background);
    this.scene.traverse((object)=>{
      if(object instanceof THREE.HemisphereLight){object.color.set(cssColor(object.userData.themeSky));object.groundColor.set(cssColor(object.userData.themeGround));}
      else if(object instanceof THREE.Light&&object.userData.themeColor)object.color.set(cssColor(object.userData.themeColor));
      if(object instanceof THREE.GridHelper&&object.userData.themeGrid){
        const attribute=object.geometry.getAttribute('color') as THREE.BufferAttribute;
        const center=new THREE.Color(cssColor('--world-grid-center')),grid=new THREE.Color(cssColor('--world-grid'));
        for(let i=0;i<attribute.count;i++){const color=Math.floor(i/4)===HALF/2?center:grid;attribute.setXYZ(i,color.r,color.g,color.b);}attribute.needsUpdate=true;
      }
      if(!('material' in object))return;
      const materials=Array.isArray(object.material)?object.material:[object.material];
      materials.forEach((material:THREE.Material)=>{
        const fly=material.userData.flyTheme as {base:string;tint:string;mix:number}|undefined;
        if(fly&&'color' in material)(material as THREE.MeshStandardMaterial).color.copy(new THREE.Color(cssColor(fly.base)).lerp(new THREE.Color(fly.tint),fly.mix));
        else if(material.userData.themeColor&&'color' in material)(material as THREE.MeshBasicMaterial).color.set(cssColor(material.userData.themeColor));
        const uniform=material.userData.themeUniform as string|undefined;
        if(uniform&&material instanceof THREE.ShaderMaterial)material.uniforms.uColor.value.set(cssColor(uniform));
      });
    });
  }

  drawCalls() { return this.renderer.info.render.calls; }
  setLabelMode(mode: 'names' | 'all' | 'off') { this.labelMode = mode; }
  private hover(e: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    let best: string | null = null, bestD = 30;
    for (const it of this.snapshot?.items ?? []) {
      const p = new THREE.Vector3(it.x, this.g(it.x, it.z) + .4, it.z).project(this.camera);
      const d = Math.hypot(rect.left + (p.x * .5 + .5) * rect.width - e.clientX, rect.top + (-p.y * .5 + .5) * rect.height - e.clientY);
      if (d < bestD) { bestD = d; best = it.uid; }
    }
    this.hoveredItem = best;
  }
  private g(x: number, z: number) { return this.blocks.length ? groundAt(this.blocks, x, z) : 0; }

  /** Mesas (flat tops you can land on) and ridges (walls). Rebuilt only when the terrain changes. */
  private syncTerrain(blocks: TerrainBlock[]) {
    const key = JSON.stringify(blocks); if (key === this.terrainKey) return; this.terrainKey = key; this.blocks = blocks;
    for (const m of this.terrainMeshes) { this.scene.remove(m); m.geometry.dispose(); }
    this.terrainMeshes = [];
    for (const t of blocks) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(t.w, t.h, t.d), mat(t.kind === 'ridge' ? '--world-ridge-side' : '--world-mesa-side', .9));
      side.position.set(t.x, t.h / 2, t.z); side.castShadow = true; side.receiveShadow = true;
      const top = new THREE.Mesh(new THREE.BoxGeometry(t.w + .04, .08, t.d + .04), mat(t.kind === 'ridge' ? '--world-ridge-top' : '--world-mesa-top', .85));
      top.position.set(t.x, t.h + .02, t.z); top.receiveShadow = true;
      this.scene.add(side, top); this.terrainMeshes.push(side, top);
    }
  }

  /** Grabbing the selected object (or its label) starts a potential drag; the orbit stays off until release. */
  private maybeStartDrag(e: PointerEvent) {
    if (this.placement || !this.selectedItem || !this.snapshot) return;
    const it = this.snapshot.items.find(i => i.uid === this.selectedItem); if (!it) return;
    const rect = this.renderer.domElement.getBoundingClientRect(), p = new THREE.Vector3(it.x, .3, it.z).project(this.camera);
    const d = Math.hypot(rect.left + (p.x * .5 + .5) * rect.width - e.clientX, rect.top + (-p.y * .5 + .5) * rect.height - e.clientY);
    if (d > (e.pointerType === 'touch' ? 44 : 30)) return;
    this.startDrag(it.uid, e);
  }
  startDrag(uid: string, e: PointerEvent) {
    const it = this.snapshot?.items.find(i => i.uid === uid); if (!it) return;
    // Keep the grab offset so the object doesn't jump to the pointer (labels float above their object).
    const g = this.groundAt(e.clientX, e.clientY);
    this.drag = { uid, startX: e.clientX, startY: e.clientY, active: false, x: it.x, z: it.z, ok: true, ox: g ? it.x - g.x : 0, oz: g ? it.z - g.z : 0 };
    this.controls.enabled = false; this.following = false;
  }
  dragMove(e: PointerEvent) {
    const d = this.drag; if (!d) return;
    if (!d.active && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 8) return;
    d.active = true;
    const p = this.groundAt(e.clientX, e.clientY); if (!p) return;
    const snap = (v: number) => THREE.MathUtils.clamp(Math.round(v * 2) / 2, -ITEM_BOUND, ITEM_BOUND);
    d.x = snap(p.x + d.ox); d.z = snap(p.z + d.oz); d.ok = this.canMove?.(d.uid, d.x, d.z) ?? true;
    this.ghost.visible = true; this.ghost.position.set(d.x, this.g(d.x, d.z) + .09, d.z);
    (this.ghost.material as THREE.MeshBasicMaterial).userData.themeColor=d.ok?'--world-valid':'--world-invalid';
    (this.ghost.material as THREE.MeshBasicMaterial).color.set(cssColor(d.ok ? '--world-valid' : '--world-invalid'));
  }
  private groundAt(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1), this.camera);
    const hit = this.terrainMeshes.length ? this.raycaster.intersectObjects(this.terrainMeshes, false)[0] : undefined;
    if (hit) return hit.point.clone();
    const p = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p) ? p : null;
  }
  private endDrag() {
    const d = this.drag; this.cancelDrag();
    if (d?.active) this.onMove?.(d.uid, d.x, d.z);
  }
  cancelDrag() {
    if (!this.drag) return;
    this.drag = null; this.ghost.visible = false;
    if (!this.placement) this.controls.enabled = true;
  }
  get dragging() { return !!this.drag?.active; }
  setPlumes(enabled: boolean) { this.showPlumes = enabled; this.plumes.forEach(p => p.visible = enabled); this.itemViews.forEach(v => { if (v.plume) v.plume.visible = enabled; }); }
  setTrace(enabled: boolean) { this.trace = enabled; this.trails.forEach(trail => { trail.ribbon.visible = enabled; }); }
  follow() { this.following = true; }
  overview() { this.following = false; this.camera.position.set(...(phone ? [22, 27, 29] : [30, 32, 36]) as [number, number, number]); this.controls.target.set(0, 1, 0); }
  topView() { this.following = false; this.camera.position.set(.01, 52, .01); this.controls.target.set(0, 0, 0); }
  clearTrail() {
    this.trails.forEach(trail => {
      trail.head = 0; trail.count = 0; trail.hasLast = false;
      trail.lastSideX = 1; trail.lastSideZ = 0;
      trail.geometry.setDrawRange(0, 0);
    });
    this.lastTime = -1;
  }
  placeSource(id: Odor | null) { this.placement = id; this.controls.enabled = id === null; this.renderer.domElement.style.cursor = id ? 'crosshair' : 'grab'; }
  placeItem(kind: WorldItemKind | 'remove') { this.placement = kind; this.controls.enabled = false; this.renderer.domElement.style.cursor = 'crosshair'; }
  selectItem(uid: string | null) { this.selectedItem = uid; this.itemViews.forEach((view, id) => { view.label.classList.toggle('selected', id === uid); view.label.setAttribute('aria-pressed', String(id === uid)); }); }

  private place(e: PointerEvent | DragEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const screen = (x: number, y: number, z: number) => { const p = new THREE.Vector3(x, y, z).project(this.camera); return { visible: p.z >= -1 && p.z <= 1, d: Math.hypot(rect.left + (p.x * .5 + .5) * rect.width - e.clientX, rect.top + (-p.y * .5 + .5) * rect.height - e.clientY) }; };
    if (!this.placement || this.placement === 'remove') {
      // Screen-space targets stay finger-sized even when the camera is zoomed out.
      if (!this.placement) {
        const fly = this.snapshot?.flies.map(f => ({ id: f.id, ...screen(f.x, f.y + .4, f.z) })).filter(f => f.visible && f.d <= 30).sort((a, b) => a.d - b.d)[0];
        if (fly) { this.onSelectFly?.(fly.id); return; }
      }
      const nearest = this.snapshot?.items.map(it => ({ uid: it.uid, ...screen(it.x, .4, it.z) })).filter(it => it.visible && it.d <= 28).sort((a, b) => a.d - b.d)[0];
      if (this.placement === 'remove') { if (nearest) this.onRemove?.(nearest.uid); } else this.onSelect?.(nearest?.uid ?? null);
      return;
    }
    const p = this.groundAt(e.clientX, e.clientY); if (p) {
      // Ignore drops outside the room instead of silently placing them at a wall.
      if (Math.abs(p.x) > HALF || Math.abs(p.z) > HALF) return;
      const x = THREE.MathUtils.clamp(p.x, -ITEM_BOUND, ITEM_BOUND), z = THREE.MathUtils.clamp(p.z, -ITEM_BOUND, ITEM_BOUND);
      if (this.placement === 'A' || this.placement === 'B' || this.placement === 'C') { this.onPlace?.(this.placement, x, z); this.placeSource(null); }
      else this.onDrop?.(this.placement, x, z);
    }
  }

  private syncItems(items: WorldItem[]) {
    const ids = new Set(items.map(it => it.uid));
    this.itemViews.forEach((view, id) => { if (ids.has(id)) return; this.scene.remove(view.group); view.group.traverse(object => { if (object instanceof THREE.Mesh && object.geometry !== sphere) { object.geometry.dispose(); } }); view.label.remove(); this.itemViews.delete(id); });
    for (const item of items) {
      let view = this.itemViews.get(item.uid);
      if (!view) {
        const group = new THREE.Group(), food: THREE.Mesh[] = []; let plume: THREE.Mesh | null = null;
        if (item.kind === 'rock') {
          const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(.7, 1), mat('--world-rock')); stone.position.y = .35; stone.scale.y = .75; stone.rotation.set(.2, .4, .1); stone.castShadow = true; stone.receiveShadow = true; group.add(stone);
        } else {
          const foodKind = item.kind.startsWith('food');
          const pad = new THREE.Mesh(new THREE.CylinderGeometry(foodKind ? .57 : .32, foodKind ? .62 : .38, .09, 28), mat(foodKind ? '--world-item-food-pad' : '--world-item-scent-pad')); pad.position.y = .08; pad.receiveShadow = true; group.add(pad);
          if (foodKind) { for (let j = 0; j < 6; j++) { const a = j * 2.4; food.push(ellipsoid(group, mat('--world-item-food'), [Math.cos(a) * .27, .22, Math.sin(a) * .27], [.17, .12, .14])); } }
          else { const vial = new THREE.Mesh(new THREE.CylinderGeometry(.13, .18, .42, 16), mat('--world-vial')); vial.position.y = .3; vial.castShadow = true; group.add(vial); ellipsoid(group, mat('--world-vial-top'), [0, .55, 0], [.18, .055, .18]); }
          const index = item.kind.endsWith('a') ? 0 : 1;
          plume = new THREE.Mesh(this.plumes[index].geometry, (this.plumes[index].material as THREE.ShaderMaterial).clone()); plume.rotation.x = -Math.PI / 2; plume.position.y = .064; plume.visible = this.showPlumes; group.add(plume);
        }
        const label = document.createElement('button'); label.type = 'button'; label.className = 'world-item-label'; label.onclick = () => { if (!this.dragging) this.onSelect?.(item.uid); }; label.setAttribute('aria-pressed', 'false'); this.itemLabels.append(label);
        // A selected object's label is also a drag handle (touch has no hover, so give a big grab target).
        label.addEventListener('pointerdown', e => { if (this.selectedItem !== item.uid) return; label.setPointerCapture(e.pointerId); this.startDrag(item.uid, e); });
        label.addEventListener('pointermove', e => this.dragMove(e));
        label.addEventListener('pointerup', () => { if (this.drag?.active) this.endDrag(); else this.cancelDrag(); });
        label.addEventListener('pointercancel', () => this.cancelDrag());
        view = { group, food, plume, label }; this.itemViews.set(item.uid, view); this.scene.add(group);
      }
      const dragged = this.drag?.active && this.drag.uid === item.uid;
      const ix = dragged ? this.drag!.x : item.x, iz = dragged ? this.drag!.z : item.z;
      view.group.position.set(ix, this.g(ix, iz) + (dragged ? .25 : 0), iz); view.food.forEach((mesh, i) => mesh.visible = i < item.foodPortions);
      const pos = this.project(ix, this.g(ix, iz) + (dragged ? 1.2 : .95), iz); view.label.style.left = `${pos.left}px`; view.label.style.top = `${pos.top}px`;
      // Smart labels: full text only when it helps (selected, dragged, hovered, close up, or "All").
      const sel = item.uid === this.selectedItem, food = item.kind.startsWith('food');
      const close = this.camera.position.distanceTo(new THREE.Vector3(ix, 0, iz)) < 13;
      const full = sel || dragged || item.uid === this.hoveredItem || this.labelMode === 'all' || (this.labelMode === 'names' && close);
      const compact = !full && this.labelMode === 'names' && food;
      view.label.hidden = !pos.visible || (!full && !compact);
      view.label.classList.toggle('compact', compact); view.label.classList.toggle('faded', !full && !compact);
      view.label.classList.toggle('scent-b', item.kind.endsWith('b')); view.label.classList.toggle('scent-c', item.kind.endsWith('c'));
      view.label.classList.toggle('selected', sel); view.label.setAttribute('aria-pressed', String(sel));
      const text = item.kind === 'rock' ? 'Rock' : `${food ? 'Food' : 'Smell'} ${item.kind.slice(-1).toUpperCase()}${food ? ` · ${item.foodPortions}` : ''}`;
      // Compact = just the bites left, coloured by smell (A amber, B blue).
      const shown = view.label.classList.contains('compact') ? String(item.foodPortions) : text;
      if (view.label.textContent !== shown) view.label.textContent = shown;
      view.label.setAttribute('aria-label', text);
      // Kind can change in place (A ⇄ B): recolour the smell cloud to match.
      if (view.plume) {const material=view.plume.material as THREE.ShaderMaterial;const token=item.kind.endsWith('a')?'--scent-a':item.kind.endsWith('b')?'--scent-b':'--scent-c';material.userData.themeUniform=token;material.uniforms.uColor.value.set(cssColor(token));}
    }
  }
}

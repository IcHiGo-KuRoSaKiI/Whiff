import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Snapshot, Odor, WorldItem, WorldItemKind } from './simulation/types';

const groundY = 0.03;
function mat(color: number, roughness = .75) { return new THREE.MeshStandardMaterial({ color, roughness }); }
function ellipsoid(parent: THREE.Object3D, material: THREE.Material, position: number[], scale: number[]) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), material);
  mesh.position.set(position[0], position[1], position[2]); mesh.scale.set(scale[0], scale[1], scale[2]);
  mesh.castShadow = true; parent.add(mesh); return mesh;
}
function cylinderBetween(a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material) {
  const d = new THREE.Vector3().subVectors(b, a);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius * .7, radius, d.length(), 8), material);
  mesh.position.copy(a).add(b).multiplyScalar(.5); mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); mesh.castShadow = true; return mesh;
}

export class FlyWorld {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, .1, 130);
  private controls: OrbitControls;
  private fly = new THREE.Group();
  private legSegments: { upper: THREE.Mesh; lower: THREE.Mesh; side: number; i: number }[] = [];
  private wings: THREE.Mesh[] = [];
  private proboscis = new THREE.Group();
  private head: THREE.Mesh | null = null;
  private foodMeshes: THREE.Mesh[][] = [];
  private antennae: THREE.Mesh[] = [];
  private dishes: THREE.Group[] = [];
  private plumes: THREE.Mesh[] = [];
  private trail: THREE.Line;
  private trailPoints: THREE.Vector3[] = [];
  private trace = true;
  private following = false;
  private top = false;
  private lastTime = -1;
  private resize: ResizeObserver;
  private snapshot: Snapshot | null = null;
  private raycaster = new THREE.Raycaster();
  private placement: Odor | WorldItemKind | 'remove' | null = null;
  private itemViews=new Map<string,{group:THREE.Group;food:THREE.Mesh[];plume:THREE.Mesh|null;label:HTMLElement}>();
  private itemLabels:HTMLElement;
  private showPlumes=false;
  private selectedItem:string|null=null;
  private selectionRing=new THREE.Mesh(new THREE.RingGeometry(.84,.92,48),new THREE.MeshBasicMaterial({color:0x426437,side:THREE.DoubleSide,depthWrite:false}));
  public onSelect:((uid:string|null)=>void)|null=null;
  public onDrop:((kind:WorldItemKind,x:number,z:number)=>void)|null=null;
  public onRemove:((uid:string)=>void)|null=null;
  public onPlace: ((id: Odor, x: number, z: number) => void) | null = null;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.25;
    this.renderer.domElement.setAttribute('aria-label', 'Interactive three-dimensional fly arena. Drag to orbit, scroll to zoom.');
    this.renderer.domElement.setAttribute('role', 'img');
    host.prepend(this.renderer.domElement);
    this.selectionRing.rotation.x=-Math.PI/2;this.selectionRing.position.y=.13;this.selectionRing.visible=false;this.scene.add(this.selectionRing);
    this.itemLabels=document.createElement('div');this.itemLabels.className='item-labels';host.append(this.itemLabels);
    this.scene.background = new THREE.Color('#d9e1cf'); this.scene.fog = new THREE.Fog('#d9e1cf', 34, 65);
    this.camera.position.set(18, 22, 22);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0, 0); this.controls.enableDamping = true; this.controls.dampingFactor = .08;
    this.controls.maxPolarAngle = Math.PI / 2.08; this.controls.minDistance = 4; this.controls.maxDistance = 43;
    this.controls.addEventListener('start', () => { this.following = false; });
    this.scene.add(new THREE.HemisphereLight(0xf9ffe8, 0x657556, 2.7));
    const sun = new THREE.DirectionalLight(0xfff8df, 3); sun.position.set(-10, 20, 7); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14 }); sun.shadow.bias = -.0005; this.scene.add(sun);

    const base = new THREE.Mesh(new THREE.CylinderGeometry(12.6, 12.8, .8, 96), mat(0xabb89c)); base.position.y = -.5; base.receiveShadow = true; this.scene.add(base);
    const soil = new THREE.Mesh(new THREE.CylinderGeometry(12.3, 12.3, .18, 96), mat(0x8f9f80)); soil.position.y = -.06; soil.receiveShadow = true; this.scene.add(soil);
    const arena = new THREE.Mesh(new THREE.BoxGeometry(16.2, .1, 16.2), mat(0xb8c3a5)); arena.position.y = -.01; arena.receiveShadow = true; this.scene.add(arena);
    // Fine surveying lines describe the arena's world coordinates; they are never observations.
    const grid = new THREE.GridHelper(16, 16, 0x97a589, 0xacb99b); grid.position.y = .046;
    (grid.material as THREE.Material).transparent = true; (grid.material as THREE.Material).opacity = .36; this.scene.add(grid);
    const rimMat = mat(0xd4dec4);
    for (const side of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(16.6, .24, .18), rimMat); wall.position.set(0, .10, side * 8.2); wall.castShadow = true; this.scene.add(wall);
      const other = new THREE.Mesh(new THREE.BoxGeometry(.18, .24, 16.6), rimMat); other.position.set(side * 8.2, .10, 0); other.castShadow = true; this.scene.add(other);
    }
    this.createGarden(); this.createFly();
    for (let i = 0; i < 2; i++) {
      const dish = new THREE.Group();
      const saucer = new THREE.Mesh(new THREE.CylinderGeometry(.65, .58, .12, 48), mat(0xe3dfc8)); saucer.receiveShadow = true; saucer.castShadow = true; dish.add(saucer);
      const content = new THREE.Mesh(new THREE.CylinderGeometry(.48, .48, .05, 48), mat(0x9b8060)); content.position.y = .09; dish.add(content);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(.57, .04, 8, 48), mat(0xf4efdb)); rim.rotation.x = Math.PI / 2; rim.position.y = .09; dish.add(rim);
      const food:THREE.Mesh[]=[];
      for(let j=0;j<6;j++){
        const angle=j*2.4, r=j===0?0:.22;
        food.push(ellipsoid(dish,mat(0xd4b57c),[Math.sin(angle)*r,.16,Math.cos(angle)*r],[.12,.07,.1]));
      }
      this.foodMeshes.push(food);
      this.scene.add(dish); this.dishes.push(dish);
      const plume = new THREE.Mesh(new THREE.PlaneGeometry(16, 16), new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        uniforms: { uColor: { value: new THREE.Color(i ? '#83b5d4' : '#f0cb78') }, uTime: { value: 0 } },
        vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader: 'varying vec2 vUv; uniform vec3 uColor; uniform float uTime; void main(){float d=length(vUv-.5)*16.;float concentration=exp(-d*d/(2.*2.6*2.6));gl_FragColor=vec4(uColor,concentration*.48);}'
      }));
      plume.rotation.x = -Math.PI / 2; plume.position.y = .06 + i * .001; plume.visible = false; this.scene.add(plume); this.plumes.push(plume);
    }
    this.trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xf4f5d9, transparent: true, opacity: .7 })); this.scene.add(this.trail);
    this.resize = new ResizeObserver(() => this.fit()); this.resize.observe(host); this.fit();
    // A tap selects/places; drags and multi-touch gestures never edit the world.
    const pointers=new Set<number>();let startX=0,startY=0,moved=false;
    this.renderer.domElement.addEventListener('pointerdown',e=>{pointers.add(e.pointerId);if(pointers.size===1){startX=e.clientX;startY=e.clientY;moved=false;}else moved=true;},{capture:true});
    this.renderer.domElement.addEventListener('pointermove',e=>{if(pointers.size&&Math.hypot(e.clientX-startX,e.clientY-startY)>9)moved=true;});
    this.renderer.domElement.addEventListener('pointercancel',e=>{pointers.delete(e.pointerId);moved=true;});
    this.renderer.domElement.addEventListener('pointerup',e=>{const tap=pointers.size===1&&!moved&&e.button===0;pointers.delete(e.pointerId);if(tap)this.place(e);});
    this.renderer.domElement.addEventListener('dragover',e=>{if(this.placement)e.preventDefault();});
    this.renderer.domElement.addEventListener('drop',e=>{e.preventDefault();this.place(e);});
  }

  private createGarden() {
    const leafMat = mat(0x526f47); const paleLeaf = mat(0x6f865c); const stemMat = mat(0x6a7752);
    const locations = [[-9.6,-5],[-7.6,-9.7],[-10,3],[8.8,-7.9],[9.8,3.8],[4.8,10.6],[-5.8,10.2]];
    for (let p=0;p<locations.length;p++) {
      const [x,z]=locations[p]; const plant = new THREE.Group(); plant.position.set(x, 0, z);
      for(let j=0;j<5;j++) {
        const angle=j*2.4+p; const height=.7+(j%3)*.38;
        const endpoint=new THREE.Vector3(Math.sin(angle)*.45,height,Math.cos(angle)*.45);
        plant.add(cylinderBetween(new THREE.Vector3(),endpoint,.024,stemMat));
        const leaf=ellipsoid(plant,j%2?leafMat:paleLeaf,[endpoint.x,endpoint.y,endpoint.z],[.23,.06,.65]);
        leaf.rotation.set(.5+ j*.08,angle,.25);
      }
      this.scene.add(plant);
      ellipsoid(this.scene,mat(0x929b7e),[x+.6,.13,z+.2],[.5,.22,.33]);
    }
    // Deterministic leaf litter outside the sensing arena, not obstacles to an unseen controller.
    for(let i=0;i<30;i++) {
      const angle=i*2.39996; const r=9+((i*7)%13)/10;
      const stone=ellipsoid(this.scene,mat(i%2?0xa0ac8f:0xc0c8aa),[Math.sin(angle)*r,.05,Math.cos(angle)*r],[.1+(i%3)*.05,.06,.13]); stone.rotation.y=angle;
    }
  }
  private createFly() {
    const shell=mat(0x665039,.5), dark=mat(0x302b24,.5), leg=mat(0x50462e,.7), eye=mat(0xa65032,.32);
    this.fly.scale.setScalar(.78); this.fly.position.y=.06;
    ellipsoid(this.fly,shell,[0,.45,-.24],[.26,.23,.43]);
    ellipsoid(this.fly,dark,[0,.50,.17],[.23,.25,.27]);
    this.head=ellipsoid(this.fly,shell,[0,.51,.46],[.24,.19,.20]);
    ellipsoid(this.fly,eye,[-.19,.56,.51],[.105,.14,.12]); ellipsoid(this.fly,eye,[.19,.56,.51],[.105,.14,.12]);
    this.proboscis.add(cylinderBetween(new THREE.Vector3(0,.43,.58),new THREE.Vector3(0,.18,.86),.025,mat(0x806443)));
    ellipsoid(this.proboscis,mat(0x705735),[0,.17,.88],[.065,.025,.045]);
    this.proboscis.visible=false;this.fly.add(this.proboscis);
    // Abdomen stripes and paired transparent veined wings make the silhouette legible at close range.
    for(let i=0;i<4;i++) {
      const stripe=new THREE.Mesh(new THREE.TorusGeometry(.18-i*.018,.025,6,32),dark);
      stripe.position.set(0,.44,-.13-i*.13); stripe.scale.y=.8; this.fly.add(stripe);
    }
    const wingMat=new THREE.MeshPhysicalMaterial({ color:0xe8f3dc,transparent:true,opacity:.5,roughness:.2,metalness:.05,side:THREE.DoubleSide,depthWrite:false });
    for(const side of [-1,1]) {
      const wing=ellipsoid(this.fly,wingMat,[side*.29,.72,-.27],[.20,.014,.56]); wing.rotation.y=side*.38; wing.rotation.z=side*.12; this.wings.push(wing);
      const antenna=cylinderBetween(new THREE.Vector3(side*.1,.58,.59),new THREE.Vector3(side*.20,.63,.85),.014,leg); this.fly.add(antenna);
      const tip=ellipsoid(this.fly,mat(0xe7d9a2),[side*.20,.63,.85],[.038,.025,.045]); this.antennae.push(tip);
      for(let i=0;i<3;i++) {
        const upper=new THREE.Mesh(new THREE.CylinderGeometry(.022,.032,1,7),leg), lower=new THREE.Mesh(new THREE.CylinderGeometry(.009,.021,1,7),leg);
        upper.castShadow=lower.castShadow=true; this.fly.add(upper,lower); this.legSegments.push({upper,lower,side,i});
      }
    }
    this.scene.add(this.fly);
  }
  private fit() {
    const w=this.host.clientWidth,h=this.host.clientHeight;
    if(!w||!h)return;
    this.renderer.setSize(w,h); this.camera.aspect=w/h; this.camera.updateProjectionMatrix();
  }
  private segment(mesh: THREE.Mesh,a:THREE.Vector3,b:THREE.Vector3) {
    const d=new THREE.Vector3().subVectors(b,a); mesh.scale.y=d.length(); mesh.position.copy(a).add(b).multiplyScalar(.5); mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),d.normalize());
  }
  update(s: Snapshot, realTime: number) {
    this.syncItems(s.items);
    const selected=s.items.find(it=>it.uid===this.selectedItem);this.selectionRing.visible=!!selected;if(selected)this.selectionRing.position.set(selected.x,.13,selected.z);
    this.snapshot=s; this.fly.position.set(s.fly.x,groundY,s.fly.z); this.fly.rotation.y=s.fly.heading;
    const feeding=s.behavior==='feeding',tasting=s.behavior==='tasting',mouthActive=feeding||tasting;
    this.proboscis.visible=mouthActive;
    if(this.head)this.head.position.y=.51-(mouthActive?.035+Math.sin(s.time*16)*.008:0);
    this.proboscis.scale.y=1+(mouthActive?Math.sin(s.time*18)*.035:0);
    for(const {upper,lower,side,i} of this.legSegments) {
      const phase=s.time*12+i*2.1+(side>0?Math.PI:0); const stride=Math.min(s.fly.speed,.9)*.22;
      const root=new THREE.Vector3(side*.14,.43,.25-i*.23);
      const knee=new THREE.Vector3(side*(.46+(s.fly.speed>0?Math.sin(phase)*.06:0)),.32,.40-i*.40);
      const foot=new THREE.Vector3(side*.72,.015+Math.max(0,Math.sin(phase))*stride,.45-i*.45+Math.cos(phase)*stride);
      this.segment(upper,root,knee); this.segment(lower,knee,foot);
    }
    this.wings.forEach((w,i)=>w.rotation.z=(i?1:-1)*(.12+Math.sin(s.time*9)*.025));
    this.antennae.forEach((a,i)=>{ const v=Math.max(...(i?s.sensors.right:s.sensors.left)); (a.material as THREE.MeshStandardMaterial).emissive.setRGB(v*.18,v*.12,0); });
    s.sources.forEach((source,i)=>{ this.dishes[i].position.set(source.x,.10,source.z); this.plumes[i].position.x=source.x; this.plumes[i].position.z=source.z; (this.plumes[i].material as THREE.ShaderMaterial).uniforms.uTime.value=s.time;this.foodMeshes[i].forEach((food,j)=>food.visible=j<(source.foodPortions??6)); });
    if(s.time!==this.lastTime) {
      const p=new THREE.Vector3(s.fly.x,.09,s.fly.z),prev=this.trailPoints.at(-1);
      if(prev && p.distanceTo(prev)>2) this.trailPoints=[];
      if(!prev||p.distanceTo(prev)>.08) { this.trailPoints.push(p); if(this.trailPoints.length>850)this.trailPoints.shift(); this.trail.geometry.dispose(); this.trail.geometry=new THREE.BufferGeometry().setFromPoints(this.trailPoints); }
      this.lastTime=s.time;
    }
    this.trail.visible=this.trace;
    if(this.following){
      const target=new THREE.Vector3(s.fly.x,.3,s.fly.z); this.controls.target.lerp(target,.06);
      this.camera.position.lerp(new THREE.Vector3(s.fly.x+4.5,5.3,s.fly.z+6.2),.035);
    }
    this.controls.update(); this.renderer.render(this.scene,this.camera);
    const labelLayer=this.host.querySelector('.source-labels') as HTMLElement | null;
    if(labelLayer) s.sources.forEach(source=>{
      const el=labelLayer.querySelector(`[data-source="${source.id}"]`) as HTMLElement;
      const v=new THREE.Vector3(source.x,.42,source.z).project(this.camera);
      el.style.left=`${(v.x*.5+.5)*this.host.clientWidth}px`; el.style.top=`${(-v.y*.5+.5)*this.host.clientHeight}px`;
      el.style.display=v.z>1?'none':'';
      el.textContent=`${source.id} · ${source.foodPortions??6}`;
    });
    const feedLabel=this.host.querySelector('.feeding-label') as HTMLElement|null;
    if(feedLabel){feedLabel.hidden=!mouthActive;if(mouthActive){const v=new THREE.Vector3(s.fly.x,1.3,s.fly.z).project(this.camera);feedLabel.style.left=`${(v.x*.5+.5)*this.host.clientWidth}px`;feedLabel.style.top=`${(-v.y*.5+.5)*this.host.clientHeight}px`;feedLabel.textContent=feeding?`Feeding · ${Math.round(s.feedingProgress*100)}%`:'Tasting';}}
    void realTime;
  }
  setPlumes(enabled:boolean){this.showPlumes=enabled;this.plumes.forEach(p=>p.visible=enabled);this.itemViews.forEach(v=>{if(v.plume)v.plume.visible=enabled;});}
  setTrace(enabled:boolean){this.trace=enabled;}
  follow(){this.following=true;this.top=false;}
  overview(){this.following=false;this.top=false;this.camera.position.set(18,22,22);this.controls.target.set(0,0,0);}
  topView(){this.following=false;this.top=true;this.camera.position.set(.01,28,.01);this.controls.target.set(0,0,0);}
  clearTrail(){this.trailPoints=[];this.trail.geometry.dispose();this.trail.geometry=new THREE.BufferGeometry();}
  placeSource(id:Odor|null){this.placement=id;this.controls.enabled=id===null;this.renderer.domElement.style.cursor=id?'crosshair':'grab';}
  placeItem(kind:WorldItemKind|'remove'){this.placement=kind;this.controls.enabled=false;this.renderer.domElement.style.cursor='crosshair';}
  selectItem(uid:string|null){this.selectedItem=uid;this.itemViews.forEach((view,id)=>{view.label.classList.toggle('selected',id===uid);view.label.setAttribute('aria-pressed',String(id===uid));});}
  private place(e:PointerEvent|DragEvent){
    const rect=this.renderer.domElement.getBoundingClientRect();
    if(!this.placement||this.placement==='remove'){
      // Screen-space targets stay finger-sized even when the camera is zoomed out.
      const nearest=this.snapshot?.items.map(it=>{const p=new THREE.Vector3(it.x,.4,it.z).project(this.camera);return {uid:it.uid,visible:p.z>=-1&&p.z<=1,d:Math.hypot(rect.left+(p.x*.5+.5)*rect.width-e.clientX,rect.top+(-p.y*.5+.5)*rect.height-e.clientY)};}).filter(it=>it.visible&&it.d<=28).sort((a,b)=>a.d-b.d)[0];
      if(this.placement==='remove'){if(nearest)this.onRemove?.(nearest.uid);}else this.onSelect?.(nearest?.uid??null);
      return;
    }
    this.raycaster.setFromCamera(new THREE.Vector2((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1),this.camera);
    const p=new THREE.Vector3(); if(this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-.1),p)){
      // Ignore drops outside the arena instead of silently placing them at a wall.
      if(Math.abs(p.x)>8||Math.abs(p.z)>8)return;
      const x=THREE.MathUtils.clamp(p.x,-7,7),z=THREE.MathUtils.clamp(p.z,-7,7);
      if(this.placement==='A'||this.placement==='B'){this.onPlace?.(this.placement,x,z);this.placeSource(null);}
      else this.onDrop?.(this.placement,x,z);
    }
  }
  private syncItems(items:WorldItem[]){
    const ids=new Set(items.map(it=>it.uid));
    this.itemViews.forEach((view,id)=>{if(ids.has(id))return;this.scene.remove(view.group);view.group.traverse(object=>{if(object instanceof THREE.Mesh){object.geometry.dispose();const materials=Array.isArray(object.material)?object.material:[object.material];materials.forEach(m=>m.dispose());}});view.label.remove();this.itemViews.delete(id);});
    for(const item of items){
      let view=this.itemViews.get(item.uid);
      if(!view){
        const group=new THREE.Group(),food:THREE.Mesh[]=[];let plume:THREE.Mesh|null=null;
        if(item.kind==='rock'){
          const stone=new THREE.Mesh(new THREE.DodecahedronGeometry(.7,1),mat(0x78836c));stone.position.y=.35;stone.scale.y=.75;stone.rotation.set(.2,.4,.1);stone.castShadow=true;stone.receiveShadow=true;group.add(stone);
        }else{
          const foodKind=item.kind.startsWith('food');
          const pad=new THREE.Mesh(new THREE.CylinderGeometry(foodKind?.57:.32,foodKind?.62:.38,.09,32),mat(foodKind?0xa8b58b:0xe0dac1));pad.position.y=.08;pad.receiveShadow=true;group.add(pad);
          if(foodKind){for(let j=0;j<6;j++){const a=j*2.4;food.push(ellipsoid(group,mat(0xd9b976),[Math.cos(a)*.27,.22,Math.sin(a)*.27],[.17,.12,.14]));}}
          else{const vial=new THREE.Mesh(new THREE.CylinderGeometry(.13,.18,.42,20),mat(0x9cac85));vial.position.y=.3;vial.castShadow=true;group.add(vial);ellipsoid(group,mat(0x586f49),[0,.55,0],[.18,.055,.18]);}
          const index=item.kind.endsWith('a')?0:1;
          plume=new THREE.Mesh(this.plumes[index].geometry.clone(),(this.plumes[index].material as THREE.ShaderMaterial).clone());plume.rotation.x=-Math.PI/2;plume.position.y=.064;plume.visible=this.showPlumes;group.add(plume);
        }
        const label=document.createElement('button');label.type='button';label.className='world-item-label';label.onclick=()=>this.onSelect?.(item.uid);label.setAttribute('aria-pressed','false');this.itemLabels.append(label);
        view={group,food,plume,label};this.itemViews.set(item.uid,view);this.scene.add(group);
      }
      view.group.position.set(item.x,0,item.z);view.food.forEach((mesh,i)=>mesh.visible=i<item.foodPortions);
      const pos=new THREE.Vector3(item.x,.95,item.z).project(this.camera);view.label.style.left=`${(pos.x*.5+.5)*this.host.clientWidth}px`;view.label.style.top=`${(-pos.y*.5+.5)*this.host.clientHeight}px`;
      view.label.hidden=pos.z>1||pos.z< -1;view.label.classList.toggle('selected',item.uid===this.selectedItem);view.label.setAttribute('aria-pressed',String(item.uid===this.selectedItem));
      view.label.textContent=item.kind==='rock'?'Rock':`${item.kind.startsWith('food')?'Food':'Scent'} ${item.kind.endsWith('a')?'A':'B'}${item.kind.startsWith('food')?` · ${item.foodPortions}`:''}`;
    }
  }
}

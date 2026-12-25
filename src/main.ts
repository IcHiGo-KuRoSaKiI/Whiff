import './theme.css';
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/500.css';
import '@fontsource/dm-sans/600.css';
import '@fontsource-variable/manrope';
import './style.css';
import './typography.css';
import './learning/lesson.css';
import './world-tools.css';
import './select-control.css';
import './whole-brain.css';
import { enhanceSelects, refreshSelects } from './select-control';
import { mountLesson } from './learning/lesson';
import { createIcons, Play, Pause, RotateCcw, Scan, Orbit, Eye, EyeOff, ArrowLeftRight, ArrowUpRight, FlaskConical, MoveUpRight, Info, X, ChevronRight, Wind, Crosshair, Leaf, Check, Volume2, Grid2x2, Monitor, Sun, Moon } from 'lucide';
import { cssColor, refreshThemeColors } from './theme';
import { FlyWorld } from './world';
import { BrainInspector, drawHistory } from './inspector';
import type { Odor, Snapshot, WorldItemKind, WorldItem, Relation, FlyView } from './simulation/types';
import type { WhiffLab } from './simulation/engine';

const icon=(name:string)=>`<i data-lucide="${name}" aria-hidden="true"></i>`;
type ThemeChoice='system'|'light'|'dark';
const readTheme=():ThemeChoice=>{try{const saved=localStorage.getItem('whiff-theme');if(saved==='light'||saved==='dark')return saved;}catch{}return 'system';};
let themeChoice:ThemeChoice=readTheme();
const nextTheme=(choice:ThemeChoice):ThemeChoice=>choice==='system'?'light':choice==='light'?'dark':'system';
const themeIcon=(choice:ThemeChoice)=>choice==='system'?'monitor':choice==='light'?'sun':'moon';
const themeName=(choice:ThemeChoice)=>choice[0].toUpperCase()+choice.slice(1);
document.querySelector<HTMLDivElement>('#app')!.innerHTML=`
<header class="app-header">
  <a class="brand" href="#" aria-label="Whiff home"><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M20 14c-7-16-19-7-9 3l9 4m0-7c7-16 19-7 9 3l-9 4M20 12v19m-4-13-8 4m8 1-7 7m15-12 8 4m-8 1 7 7"/><ellipse cx="20" cy="22" rx="4" ry="9"/></svg><span>whiff<span class="brand-divider"></span><span class="brand-sub">The learning lab</span></span></a>
  <nav class="page-nav" aria-label="Main navigation"><a href="#arena" id="nav-arena">Fly world</a><a href="#whole-brain" id="nav-brain">Whole brain</a><a href="#learn" id="nav-learn">How learning works</a></nav><button class="theme-toggle" id="theme-toggle" aria-label="Theme: ${themeName(themeChoice)}. Activate for ${themeName(nextTheme(themeChoice))}." title="Theme: ${themeName(themeChoice)}">${icon(themeIcon(themeChoice))}</button><div class="header-right"><button class="text-button" id="about">About the model ${icon('arrow-up-right')}</button></div>
</header>
<main id="arena-page">
  <section class="intro"><div><h1>Real fly wiring.<br class="mobile-break"> A room to fly in.</h1><p>I gave every fly the real smell-learning wiring from a fruit fly's brain. I never tell them where to go.</p></div><p class="intro-note neuron-count" id="neuron-count" aria-live="polite"></p></section>
  <div class="lab-layout">
    <section class="world-panel" aria-label="Fly world">
      <div class="world-top"><div class="world-status"><span class="status-dot"></span><strong id="run-state">Exploring</strong><span class="time-code" id="time">00:00</span><span class="meal-count" id="meals">0 bites</span></div><span class="world-caption">THE ROOM · 32 × 32 × 8</span><button class="icon-button light" id="full-world" aria-label="Expand arena">${icon('scan')}</button></div>
      <div class="world" id="world"><div class="feeding-label" hidden></div><div class="world-failure" hidden id="webgl-failure">This browser could not start WebGL.<br>Try a browser with hardware acceleration enabled. The learning controls still work.</div></div>
      <div class="fs-transport" role="group" aria-label="Simulation speed"><button class="fs-play" id="fs-play" aria-pressed="false"></button><span class="fs-label">Speed</span><div class="fs-speed"><button data-fs-speed="1" class="active" aria-pressed="true">1×</button><button data-fs-speed="2" aria-pressed="false">2×</button><button data-fs-speed="5" aria-pressed="false">5×</button></div></div>
      <div class="world-controls"><div class="camera-controls" role="group" aria-label="Camera"><button class="active" id="overview" aria-label="Overview">${icon('orbit')} Overview</button><button id="follow">${icon('crosshair')} Follow fly</button><button id="top-view" aria-label="Top view">${icon('grid-2x2')} Top view</button><button id="labels-toggle" class="labels-toggle" aria-label="Labels"></button></div><button class="field-toggle" id="plumes" aria-pressed="false">${icon('eye')} Reveal scent</button></div>
      <div class="world-bottom"><span id="world-hint">Drag to orbit · tap a fly to look inside</span><span id="observer-label">Every food gives off a smell. Flies smell it; they never see it.</span></div>
      <div class="arena-caption"><span>${icon('wind')} <strong>No map, no script.</strong> Smell, a blurry sense of who's nearby, and touch.</span><label class="trace-label"><input type="checkbox" id="trace" checked> Trails</label></div>
      <div class="fly-roster" role="group" aria-label="Flies"><div class="roster-list" id="roster"></div><div class="roster-actions"><button id="add-fly">+ Add a fly</button><button id="remove-fly">Remove selected</button></div></div>
    </section>

    <aside class="brain-panel" aria-label="Brain inspector">
      <div class="panel-title"><h2 id="brain-title">Inside Pip's head</h2><span class="live-label" id="circuit-status"><span></span> LIVE</span></div>
      <p class="panel-description">Every dot below is a real neuron from the fly connectome, updating as the simulation runs. Tap any fly in the room to look inside its head.</p><details class="signal-help"><summary>Help me read this</summary><p><strong>Smell:</strong> scent A, scent B and fly smell (cVA) at each antenna.</p><p><strong>53 receptor types → 139 projection neurons (PNs) → 2,597 Kenyon cells (KCs, the memory cells):</strong> real wiring from FlyWire. A smell lights up a small, sparse set of Kenyon cells.</p><p><strong>48 MBONs (output neurons):</strong> Dopamine from a reward or bad taste weakens some of their synapses, and that change is the memory.</p><p><strong>Movement network:</strong> a small artificial net I trained. It's the only made-up brain part here.</p><a href="#learn">Try the step-by-step learning machine ↗</a> <a href="#whole-brain">See where these neurons sit in the whole brain ↓</a></details>
      <canvas id="brain" class="brain-canvas" role="img" aria-label="The selected fly's mushroom body, live: receptor types, projection neurons, Kenyon cells, output neurons, learned value and movement output"></canvas>
      <p class="neuron-detail" id="neuron-detail">Point to or tap any part of the circuit to see what it is.</p>
      <div class="live-scope"><div class="scope-caption"><span>Antennal activity · A / B</span><output id="circuit-clock">t 0.00 s</output></div><canvas id="live-scope" role="img" aria-label="Live scent concentrations sampled at the antennae"></canvas></div><div class="sensor-heading"><h3>What the antennae sense</h3><span>LEFT / RIGHT</span></div>
      <div class="sensor-row"><span class="odor-name"><b class="odor-a">A</b> Scent A</span><div class="sensor-bars"><span><i id="sensor-al"></i></span><span><i id="sensor-ar"></i></span></div><output id="sensor-a">0.00 / 0.00</output></div>
      <div class="sensor-row"><span class="odor-name"><b class="odor-b">B</b> Scent B</span><div class="sensor-bars blue"><span><i id="sensor-bl"></i></span><span><i id="sensor-br"></i></span></div><output id="sensor-b">0.00 / 0.00</output></div><div class="sensor-row"><span class="odor-name"><b class="odor-c">C</b> Scent C</span><div class="sensor-bars violet"><span><i id="sensor-cl"></i></span><span><i id="sensor-cr"></i></span></div><output id="sensor-c">0.00 / 0.00</output></div>
      <div class="memory-block"><div class="sensor-heading"><h3>Learned scent value</h3><span id="memory-state">UNTRAINED</span></div><div class="weight-row"><span>A</span><div class="weight-track"><i id="weight-a"></i><em></em></div><output id="weight-a-value">+0.00</output></div><div class="weight-row"><span>B</span><div class="weight-track blue"><i id="weight-b"></i><em></em></div><output id="weight-b-value">+0.00</output></div><div class="weight-row"><span>C</span><div class="weight-track violet"><i id="weight-c"></i><em></em></div><output id="weight-c-value">+0.00</output></div><div class="weight-key"><span>Avoid</span><span>Neutral</span><span>Approach</span></div></div>
      <div class="prediction-row"><div><span>Last reward prediction</span><output id="prediction">0.00</output></div><div><span>Last prediction error</span><output id="error">0.00</output></div></div>
      <button class="model-note" id="model-info">${icon('info')} What's real, what's simplified, what's made up ${icon('chevron-right')}</button>
    </aside>
  </div>

  <section class="experiment-bar" aria-label="Simulation controls"><div class="transport"><button class="play-button" id="play">${icon('pause')}<span>Pause</span></button><button class="icon-button" id="reset-position" aria-label="Return fly to starting position">${icon('rotate-ccw')}</button><span class="control-divider"></span><label class="speed-control">Speed <select id="speed" aria-label="Simulation speed"><option value="1">1×</option><option value="2">2×</option><option value="5">5×</option></select></label></div><p class="event-text" id="event">Three flies, fresh brains. None of them knows which smell means food yet.</p><label class="learning-toggle"><input type="checkbox" id="learning" checked><span class="switch"></span> Learning on</label></section>
  <section class="world-workbench" aria-label="Build your world"><div class="world-shelf-title"><div><h2>Make the world your experiment.</h2><p>Choose an object, then click the ground—or drag it into the arena.</p></div><output id="item-count">0 / 16 objects</output></div><div class="object-shelf">
  <button draggable="true" data-drop="food-a">${icon('leaf')}<span>Food · A<small>Six bites, smells of A</small></span></button><button draggable="true" data-drop="food-b">${icon('leaf')}<span>Food · B<small>Six bites, smells of B</small></span></button><button draggable="true" data-drop="food-c">${icon('leaf')}<span>Food · C<small>Six bites, smells of C (A's look-alike)</small></span></button><button draggable="true" data-drop="scent-a">${icon('wind')}<span>Smell · A<small>Smell of A, no food</small></span></button><button draggable="true" data-drop="scent-b">${icon('wind')}<span>Smell · B<small>Smell of B, no food</small></span></button><button draggable="true" data-drop="scent-c">${icon('wind')}<span>Smell · C<small>Smell of C, no food</small></span></button><button draggable="true" data-drop="rock">${icon('orbit')}<span>Rock<small>A physical obstacle</small></span></button></div><div class="placement-bar"><p id="placement-message" role="status">Every food gives off its own smell.</p><button id="cancel-placement" hidden>Cancel placement</button><button id="remove-object">Remove an object</button><button id="starter-dishes">Starter dishes back</button><button id="clear-objects">Clear everything</button></div><details class="world-inventory"><summary>Placed objects & keyboard placement</summary><div id="item-inventory"></div><form id="coordinate-place"><label>Object <select id="object-kind"><option value="food-a">Food A</option><option value="food-b">Food B</option><option value="food-c">Food C</option><option value="scent-a">Scent A</option><option value="scent-b">Scent B</option><option value="scent-c">Scent C</option><option value="rock">Rock</option></select></label><label>X <input id="object-x" type="number" min="-15" max="15" step=".5" value="-3" required></label><label>Z <input id="object-z" type="number" min="-15" max="15" step=".5" value="3" required></label><button type="submit">Place object</button></form></details></section>

  <section class="experiment-section" aria-label="Learning experiment"><div class="experiment-intro"><h2>Teach a scent.<br> Change a mind.</h2><p>Pick one of my flies, pair a scent with food, then let it loose. I only teach the selected fly; the others keep their own memories.</p><button class="text-button" id="guide">60-second tour ${icon('arrow-up-right')}</button></div>
    <div class="conditioning"><div class="section-line"><h3>Which smell is sugar?</h3>${icon('flask-conical')}</div><p>Dishes that smell of it taste sweet. <br>The rest taste bitter. You can still change any single dish.</p><div class="reward-selector" role="group" aria-label="Sugar smell"><button id="reward-a" class="selected" aria-pressed="true"><span class="odor-a">A</span> A ${icon('check')}</button><button id="reward-b" aria-pressed="false"><span class="odor-b">B</span> B ${icon('check')}</button><button id="reward-c" aria-pressed="false"><span class="odor-c">C</span> C ${icon('check')}</button></div><div class="teach-against" role="group" aria-label="Teach against"><span>Teach against</span><button data-against="A">A</button><button data-against="B" class="selected" aria-pressed="true">B</button><button data-against="C">C</button></div><button class="primary-button" id="condition">${icon('leaf')} <b id="condition-label">Teach Pip</b> <span>20 trials</span></button><p class="microcopy">Smell, then dopamine. Real synapses change.</p><div class="secondary-actions"><button id="swap-tastes">${icon('arrow-left-right')} Swap A ⇄ B tastes</button><button id="swap">${icon('arrow-left-right')} Swap spots</button><button id="reset-memory">${icon('rotate-ccw')} Reset memory</button></div><div class="food-actions"><span id="food-remaining">12 portions in the arena</span><button id="refill">Refill dishes</button></div><div class="move-actions"><span>Tap a dish, then drag to move it.</span></div></div>
    <div class="record"><div class="section-line"><h3>The learning record</h3><span id="trial-count">0 trials</span></div><div class="chart-legend"><span><i class="a"></i> Scent A</span><span><i class="b"></i> Scent B</span><span>Learned value</span></div><canvas id="history" aria-label="Learned scent values over conditioning trials" role="img"></canvas><div class="probe"><div><strong id="probe-title">Did my fly remember?</strong><p id="probe-detail">Try new scent strengths with learning frozen. Nothing changes during the test.</p></div><button id="evaluate">Test memory ${icon('arrow-up-right')}</button></div><div id="evaluation" hidden></div></div>
  </section>
  <section class="whole-brain" id="whole-brain" aria-label="The whole fly brain"></section>
  <section class="social-section" aria-label="Who's around whom"><div class="social-intro"><h2>Who's around whom.</h2><p>Follow and fight are both in there, I just didn't script them. Every fly can see the others and can lunge (a shove). The trained network decides whether either is worth it, and this counts what actually happens. So far: plenty of trailing, zero lunges.</p><p class="social-note" id="social-note">Nothing social yet. Let a few flies mingle.</p></div><div class="social-graph-wrap"><svg id="social-graph" viewBox="0 0 320 260" role="img" aria-label="Relationship graph between flies"></svg><ul class="social-legend" aria-label="How to read the graph"><li><i class="lg-trailed"></i>trailed: stuck behind a moving fly for 2 s</li><li><i class="lg-ateAfter"></i>ate after: ate where it had just eaten</li><li><i class="lg-fought"></i>fought: a lunge landed</li><li><i class="lg-bumped"></i>bumped: ran into it mid-meal</li><li>Arrow goes from the fly that did it to the one it happened to. Thicker = more often.</li></ul></div><div class="social-table" id="social-table"></div></section>
  <footer class="site-footer"><a class="signature" href="https://github.com/IcHiGo-KuRoSaKiI" target="_blank" rel="noreferrer">Ichigo on GitHub ↗</a></footer>
</main>
<main id="learn-page" class="lesson-page" hidden></main>
<div class="toast" role="status" aria-live="polite" id="toast"></div>
<dialog id="info-dialog"><button class="icon-button close-dialog" aria-label="Close explanation">${icon('x')}</button><div id="dialog-body"></div></dialog>
`;
const icons={Play,Pause,RotateCcw,Scan,Orbit,Eye,EyeOff,ArrowLeftRight,ArrowUpRight,FlaskConical,MoveUpRight,Info,X,ChevronRight,Wind,Crosshair,Leaf,Check,Volume2,Grid2x2,Monitor,Sun,Moon};
function refreshIcons(){createIcons({icons,attrs:{'stroke-width':1.6}});}
refreshIcons();
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
let world:FlyWorld|null=null;
try{world=new FlyWorld($('world'));}catch(error){$('webgl-failure').hidden=false;console.error('WebGL initialization failed',error);}
// The wiring (~120 KB gzipped) loads after the page is up.
const { createLab, benchmarkBrain, pickBrainTier } = await import('./simulation/engine');
// A mesa walkers can't climb (food on top: the only way up is to fly) and a ridge to bump into.
const DEFAULT_TERRAIN=[{kind:'mesa' as const,x:0,z:-10.5,w:6,d:4.5,h:1.8},{kind:'ridge' as const,x:-12.5,z:6,w:.9,d:9,h:2.4}];
const msPerPass=benchmarkBrain();
const tier=pickBrainTier(msPerPass,matchMedia('(max-width: 760px), (pointer: coarse)').matches);
const lab:WhiffLab=createLab(42,{flies:3,regrow:true,starterDishes:'items',terrain:DEFAULT_TERRAIN,brain:{kcFraction:tier.kcFraction,hz:tier.hz},maxFlies:tier.maxFlies});
if(tier.name!=='full'){
  const kept=lab.circuit().kc.length.toLocaleString('en-US');
  document.querySelector('.panel-description')!.append(` ${tier.name==='lite'?'Lite':'Minimal'} mode: on this device, I run ${kept} of this fly's 2,597 Kenyon cells. Everything else stays full-size.`);
}
lab.addItem('food-a',0,-10.5);
const inspector=new BrainInspector($<HTMLCanvasElement>('brain'),$('neuron-detail'));
let running=!matchMedia('(prefers-reduced-motion: reduce)').matches,speed=1,showPlumes=false,conditioning=false;
let learningPage=false;
let last=performance.now(),accumulator=0,lastUI=0,toastTimer=0;
const signed=(v:number)=>(v>=0?'+':'')+v.toFixed(2);
function notify(message:string){$('toast').textContent=message;$('toast').classList.add('visible');clearTimeout(toastTimer);toastTimer=window.setTimeout(()=>$('toast').classList.remove('visible'),4300);}
function playback(){ $('play').innerHTML=`${icon(running?'pause':'play')}<span>${running?'Pause':'Resume'}</span>`;$('fs-play').innerHTML=`${icon(running?'pause':'play')}<span>${running?'Pause':'Play'}</span>`;$('fs-play').setAttribute('aria-pressed',String(!running));$('run-state').textContent=running?'Exploring':'Paused';document.querySelector('.status-dot')?.classList.toggle('paused',!running);refreshIcons();}
playback();
// A whole adult fly brain in FlyWire v783 has 139,255 neurons. Each fly here runs its own copy of the mushroom body:
// the projection neurons, Kenyon cells (fewer on slower devices), 1 APL and the output neurons.
const FLY_BRAIN_NEURONS=139255;
const DEVICE=matchMedia('(pointer: coarse)').matches?(matchMedia('(max-width: 760px)').matches?'phone':'tablet'):'computer';
let countedFlies=-1;
function showNeuronCount(flies:number){
  if(flies===countedFlies)return;countedFlies=flies;
  const c=lab.circuit(),perFly=c.pn.length+c.kc.length+1+c.mbon.length,n=(v:number)=>v.toLocaleString('en-US');
  $('neuron-count').innerHTML=`Your ${DEVICE} is running<strong>${n(perFly*flies)} real fly neurons</strong>right now: ${n(perFly)} in each of ${flies===1?'1 fly':`${flies} flies`}. A whole fly brain has ${n(FLY_BRAIN_NEURONS)}.`;
}
function update(s:Snapshot){
  showNeuronCount(s.flies.length);
  updateInventory(s);
  $('meals').textContent=`${s.totalMeals} ${s.totalMeals===1?'bite':'bites'} total`;
  updateRoster(s);updateSocial(s);
  const me=s.flies.find(f=>f.id===s.selectedFly)!;
  $('brain-title').textContent=`Inside ${me.name}'s head`;$('condition-label').textContent=`Teach ${me.name}`;
  $('food-remaining').textContent=`${s.sources.reduce((sum,p)=>sum+p.foodPortions,0)+s.items.reduce((sum,p)=>sum+p.foodPortions,0)} portions in the arena`;
  $('time').textContent=`${String(Math.floor(s.time/60)).padStart(2,'0')}:${String(Math.floor(s.time%60)).padStart(2,'0')}`;
  inspector.drawScope($('live-scope'),s);drawHistory($('history'),s);
  for(let i=0;i<2;i++){
    const key=i?'b':'a';
    for(const side of ['left','right'] as const){const id=`sensor-${key}${side[0]}`;$(id).style.width=`${Math.min(100,s.sensors[side][i]*100)}%`;}
    $(`sensor-${key}`).textContent=`${s.sensors.left[i].toFixed(2)} / ${s.sensors.right[i].toFixed(2)}`;
    const weight=s.brain.weights[i],wv=Math.max(-1,Math.min(1,weight));$(`weight-${key}`).style.width=`${Math.abs(wv)*50}%`;$(`weight-${key}`).style.left=`${wv>=0?50:50+wv*50}%`;
    $(`weight-${key}-value`).textContent=signed(weight);
  }
  $('prediction').textContent=signed(s.brain.prediction);$('error').textContent=signed(s.brain.error);
  $('memory-state').textContent=s.trial?'EXPERIENCED':'UNTRAINED';$('trial-count').textContent=`${s.trial} trials`;
  $('event').textContent=conditioning?'Controlled scent conditioning · arena movement paused':s.lastEvent||'The fly is exploring. Its scent memory starts at zero.';
  $('condition').toggleAttribute('disabled',!s.learning||conditioning);
  for(const id of ['reward-a','reward-b','reset-memory','evaluate']) $(id).toggleAttribute('disabled',conditioning);
  ($('learning') as HTMLInputElement).checked=s.learning;
  for(const odor of ['A','B','C'] as const){const b=$(`reward-${odor.toLowerCase()}`);b.classList.toggle('selected',s.rewardOdor===odor);b.setAttribute('aria-pressed',String(s.rewardOdor===odor));}
  if(against===s.rewardOdor)against=s.rewardOdor==='A'?'B':'A';
  document.querySelectorAll<HTMLButtonElement>('[data-against]').forEach(b=>{const on=b.dataset.against===against;b.classList.toggle('selected',on);b.setAttribute('aria-pressed',String(on));b.disabled=b.dataset.against===s.rewardOdor;});
  const sc=s.sensors.c??[0,0];$('sensor-cl').style.width=`${Math.min(100,sc[0]*100)}%`;$('sensor-cr').style.width=`${Math.min(100,sc[1]*100)}%`;$('sensor-c').textContent=`${sc[0].toFixed(2)} / ${sc[1].toFixed(2)}`;
  {const v=s.brain.valueC,wv=Math.max(-1,Math.min(1,v));$('weight-c').style.width=`${Math.abs(wv)*50}%`;$('weight-c').style.left=`${wv>=0?50:50+wv*50}%`;$('weight-c-value').textContent=signed(v);}
}
// Whole-brain link: while the whole brain runs (and "Let it drive" is on), the selected fly's taste and looming feed it,
// and its MN9 / giant-fibre rates decide that fly's bites and escapes. Smell and learning stay with the mushroom body.
let fullBrainMod:typeof import('./full-brain')|null=null,linkedFly:string|null=null;
import('./full-brain').then(m=>{fullBrainMod=m;}).catch(()=>{});
function driveWholeBrain(s:Snapshot){
  const fb=fullBrainMod?.fullBrain(),drive=document.querySelector<HTMLInputElement>('#wb-drive');
  const on=!!fb&&(fb.state==='running'||fb.state==='paused')&&!!drive?.checked&&running&&!learningPage;
  if(!on){if(linkedFly){lab.linkWholeBrain(null);linkedFly=null;fb?.setFlyInputs({sugar:0,bitter:0,loomL:0,loomR:0});fb?.setKeepAwake(false);}return;}
  if(linkedFly!==s.selectedFly){lab.linkWholeBrain(s.selectedFly);linkedFly=s.selectedFly;fb!.setKeepAwake(true);}
  const link=lab.wholeBrainLink();if(link)fb!.setFlyInputs(link);
  const r=fb!.latest();lab.applyWholeBrain(r?{mn9Hz:r.mn9Hz,gfLHz:r.gfLHz,gfRHz:r.gfRHz}:null);
  const name=document.getElementById('wb-drive-name');if(name&&link&&name.textContent!==link.name)name.textContent=link.name;
}
document.addEventListener('click',e=>{if((e.target as HTMLElement).closest?.('#wb-swoop'))lab.poke('left');});
function loop(now:number){
  const elapsed=Math.min((now-last)/1000,.1);last=now;
  // A linked fly's brain runs in real time, so the room can't run faster than 1× while it drives one.
  if(running&&!conditioning&&!learningPage){accumulator+=elapsed*(linkedFly?Math.min(speed,1):speed);let steps=0;while(accumulator>=1/60&&steps<35){lab.advance(1/60);accumulator-=1/60;steps++;}}
  const s=lab.snapshot();driveWholeBrain(s);if(!learningPage){world?.update(s,now/1000);inspector.draw(s,lab.circuit());}
  $('circuit-clock').textContent=conditioning?`Exposure ${s.trial}`:`t ${s.time.toFixed(2)} s`;
  const circuitStatus=$('circuit-status');const label=conditioning?'CONDITIONING':running?'LIVE':'PAUSED';
  if(circuitStatus.dataset.mode!==label){circuitStatus.innerHTML=`<span></span> ${label}`;circuitStatus.dataset.mode=label;circuitStatus.classList.toggle('paused',!running&&!conditioning);}
  const me=s.flies.find(f=>f.id===s.selectedFly);
  if(conditioning) $('run-state').textContent='Teaching'; else $('run-state').textContent=!running?'Paused':`${me?.name} · ${s.behavior==='feeding'?'eating':s.behavior==='tasting'?'tasting':s.behavior==='escaping'?'escaping!':me?.full?'full':s.fly.airborne?'flying':'walking'}`;
  if(now-lastUI>100&&!learningPage){update(s);lastUI=now;}
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
$('play').onclick=()=>{running=!running;playback();};
function setSpeed(v:number){speed=v;$<HTMLSelectElement>('speed').value=String(v);refreshSelects();document.querySelectorAll<HTMLButtonElement>('[data-fs-speed]').forEach(b=>{const on=Number(b.dataset.fsSpeed)===v;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));});}
$('speed').onchange=e=>setSpeed(Number((e.target as HTMLSelectElement).value));
$('fs-play').onclick=()=>{running=!running;playback();};
document.querySelectorAll<HTMLButtonElement>('[data-fs-speed]').forEach(b=>b.onclick=()=>setSpeed(Number(b.dataset.fsSpeed)));
$('reset-position').onclick=()=>{lab.resetPosition();world?.clearTrail();notify('Everyone back to their start spot. Memories kept.');};
$('learning').onchange=e=>{const enabled=(e.target as HTMLInputElement).checked;lab.setLearning(enabled);const label=document.querySelector('.learning-toggle')!;label.lastChild!.textContent=enabled?' Learning on':' Learning frozen';notify(enabled?'Learning resumed. New rewards can change scent values.':'Memory frozen. The fly can still sense and move.');update(lab.snapshot());};
$('trace').onchange=e=>world?.setTrace((e.target as HTMLInputElement).checked);
function cameraMode(mode:string){for(const id of ['overview','follow','top-view'])$(id).classList.toggle('active',id===mode);}
// Labels: remembered per browser; phones default to names only so objects don't bury the room.
type LabelMode='names'|'all'|'off';
const LABEL_NAMES:Record<LabelMode,string>=innerWidth<600?{names:'Names',all:'All',off:'Off'}:{names:'Names',all:'All labels',off:'Labels off'};
let labelMode:LabelMode=innerWidth>=900?'all':'names';
try{const saved=localStorage.getItem('whiff.labels');if(saved==='names'||saved==='all'||saved==='off')labelMode=saved;}catch{}
function applyLabels(){world?.setLabelMode(labelMode);$('labels-toggle').textContent=LABEL_NAMES[labelMode];$('labels-toggle').setAttribute('aria-label',`Labels: ${LABEL_NAMES[labelMode]}. Tap to change.`);}
$('labels-toggle').onclick=()=>{labelMode=labelMode==='names'?'all':labelMode==='all'?'off':'names';try{localStorage.setItem('whiff.labels',labelMode);}catch{}applyLabels();notify(labelMode==='names'?'Fly names, plus bites left on each dish. Tap or get close for more.':labelMode==='all'?'Every label on.':'Labels off. Only what you select.');};
applyLabels();
$('overview').onclick=()=>{world?.overview();cameraMode('overview');};
$('follow').onclick=()=>{world?.follow();cameraMode('follow');};
$('top-view').onclick=()=>{world?.topView();cameraMode('top-view');};
$('plumes').onclick=()=>{showPlumes=!showPlumes;world?.setPlumes(showPlumes);$('plumes').setAttribute('aria-pressed',String(showPlumes));$('plumes').innerHTML=`${icon(showPlumes?'eye-off':'eye')} ${showPlumes?'Hide scent':'Reveal scent'}`;$('observer-label').textContent=showPlumes?'Each food and smell drop makes its own cloud · you see it, the flies only smell it':'Every food gives off a smell. Flies smell it; they never see it.';refreshIcons();};
$('full-world').onclick=async()=>{
  const panel=document.querySelector('.world-panel') as HTMLElement;
  if(panel.classList.contains('pseudo-fs')){panel.classList.remove('pseudo-fs');document.body.classList.remove('no-scroll');return;}
  try{if(document.fullscreenElement)await document.exitFullscreen();else if(panel.requestFullscreen)await panel.requestFullscreen();else throw new Error('no fullscreen');}
  // iPhone Safari can't fullscreen a div, so fake it: pin the panel over the page.
  catch{panel.classList.add('pseudo-fs');document.body.classList.add('no-scroll');}
};
// Toasts must live inside the fullscreen element to be visible there.
document.addEventListener('fullscreenchange',()=>{(document.fullscreenElement??document.body).append($('toast'));});
function invalidateProbe(){ $('evaluation').hidden=true; }
let against:'A'|'B'|'C'='B';
for(const odor of ['A','B','C'] as const)$(`reward-${odor.toLowerCase()}`).onclick=()=>{lab.setRewardOdor(odor);invalidateProbe();notify(`Dishes that smell of ${odor} taste sweet now. The flies' memories don't change until they taste or get taught.`);update(lab.snapshot());};
document.querySelectorAll<HTMLButtonElement>('[data-against]').forEach(b=>b.onclick=()=>{against=b.dataset.against as 'A'|'B'|'C';update(lab.snapshot());});
$('swap-tastes').onclick=()=>{const s=lab.snapshot();const next=s.rewardOdor==='A'?'B':'A';lab.setRewardOdor(next);invalidateProbe();notify(`Swapped: ${next} dishes are sweet now, the others bitter. Watch the flies get fooled, then relearn.`);update(lab.snapshot());};
$('condition').onclick=()=>{
  if(conditioning||!lab.snapshot().learning)return;conditioning=true;invalidateProbe();let trial=0;
  $('condition').innerHTML=`${icon('leaf')} <b id="condition-label">Teaching…</b> <span>0 / 20</span>`;refreshIcons();
  update(lab.snapshot());
  const timer=setInterval(()=>{
    if(!lab.snapshot().learning||learningPage){clearInterval(timer);finish();return;}
    lab.condition(1,{sugar:lab.snapshot().rewardOdor,bitter:against});trial+=1;$('condition').querySelector('span')!.textContent=`${trial} / 20`;update(lab.snapshot());
    if(trial>=20){clearInterval(timer);finish();notify('Done. I ran 20 smell-then-dopamine pairings. Now watch where it goes, or test its memory.');}
  },70);
  function finish(){conditioning=false;$('condition').innerHTML=`${icon('leaf')} <b id="condition-label">Teach</b> <span>20 trials</span>`;refreshIcons();update(lab.snapshot());}
};
$('refill').onclick=()=>{if(typeof lab.refillFood==='function'){lab.refillFood();notify('Dishes refilled. Learned memory is unchanged.');update(lab.snapshot());}};
$('swap').onclick=()=>{lab.swapSources();world?.clearTrail();notify('Sources swapped. I still give the movement network scent strengths, never coordinates.');};
$('reset-memory').onclick=()=>{lab.resetMemory();invalidateProbe();notify('Wiped this fly\'s memory. Its synapses are back to how FlyWire drew them.');update(lab.snapshot());};

window.addEventListener('keydown',e=>{if(e.key==='Escape'){world?.placeSource(null);$('world-hint').textContent='Drag to orbit · scroll to explore';}if(e.code==='Space'&&e.target===document.body&&!learningPage){e.preventDefault();running=!running;playback();}});
$('evaluate').onclick=()=>{
  const r=lab.evaluate(),good=lab.snapshot().rewardOdor;$('evaluation').hidden=false;
  $('evaluation').innerHTML=`<div class="test-scores">${r.pairs.map(p=>`<span>${good} vs ${p.rival} <strong>${Math.round(p.trainedSuccess*100)}%</strong><small>untrained ${Math.round(p.baselineSuccess*100)}%</small></span>`).join('')}</div><p>${r.trials} choices per pair · ${r.seeds} seeds · tested at trial ${lab.snapshot().trial}</p><p class="evaluation-description"></p>`;
  $('evaluation').querySelector('.evaluation-description')!.textContent=r.description;
  notify('Tested on new scent strengths. This checks its smell choice, not how well it moves around the room.');
};
const explain=`<h2>What's real here, and what isn't.</h2><p>I wanted flies that actually decide things, not flies following a script. So here's exactly what runs.</p><div class="flow-explainer"><span>Smell</span><b>→</b><span>Real mushroom body</span><b>→</b><span>Value</span><b>→</b><span>Movement net</span><b>→</b><span>Body</span></div><h3>Real: the wiring</h3><p>Each fly uses the right half of a real fruit fly's mushroom body, the brain's smell-learning center. It comes straight from the FlyWire connectome (v783): 53 receptor types, 139 projection neurons (the relays), 2,597 Kenyon cells (the memory cells), 1 APL neuron and 48 output neurons. Who connects to whom, and with how many synapses, is real. So is the dopamine cluster assigned to each output neuron; that assignment decides whether it pushes toward a smell or away from it.</p><h3>Simplified: the neurons</h3><p>Neurons are firing rates, not spikes. The antennal lobe's local neurons are one normalisation step. Each dopamine cluster is one teaching signal: better than expected fires PAM, worse than expected fires PPL1. Scent A and B are made-up smells mapped onto real receptor channels. Fly smell is cVA, the real pheromone, on its real channel, DA1.</p><h3>Made up (by me): the movement network</h3><p>Nobody has a working "connectome in, flying fly out" yet, so movement comes from a small artificial network: 20 senses in, 5 moves out (turn, thrust, climb, fly or land, lunge). I trained it offline with random search on this exact world, rewarded for food eaten minus energy spent, plus a little for ending up closer to the smell of food. It ended up basically linear: a weighted sum of what it senses. There's no rule in there for when to fly, land, follow or fight. Training picked all of that.</p><h3>Scent C, the look-alike</h3><p>C shares three of A's six receptor types and has three of its own. After I teach a fly A (sweet) vs B (bitter), it reads A +0.91, B −0.33, and C, which it has never met, +0.44. Look-alikes share Kenyon cells, so the learning leaks. Telling them apart takes a lot of pairings: after 200 A-sweet / C-bitter pairings it's at A +0.52, C −0.33. How similar A and C look, layer by layer: 0.59 at the receptors, 0.51 at the projection neurons, 0.66 at the Kenyon cells. A and B stay near 0 the whole way. So no magic separation here, just shared cells.</p><h3>Tastes</h3><p>Every dish has a smell and a taste, sweet or bitter, and you can change either one. "Which smell is sugar?" sets all the dishes at once. "Swap A ⇄ B tastes" is the reversal trick.</p><p>I tried rotting food too. Turns out this wiring can't learn "mould" apart from the food it's growing on: geosmin only reaches about 1% of Kenyon cells. Real flies get around that with a hard-wired mould alarm in a part of the brain I didn't wire.</p><h3>Terrain, and why they fly</h3><p>There's a mesa (a flat-topped block) with food on top, and a ridge. A walking fly can only step up a tiny bit, so the only way onto the mesa is to fly up and land. I didn't write "fly when blocked". The movement network just got one more honest sense, "is the ground ahead higher or lower than here?", and training decided what to do with it.</p><h3>Seeing and shoving each other</h3><p>Each fly sees the nearest other fly within 6 units: how close, which side, and whether it's eating. It's crude vision, and it sees through terrain. Each fly can also lunge, a quick shove at whoever's right in front. That knocks an eating fly off its dish and always costs energy. Real males lunge over food too (Chan &amp; Kravitz, 2007), but mine is a cartoon of it. So following and fighting are both possible, just not scripted. The network decides if either is worth it. So far: they can lunge, and none of them learned it pays. I even tried longer fights over scarce food. Still zero lunges.</p><h3>How the movement network got trained</h3><p>Random search on this exact world, rewarded for bites minus energy. Two training helpers, and neither one scripts behaviour: a bit of credit for ending up where the food smells stronger (potential-based shaping, which can't change what the best strategy is), and easy worlds first (low ledges) before hard ones.</p><h3>Relationships</h3><p>Flies can smell each other (cVA), see each other and bump. Everything in "Who's around whom" is just counted, never scripted.</p><p>Wiring: FlyWire (Dorkenwald et al. 2024; Schlegel et al. 2024), through the Shiu et al. 2024 whole-brain model.</p><a href="https://github.com/philshiu/Drosophila_brain_model" target="_blank" rel="noreferrer">The brain model I pulled the wiring from ↗</a>`;
function showDialog(html:string){$('dialog-body').innerHTML=html;$<HTMLDialogElement>('info-dialog').showModal();}
$('about').onclick=$('model-info').onclick=()=>showDialog(explain);
$('guide').onclick=()=>showDialog(`<h2>Try this.</h2><ol class="walkthrough"><li><strong>Watch them clueless.</strong><p>Three fresh brains. Hit Reveal scent to see what they smell. They don't know A means food yet.</p></li><li><strong>Teach one fly.</strong><p>Tap a fly, then Teach. 20 smell-then-dopamine pairings change real synapses in its mushroom body.</p></li><li><strong>Let it loose.</strong><p>Watch it head for A. Where it eats, it leaves fly smell. Do the others notice?</p></li><li><strong>Flip the rules.</strong><p>Hit "Swap A ⇄ B tastes" and teach again. The memory reverses, like it does in real flies.</p></li><li><strong>Try the look-alike.</strong><p>Teach A, then drop a Food C dish. It half-falls for the look-alike.</p></li><li><strong>Make them fly.</strong><p>Remove the floor A dish. The only sweet A left is on the mesa, and they fly up for it.</p></li></ol><p>Add more flies (up to 12) and check "Who's around whom" after a couple of minutes.</p>`);
document.querySelector('.close-dialog')!.addEventListener('click',()=>$<HTMLDialogElement>('info-dialog').close());
$('info-dialog').addEventListener('click',e=>{if(e.target===$('info-dialog'))$<HTMLDialogElement>('info-dialog').close();});
// Read-only inspection hook for browser verification; no hidden policy inputs.
Object.assign(window,{flyLab:{tier,snapshot:()=>lab.snapshot(),evaluate:()=>lab.evaluate(),addFly:()=>{const id=lab.addFly();update(lab.snapshot());return id;},
  // Verification only: cost of n simulation steps (brains + physics, no rendering), in ms.
  addItem:(k:WorldItemKind,x:number,z:number)=>{const id=lab.addItem(k,x,z);update(lab.snapshot());return id;},bench:(n=60)=>{const t=performance.now();for(let i=0;i<n;i++)lab.advance(1/60);return performance.now()-t;},drawCalls:()=>world?.drawCalls()??0}});

const itemNames:Record<WorldItemKind,string>={'food-a':'Food A','food-b':'Food B','food-c':'Food C','scent-a':'Smell A','scent-b':'Smell B','scent-c':'Smell C',rock:'Rock'};
// Keep the tools beside the scene, including in the stacked phone layout.
const panel=document.querySelector<HTMLElement>('.world-panel')!;
const stage=document.createElement('div');stage.className='world-stage';while(panel.firstChild)stage.append(panel.firstChild);panel.append(stage);
const workbench=document.querySelector<HTMLElement>('.world-workbench')!;panel.append(workbench);
// Overlays live inside the arena so they anchor to its bottom edge, not the stage's (which grows in fullscreen).
const worldEl=$('world');worldEl.append(document.querySelector('.world-controls')!,document.querySelector('.world-bottom')!);
workbench.querySelector('h2')!.textContent='Build your world';
workbench.querySelector('.world-shelf-title p')!.textContent='Pick something, then tap the ground. Tap anything in the room, starter dishes included, to move, edit or remove it.';
$('remove-object').hidden=true;
const actionBar=document.createElement('div');actionBar.className='object-actions';actionBar.innerHTML='<span id="selected-object">Tap anything in the room, starter dishes included, to move, edit or remove it.</span>';workbench.querySelector('.object-shelf')!.after(actionBar);
// Editing lives inside the room so it works in fullscreen and on phones (a bottom sheet there).
const card=document.createElement('div');card.className='object-card';card.id='object-card';card.hidden=true;card.setAttribute('role','dialog');card.setAttribute('aria-label','Selected object');
card.innerHTML=`<div class="oc-head"><strong id="oc-title"></strong><span id="oc-sub"></span></div>
  <div class="oc-row" id="oc-food"><span>Bites</span><button id="oc-minus" aria-label="One bite less">−</button><output id="oc-bites">6</output><button id="oc-plus" aria-label="One bite more">+</button></div>
  <div class="oc-row" id="oc-scent"><span>Smells of</span><div class="oc-seg"><button data-scent="a">A</button><button data-scent="b">B</button><button data-scent="c">C</button></div></div>
  <div class="oc-row" id="oc-taste"><span>Tastes</span><div class="oc-seg"><button data-taste="sugar">Sweet</button><button data-taste="bitter">Bitter</button></div></div>
  <p class="oc-hint" id="oc-hint">Drag it to move.</p>
  <div class="oc-actions"><button id="delete-selected">Remove</button><button id="deselect-object">Done</button></div>`;
$('world').append(card);
const undoChip=document.createElement('div');undoChip.className='undo-chip';undoChip.hidden=true;undoChip.setAttribute('role','status');undoChip.innerHTML='<span id="undo-text"></span><button id="undo-removal">Undo</button><button id="undo-close" aria-label="Dismiss">×</button>';$('world').append(undoChip);
const coarse=matchMedia('(pointer: coarse)').matches;
$('oc-hint').textContent=coarse?'Drag it to move · tap empty ground when done':'Drag it to move · arrows nudge · Delete removes · Esc when done';
const editHint=document.createElement('div');editHint.className='edit-hint';editHint.hidden=true;editHint.innerHTML='<span id="edit-hint-text"></span><button id="finish-edit">Done placing</button>';$('world').append(editHint);
let selectedUid:string|null=null,activeTool:WorldItemKind|null=null,removedItem:WorldItem|null=null;
let inventoryKey='';
function updateInventory(s:Snapshot){
  const key=JSON.stringify(s.items);if(key===inventoryKey)return;inventoryKey=key;
  $('item-count').textContent=`${s.items.length} / 16 objects`;
  $('item-inventory').innerHTML=s.items.length?s.items.map(item=>`<div><span>${describe(item)} · (${item.x.toFixed(1)}, ${item.z.toFixed(1)})</span><button data-edit="${item.uid}">Edit</button><button data-remove="${item.uid}" aria-label="Remove ${itemNames[item.kind]} at ${item.x.toFixed(1)}, ${item.z.toFixed(1)}">Remove</button></div>`).join(''):'<p>Empty room. No food means nobody eats. Use "Starter dishes back" to bring A and B back.</p>';
  $('item-inventory').querySelectorAll<HTMLButtonElement>('[data-remove]').forEach(button=>button.onclick=()=>removeObject(button.dataset.remove!));
  $('item-inventory').querySelectorAll<HTMLButtonElement>('[data-edit]').forEach(button=>button.onclick=()=>{selectObject(button.dataset.edit!);panel.scrollIntoView({block:'start'});});
  if(selectedUid){const item=s.items.find(it=>it.uid===selectedUid);if(!item)selectObject(null);else fillCard(item);}
}
function endPlacement(){$('placement-message').textContent='Every food gives off its own smell.';activeTool=null;world?.placeSource(null);editHint.hidden=true;panel.classList.remove('editing');$('cancel-placement').hidden=true;document.querySelectorAll('[data-drop]').forEach(e=>{e.classList.remove('selected');e.setAttribute('aria-pressed','false');});$('world-hint').textContent='Drag to orbit · tap an object to select';}
function describe(item:WorldItem){
  const letter=item.kind.slice(-1).toUpperCase();
  return item.kind==='rock'?'Rock':item.kind.startsWith('food')?`Food ${letter} (smells of ${letter}, ${item.taste==='bitter'?'bitter':item.taste==='sugar'?'sweet':'?'}) · ${item.foodPortions} bite${item.foodPortions===1?'':'s'}`:`Smell ${letter} (no food)`;
}
function fillCard(item:WorldItem){
  const food=item.kind.startsWith('food'),letter=item.kind.slice(-1);
  $('oc-title').textContent=item.kind==='rock'?'Rock':`${food?'Food':'Smell'} ${letter.toUpperCase()}`;
  const taste=item.taste??(lab.snapshot().rewardOdor===letter.toUpperCase()?'sugar':'bitter');
  $('oc-sub').textContent=item.kind==='rock'?'Walkers go around it, flyers go over':food?`Smells of ${letter.toUpperCase()} · tastes ${taste==='sugar'?'sweet':'bitter'}`:'Just the smell, no food';
  $('oc-taste').hidden=!food;card.querySelectorAll<HTMLButtonElement>('[data-taste]').forEach(b=>{const on=b.dataset.taste===taste;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));});
  $('oc-food').hidden=!food;$('oc-bites').textContent=String(item.foodPortions);
  $<HTMLButtonElement>('oc-minus').disabled=item.foodPortions<=0;$<HTMLButtonElement>('oc-plus').disabled=item.foodPortions>=6;
  $('oc-scent').hidden=item.kind==='rock';
  card.querySelectorAll<HTMLButtonElement>('[data-scent]').forEach(b=>{const on=b.dataset.scent===letter;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));});
  $('selected-object').textContent=`${describe(item)} selected.`;
}
function selectObject(uid:string|null){
  endPlacement();selectedUid=uid;world?.selectItem(uid);const item=lab.snapshot().items.find(it=>it.uid===uid);
  card.hidden=!item;panel.classList.toggle('object-selected',!!item);
  if(item){fillCard(item);undoChip.hidden=true;}
  else $('selected-object').textContent='Tap anything in the room, starter dishes included, to move, edit or remove it.';
}
function removeObject(uid:string){
  const item=lab.snapshot().items.find(it=>it.uid===uid);if(!item)return;
  removedItem={...item};lab.removeItem(uid);selectObject(null);update(lab.snapshot());
  $('undo-text').textContent=`${itemNames[item.kind]} removed.`;undoChip.hidden=false;
  clearTimeout(undoTimer);undoTimer=window.setTimeout(()=>{undoChip.hidden=true;},8000);
  $('placement-message').textContent=`${itemNames[item.kind]} removed. Undo is right there in the room.`;
}
let undoTimer=0;
function editSelected(change:{kind?:WorldItemKind;foodPortions?:number;taste?:'sugar'|'bitter'}){if(!selectedUid)return;if(lab.editItem(selectedUid,change)){invalidateProbe();update(lab.snapshot());}}
$('oc-minus').onclick=()=>{const it=lab.snapshot().items.find(i=>i.uid===selectedUid);if(it)editSelected({foodPortions:it.foodPortions-1});};
$('oc-plus').onclick=()=>{const it=lab.snapshot().items.find(i=>i.uid===selectedUid);if(it)editSelected({foodPortions:it.foodPortions+1});};
card.querySelectorAll<HTMLButtonElement>('[data-taste]').forEach(b=>b.onclick=()=>editSelected({taste:b.dataset.taste as 'sugar'|'bitter'}));
card.querySelectorAll<HTMLButtonElement>('[data-scent]').forEach(b=>b.onclick=()=>{const it=lab.snapshot().items.find(i=>i.uid===selectedUid);if(!it||it.kind==='rock')return;editSelected({kind:`${it.kind.startsWith('food')?'food':'scent'}-${b.dataset.scent}` as WorldItemKind});});
$('undo-close').onclick=()=>{undoChip.hidden=true;};
/** Client-side preview of the engine's spacing rules, so the drag ghost can go red before release. */
function canMove(uid:string,x:number,z:number){
  const s=lab.snapshot(),me=s.items.find(i=>i.uid===uid);if(!me)return false;
  if(s.items.some(i=>i.uid!==uid&&Math.hypot(i.x-x,i.z-z)<1.5))return false;
  if(me.kind==='rock'&&s.flies.some(f=>f.y<1&&Math.hypot(f.x-x,f.z-z)<1))return false;
  return true;
}
function moveObject(uid:string,x:number,z:number){
  if(lab.moveItem(uid,x,z)){invalidateProbe();update(lab.snapshot());}
  else notify("Can't drop it there. Keep things 1.5 apart.");
}
if(world){world.canMove=canMove;world.onMove=moveObject;}
$('starter-dishes').onclick=()=>{
  const s=lab.snapshot();let added=0;
  for(const [kind,x] of [['food-a',-7],['food-b',7]] as const){if(!s.items.some(i=>i.kind===kind&&Math.hypot(i.x-x,i.z+1)<1.5)&&lab.addItem(kind,x,-1))added++;}
  update(lab.snapshot());notify(added?'Starter dishes are back, full of food.':'Both starter dishes are already here (or their spots are taken).');
};
function dropObject(kind:WorldItemKind,x:number,z:number){
  const uid=lab.addItem(kind,x,z);const message=uid?`${itemNames[kind]} placed. ${kind==='rock'?'Walkers go around it, flyers go over.':kind.startsWith('scent')?'Smell, but no food.':'Its taste follows the reward setting.'}`:"Can't put it there. Keep things 1.5 apart, and rocks need room from flies and dishes. Max 16.";
  $('placement-message').textContent=message;notify(message);update(lab.snapshot());
  if(activeTool){$('edit-hint-text').textContent=uid?`${itemNames[kind]} placed. Tap to place another.`:'Too close or full. Try another spot.';}
}
document.querySelectorAll<HTMLButtonElement>('[data-drop]').forEach(button=>{
  button.setAttribute('aria-pressed','false');
  const select=()=>{if(!world){notify('Use keyboard placement below; WebGL is unavailable.');return;}selectObject(null);const kind=button.dataset.drop as WorldItemKind;activeTool=kind;world.placeItem(kind);button.classList.add('selected');button.setAttribute('aria-pressed','true');panel.classList.add('editing');editHint.hidden=false;$('edit-hint-text').textContent=`Tap empty ground to place ${itemNames[kind]}.`;$('placement-message').textContent='Tap to place more than one. Done placing returns to camera controls.';$<HTMLSelectElement>('object-kind').value=kind;refreshSelects();};
  button.onclick=()=>{if(activeTool===button.dataset.drop){endPlacement();return;}select();panel.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});};button.ondragstart=e=>{select();e.dataTransfer?.setData('text/plain',button.dataset.drop!);};
});
if(world){world.onDrop=dropObject;world.onRemove=removeObject;world.onSelect=selectObject;}
$('delete-selected').onclick=()=>{if(selectedUid)removeObject(selectedUid);};
$('deselect-object').onclick=()=>selectObject(null);
$('undo-removal').onclick=()=>{if(!removedItem)return;const uid=lab.restoreItem(removedItem);if(uid){removedItem=null;undoChip.hidden=true;update(lab.snapshot());selectObject(uid);$('placement-message').textContent='Back where it was, with the food it had.';}else notify("Can't put it back: something's in its old spot. Move that and try again.");};
$('finish-edit').onclick=endPlacement;
$('cancel-placement').onclick=endPlacement;
$('remove-object').onclick=()=>{if(!world)return;endPlacement();world.placeItem('remove');$('cancel-placement').hidden=false;$('placement-message').textContent='Tap any object to remove it, starter dishes included.';};
$('clear-objects').onclick=()=>{lab.clearItems();removedItem=null;undoChip.hidden=true;selectObject(null);update(lab.snapshot());notify('Room cleared, dishes too. "Starter dishes back" returns A and B. Memories are untouched.');};
$('coordinate-place').onsubmit=e=>{e.preventDefault();dropObject($<HTMLSelectElement>('object-kind').value as WorldItemKind,Number($<HTMLInputElement>('object-x').value),Number($<HTMLInputElement>('object-z').value));};
window.addEventListener('keydown',e=>{
  const typing=e.target instanceof HTMLElement&&(e.target.closest('input,select,textarea')!==null);
  if(e.key==='Escape'){if(selectedUid)selectObject(null);else endPlacement();return;}
  if(!selectedUid||typing||learningPage)return;
  if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();removeObject(selectedUid);return;}
  const step=e.shiftKey?2:.5,d:Record<string,[number,number]>={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]};
  const it=lab.snapshot().items.find(i=>i.uid===selectedUid);
  if(d[e.key]&&it){e.preventDefault();moveObject(it.uid,it.x+d[e.key][0],it.z+d[e.key][1]);}
});
let rosterKey='';
function updateRoster(s:Snapshot){
  const key=s.flies.map(f=>`${f.id}:${f.meals}:${f.airborne?1:0}:${f.behavior}`).join('|')+s.selectedFly;
  if(key===rosterKey)return;rosterKey=key;
  $('roster').innerHTML=s.flies.map(f=>`<button class="fly-chip${f.id===s.selectedFly?' selected':''}" data-fly="${f.id}" aria-pressed="${f.id===s.selectedFly}" style="--fly:${f.color}"><i></i><span>${f.name}</span><small>${f.behavior==='feeding'?'eating':f.behavior==='tasting'?'tasting':f.behavior==='escaping'?'escaping!':f.full?'full':f.airborne?'flying':'walking'} · ${f.meals}</small></button>`).join('');
  $('roster').querySelectorAll<HTMLButtonElement>('[data-fly]').forEach(b=>b.onclick=()=>chooseFly(b.dataset.fly!));
  $('add-fly').toggleAttribute('disabled',s.flies.length>=tier.maxFlies);$('remove-fly').toggleAttribute('disabled',s.flies.length<=1);
}
function chooseFly(id:string){lab.selectFly(id);invalidateProbe();world?.clearTrail();update(lab.snapshot());}
$('add-fly').onclick=()=>{const id=lab.addFly();if(id){const f=lab.snapshot().flies.find(f=>f.id===id)!;notify(`${f.name} joined. Fresh brain, knows nothing.`);}update(lab.snapshot());};
$('remove-fly').onclick=()=>{const s=lab.snapshot(),me=s.flies.find(f=>f.id===s.selectedFly)!;if(lab.removeFly(me.id)){notify(`${me.name} left the room.`);world?.clearTrail();}update(lab.snapshot());};
if(world)world.onSelectFly=chooseFly;
let socialKey='';
function updateSocial(s:Snapshot){
  const key=JSON.stringify(s.relations)+s.flies.map(f=>f.id+f.crowdValue.toFixed(2)).join();
  if(key===socialKey)return;socialKey=key;
  const byId=new Map<string,FlyView>(s.flies.map(f=>[f.id,f]));
  const n=s.flies.length,cx=160,cy=130,R=n>1?96:0;
  const pos=new Map(s.flies.map((f,i)=>[f.id,{x:cx+Math.cos(i/n*Math.PI*2-Math.PI/2)*R,y:cy+Math.sin(i/n*Math.PI*2-Math.PI/2)*R}]));
  type Kind='trailed'|'ateAfter'|'fought'|'bumped';
  const KINDS:Kind[]=['trailed','ateAfter','fought','bumped'];
  const edges=s.relations.filter((r:Relation)=>byId.has(r.from)&&byId.has(r.to)&&KINDS.some(k=>r[k]>0));
  // Four lines per pair at most, fanned out so they don't sit on top of each other.
  const fan:Record<Kind,number>={trailed:-7.5,ateAfter:-2.5,fought:2.5,bumped:7.5};
  const arrow=(r:Relation,kind:Kind)=>{const a=pos.get(r.from)!,b=pos.get(r.to)!,dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy)||1,ox=-dy/d*fan[kind],oy=dx/d*fan[kind];const x1=a.x+dx/d*16+ox,y1=a.y+dy/d*16+oy,x2=b.x-dx/d*18+ox,y2=b.y-dy/d*18+oy;const green=kind==='trailed'||kind==='ateAfter';return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="rel-${kind}" stroke-width="${Math.min(6,1+r[kind]*.8)}" marker-end="url(#arrow-${green?'g':'r'})"><title>${byId.get(r.from)!.name} → ${byId.get(r.to)!.name}: ${r[kind]}× ${kind==='ateAfter'?'ate after':kind}</title></line>`;};
  $('social-graph').innerHTML=`<defs><marker id="arrow-g" viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 8 4 0 8z" fill="${cssColor('--approach')}"/></marker><marker id="arrow-r" viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 8 4 0 8z" fill="${cssColor('--avoid')}"/></marker></defs>`+
    edges.flatMap(r=>KINDS.map(k=>r[k]?arrow(r,k):'')).join('')+
    s.flies.map(f=>{const p=pos.get(f.id)!;return `<g class="${f.id===s.selectedFly?'me':''}"><circle cx="${p.x}" cy="${p.y}" r="14" fill="${f.color}"/><text x="${p.x}" y="${p.y+28}">${f.name}</text></g>`;}).join('');
  const total=(k:Kind)=>edges.reduce((a,r)=>a+r[k],0);
  const t=total('trailed'),e=total('ateAfter'),fo=total('fought'),b=total('bumped');
  const plural=(n:number,one:string,many:string)=>`${n} ${n===1?one:many}`;
  $('social-note').textContent=n<2?'Just one fly. Add a few to see anything social.':!(t+e+fo+b)?'Nothing yet. Give it a minute.':`So far: ${plural(t,'trail','trails')}, ${plural(e,'ate-after','ate-afters')}, ${plural(fo,'lunge hit','lunge hits')}, ${plural(b,'bump','bumps')}.`;
  $('social-table').innerHTML=`<h3>Does fly smell mean anything to them?</h3>`+s.flies.map(f=>{const v=Math.max(-1,Math.min(1,f.crowdValue));return `<div><span style="--fly:${f.color}"><i></i>${f.name}</span><b class="${v>=0?'pos':'neg'}" style="--v:${Math.abs(v).toFixed(3)}"></b><output>${v>=0?'+':''}${f.crowdValue.toFixed(2)}</output></div>`;}).join('')+`<p>Learned value of cVA, the smell flies leave where they eat. It starts at 0. It only changes if another fly's smell keeps coming right before food, or right before a bad taste.</p>`;
}
const lesson=mountLesson($('learn-page'),()=>lab.snapshot());
// The whole brain: 138,639 real neurons, lit by the selected fly's mushroom body (or, opt-in, the full spiking model).
import('./brain-view').then(({mountWholeBrain})=>mountWholeBrain($('whole-brain'),{circuit:()=>lab.circuit(),kcFraction:tier.kcFraction,flyName:()=>{const s=lab.snapshot();return s.flies.find(f=>f.id===s.selectedFly)?.name??'Your fly';}})).catch(error=>console.error('Whole-brain viewer failed to load',error));
function route(){
  const hash=location.hash;learningPage=!!hash&&hash!=='#arena'&&hash!=='#whole-brain';$('arena-page').hidden=learningPage;$('learn-page').hidden=!learningPage;
  $('nav-arena').classList.toggle('active',!learningPage&&hash!=='#whole-brain');$('nav-learn').classList.toggle('active',learningPage);
  $('nav-arena').setAttribute('aria-current',learningPage?'false':'page');$('nav-learn').setAttribute('aria-current',learningPage?'page':'false');
  if(learningPage){endPlacement();lesson.refreshBridge();document.title='Whiff — How learning works';}else document.title='Whiff — A little mind, learning';
  $('nav-brain').classList.toggle('active',hash==='#whole-brain');
  if(hash==='#whole-brain')requestAnimationFrame(()=>$('whole-brain').scrollIntoView({block:'start'}));
  else if(hash==='#learn'||hash==='#arena'||!hash)window.scrollTo(0,0);
}
window.addEventListener('hashchange',route);route();
enhanceSelects();

function paintThemeControl(){const button=$('theme-toggle');const next=nextTheme(themeChoice);button.innerHTML=icon(themeIcon(themeChoice));button.setAttribute('aria-label',`Theme: ${themeName(themeChoice)}. Activate for ${themeName(next)}.`);button.setAttribute('title',`Theme: ${themeName(themeChoice)}`);refreshIcons();}
function announceTheme(){refreshThemeColors();window.dispatchEvent(new Event('whiff-theme'));}
function setTheme(choice:ThemeChoice){themeChoice=choice;if(choice==='system')delete document.documentElement.dataset.theme;else document.documentElement.dataset.theme=choice;try{if(choice==='system')localStorage.removeItem('whiff-theme');else localStorage.setItem('whiff-theme',choice);}catch{}paintThemeControl();announceTheme();}
$('theme-toggle').onclick=()=>setTheme(nextTheme(themeChoice));
const darkScheme=matchMedia('(prefers-color-scheme: dark)');
darkScheme.addEventListener('change',announceTheme);
window.addEventListener('whiff-theme',()=>{world?.applyTheme();socialKey='';updateSocial(lab.snapshot());const meta=document.querySelector<HTMLMetaElement>('#theme-color');if(meta)meta.content=cssColor('--theme-meta');});
refreshThemeColors();world?.applyTheme();const themeMeta=document.querySelector<HTMLMetaElement>('#theme-color');if(themeMeta)themeMeta.content=cssColor('--theme-meta');

import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/500.css';
import '@fontsource/dm-sans/600.css';
import '@fontsource-variable/manrope';
import './style.css';
import './typography.css';
import { createIcons, Play, Pause, RotateCcw, Scan, Orbit, Eye, EyeOff, ArrowLeftRight, ArrowUpRight, FlaskConical, MoveUpRight, Info, X, ChevronRight, Wind, Crosshair, Leaf, Check, Volume2 } from 'lucide';
import { createLab } from './simulation/engine';
import { FlyWorld } from './world';
import { BrainInspector, drawHistory } from './inspector';
import type { Odor, Snapshot } from './simulation/types';

const icon=(name:string)=>`<i data-lucide="${name}" aria-hidden="true"></i>`;
document.querySelector<HTMLDivElement>('#app')!.innerHTML=`
<header class="app-header">
  <a class="brand" href="#" aria-label="Whiff home"><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M20 14c-7-16-19-7-9 3l9 4m0-7c7-16 19-7 9 3l-9 4M20 12v19m-4-13-8 4m8 1-7 7m15-12 8 4m-8 1 7 7"/><ellipse cx="20" cy="22" rx="4" ry="9"/></svg><span>whiff<span class="brand-divider"></span><span class="brand-sub">The learning lab</span></span></a>
  <div class="header-right"><span class="build-badge">Interactive prototype</span><button class="text-button" id="about">How it works ${icon('arrow-up-right')}</button><a class="repo-link" href="https://github.com/philshiu/Drosophila_brain_model" target="_blank" rel="noreferrer" aria-label="Read the brain simulation research">Research ${icon('arrow-up-right')}</a></div>
</header>
<main>
  <section class="intro"><div><h1>A little mind.<br class="mobile-break"> A world to learn.</h1><p>Two scents. One curious fly. Watch experience become a preference.</p></div><div class="intro-note">A living experiment in<br><strong>olfactory learning.</strong></div></section>
  <div class="lab-layout">
    <section class="world-panel" aria-label="Fly world">
      <div class="world-top"><div class="world-status"><span class="status-dot"></span><strong id="run-state">Exploring</strong><span class="time-code" id="time">00:00</span><span class="meal-count" id="meals">0 bites</span></div><span class="world-caption">THE OLFACTORY ARENA</span><button class="icon-button light" id="full-world" aria-label="Expand arena">${icon('scan')}</button></div>
      <div class="world" id="world"><div class="feeding-label" hidden></div><div class="source-labels" aria-hidden="true"><span data-source="A">A</span><span data-source="B">B</span></div><div class="world-failure" hidden id="webgl-failure">This browser could not start WebGL.<br>Try a browser with hardware acceleration enabled. The learning controls still work.</div></div>
      <div class="world-controls"><div class="camera-controls" role="group" aria-label="Camera"><button class="active" id="overview">${icon('orbit')} Overview</button><button id="follow">${icon('crosshair')} Follow fly</button><button id="top-view">${icon('scan')} Top view</button></div><button class="field-toggle" id="plumes" aria-pressed="false">${icon('eye')} Reveal scent</button></div>
      <div class="world-bottom"><span id="world-hint">Drag to orbit · scroll to explore</span><span id="observer-label">Scent is invisible to the fly.</span></div>
      <div class="arena-caption"><span>${icon('wind')} <strong>Only scent gets in.</strong> No vision. No map. Just two antennae.</span><label class="trace-label"><input type="checkbox" id="trace" checked> Show trail</label></div>
    </section>

    <aside class="brain-panel" aria-label="Brain inspector">
      <div class="panel-title"><h2>Inside the circuit</h2><span class="live-label" id="circuit-status"><span></span> LIVE</span></div>
      <p class="panel-description">Sensation becomes a signal.<br>Experience changes its value.</p>
      <canvas id="brain" class="brain-canvas" role="img" aria-label="Simplified olfactory circuit: current sensory inputs, encoding activities and scent values"></canvas>
      <p class="neuron-detail" id="neuron-detail">Hover a circuit unit to inspect its current activity.</p>
      <div class="live-scope"><div class="scope-caption"><span>Antennal activity · A / B</span><output id="circuit-clock">t 0.00 s</output></div><canvas id="live-scope" role="img" aria-label="Live scent concentrations sampled at the antennae"></canvas></div><div class="sensor-heading"><h3>What the antennae sense</h3><span>LEFT / RIGHT</span></div>
      <div class="sensor-row"><span class="odor-name"><b class="odor-a">A</b> Scent A</span><div class="sensor-bars"><span><i id="sensor-al"></i></span><span><i id="sensor-ar"></i></span></div><output id="sensor-a">0.00 / 0.00</output></div>
      <div class="sensor-row"><span class="odor-name"><b class="odor-b">B</b> Scent B</span><div class="sensor-bars blue"><span><i id="sensor-bl"></i></span><span><i id="sensor-br"></i></span></div><output id="sensor-b">0.00 / 0.00</output></div>
      <div class="memory-block"><div class="sensor-heading"><h3>Learned scent value</h3><span id="memory-state">UNTRAINED</span></div><div class="weight-row"><span>A</span><div class="weight-track"><i id="weight-a"></i><em></em></div><output id="weight-a-value">+0.00</output></div><div class="weight-row"><span>B</span><div class="weight-track blue"><i id="weight-b"></i><em></em></div><output id="weight-b-value">+0.00</output></div><div class="weight-key"><span>Avoid</span><span>Neutral</span><span>Approach</span></div></div>
      <div class="prediction-row"><div><span>Last reward prediction</span><output id="prediction">0.00</output></div><div><span>Last prediction error</span><output id="error">0.00</output></div></div>
      <button class="model-note" id="model-info">${icon('info')} Simplified learning circuit ${icon('chevron-right')}</button>
    </aside>
  </div>

  <section class="experiment-bar" aria-label="Simulation controls"><div class="transport"><button class="play-button" id="play">${icon('pause')}<span>Pause</span></button><button class="icon-button" id="reset-position" aria-label="Return fly to starting position">${icon('rotate-ccw')}</button><span class="control-divider"></span><label class="speed-control">Speed <select id="speed" aria-label="Simulation speed"><option value="1">1×</option><option value="2">2×</option><option value="5">5×</option></select></label></div><p class="event-text" id="event">The fly is exploring. Its scent memory starts at zero.</p><label class="learning-toggle"><input type="checkbox" id="learning" checked><span class="switch"></span> Learning on</label></section>

  <section class="experiment-section" aria-label="Learning experiment"><div class="experiment-intro"><h2>Teach a scent.<br> Change a mind.</h2><p>Pair a scent with a reward. Then test the memory, or change the rules.</p><button class="text-button" id="guide">A 60-second walkthrough ${icon('arrow-up-right')}</button></div>
    <div class="conditioning"><div class="section-line"><h3>Reward association</h3>${icon('flask-conical')}</div><p>The chosen scent predicts food.<br>The other predicts an unpleasant taste.</p><div class="reward-selector" role="group" aria-label="Rewarded scent"><button id="reward-a" class="selected" aria-pressed="true"><span class="odor-a">A</span> Scent A ${icon('check')}</button><button id="reward-b" aria-pressed="false"><span class="odor-b">B</span> Scent B ${icon('check')}</button></div><button class="primary-button" id="condition">${icon('leaf')} Pair scent + reward <span>20 trials</span></button><p class="microcopy">Controlled scent exposures. Real weight updates.</p><div class="secondary-actions"><button id="swap">${icon('arrow-left-right')} Swap locations</button><button id="reset-memory">${icon('rotate-ccw')} Reset memory</button></div><div class="food-actions"><span id="food-remaining">12 portions in the arena</span><button id="refill">Refill dishes</button></div><div class="move-actions"><span>Reposition a source</span><button id="move-a">A ${icon('move-up-right')}</button><button id="move-b">B ${icon('move-up-right')}</button></div></div>
    <div class="record"><div class="section-line"><h3>The learning record</h3><span id="trial-count">0 trials</span></div><div class="chart-legend"><span><i class="a"></i> Scent A</span><span><i class="b"></i> Scent B</span><span>Learned value</span></div><canvas id="history" aria-label="Learned scent values over conditioning trials" role="img"></canvas><div class="probe"><div><strong id="probe-title">Does the preference transfer?</strong><p id="probe-detail">Probe new scent concentrations with learning frozen.</p></div><button id="evaluate">Test memory ${icon('arrow-up-right')}</button></div><div id="evaluation" hidden></div></div>
  </section>
  <footer><span>Built for curiosity. Grounded in what the model actually does.</span><span>Browser simulation · artificial associative circuit · kinematic body</span></footer>
</main>
<div class="toast" role="status" aria-live="polite" id="toast"></div>
<dialog id="info-dialog"><button class="icon-button close-dialog" aria-label="Close explanation">${icon('x')}</button><div id="dialog-body"></div></dialog>
`;
const icons={Play,Pause,RotateCcw,Scan,Orbit,Eye,EyeOff,ArrowLeftRight,ArrowUpRight,FlaskConical,MoveUpRight,Info,X,ChevronRight,Wind,Crosshair,Leaf,Check,Volume2};
function refreshIcons(){createIcons({icons,attrs:{'stroke-width':1.6}});}
refreshIcons();
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
const lab=createLab(42);
let world:FlyWorld|null=null;
try{world=new FlyWorld($('world'));}catch(error){$('webgl-failure').hidden=false;console.error('WebGL initialization failed',error);}
const inspector=new BrainInspector($<HTMLCanvasElement>('brain'),$('neuron-detail'));
let running=!matchMedia('(prefers-reduced-motion: reduce)').matches,speed=1,showPlumes=false,conditioning=false;
let last=performance.now(),accumulator=0,lastUI=0,toastTimer=0;
const signed=(v:number)=>(v>=0?'+':'')+v.toFixed(2);
function notify(message:string){$('toast').textContent=message;$('toast').classList.add('visible');clearTimeout(toastTimer);toastTimer=window.setTimeout(()=>$('toast').classList.remove('visible'),4300);}
function playback(){ $('play').innerHTML=`${icon(running?'pause':'play')}<span>${running?'Pause':'Resume'}</span>`;$('run-state').textContent=running?'Exploring':'Paused';document.querySelector('.status-dot')?.classList.toggle('paused',!running);refreshIcons();}
playback();
function update(s:Snapshot){
  $('meals').textContent=`${s.meals??0} ${(s.meals??0)===1?'bite':'bites'}`;
  $('food-remaining').textContent=`${s.sources.reduce((sum,p)=>sum+(p.foodPortions??6),0)} portions in the arena`;
  $('time').textContent=`${String(Math.floor(s.time/60)).padStart(2,'0')}:${String(Math.floor(s.time%60)).padStart(2,'0')}`;
  inspector.drawScope($('live-scope'),s);drawHistory($('history'),s);
  for(let i=0;i<2;i++){
    const key=i?'b':'a';
    for(const side of ['left','right'] as const){const id=`sensor-${key}${side[0]}`;$(id).style.width=`${Math.min(100,s.sensors[side][i]*100)}%`;}
    $(`sensor-${key}`).textContent=`${s.sensors.left[i].toFixed(2)} / ${s.sensors.right[i].toFixed(2)}`;
    const weight=s.brain.weights[i];$(`weight-${key}`).style.width=`${Math.abs(weight)*50}%`;$(`weight-${key}`).style.left=`${weight>=0?50:50+weight*50}%`;
    $(`weight-${key}-value`).textContent=signed(weight);
  }
  $('prediction').textContent=signed(s.brain.prediction);$('error').textContent=signed(s.brain.error);
  $('memory-state').textContent=s.trial?'EXPERIENCED':'UNTRAINED';$('trial-count').textContent=`${s.trial} trials`;
  $('event').textContent=conditioning?'Controlled scent conditioning · arena movement paused':s.lastEvent||'The fly is exploring. Its scent memory starts at zero.';
  $('condition').toggleAttribute('disabled',!s.learning||conditioning);
  for(const id of ['reward-a','reward-b','reset-memory','evaluate']) $(id).toggleAttribute('disabled',conditioning);
  ($('learning') as HTMLInputElement).checked=s.learning;
  for(const odor of ['A','B'] as const){const b=$(`reward-${odor.toLowerCase()}`);b.classList.toggle('selected',s.rewardOdor===odor);b.setAttribute('aria-pressed',String(s.rewardOdor===odor));}
}
function loop(now:number){
  const elapsed=Math.min((now-last)/1000,.1);last=now;
  if(running&&!conditioning){accumulator+=elapsed*speed;let steps=0;while(accumulator>=1/60&&steps<35){lab.step(1/60);accumulator-=1/60;steps++;}}
  const s=lab.snapshot();world?.update(s,now/1000);inspector.draw(s);
  $('circuit-clock').textContent=conditioning?`Exposure ${s.trial}`:`t ${s.time.toFixed(2)} s`;
  const circuitStatus=$('circuit-status');const label=conditioning?'CONDITIONING':running?'LIVE':'PAUSED';
  if(circuitStatus.dataset.mode!==label){circuitStatus.innerHTML=`<span></span> ${label}`;circuitStatus.dataset.mode=label;circuitStatus.classList.toggle('paused',!running&&!conditioning);}
  if(conditioning) $('run-state').textContent='Conditioning'; else $('run-state').textContent=!running?'Paused':s.behavior==='feeding'?'Feeding':s.behavior==='tasting'?'Tasting':'Exploring';
  if(now-lastUI>100){update(s);lastUI=now;}
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
$('play').onclick=()=>{running=!running;playback();};
$('speed').onchange=e=>speed=Number((e.target as HTMLSelectElement).value);
$('reset-position').onclick=()=>{lab.resetPosition();world?.clearTrail();notify('Fly returned to the start. Learned memory is preserved.');};
$('learning').onchange=e=>{const enabled=(e.target as HTMLInputElement).checked;lab.setLearning(enabled);const label=document.querySelector('.learning-toggle')!;label.lastChild!.textContent=enabled?' Learning on':' Learning frozen';notify(enabled?'Learning resumed. New rewards can change scent values.':'Memory frozen. The fly can still sense and move.');update(lab.snapshot());};
$('trace').onchange=e=>world?.setTrace((e.target as HTMLInputElement).checked);
function cameraMode(mode:string){document.querySelectorAll('.camera-controls button').forEach(b=>b.classList.toggle('active',b.id===mode));}
$('overview').onclick=()=>{world?.overview();cameraMode('overview');};
$('follow').onclick=()=>{world?.follow();cameraMode('follow');};
$('top-view').onclick=()=>{world?.topView();cameraMode('top-view');};
$('plumes').onclick=()=>{showPlumes=!showPlumes;world?.setPlumes(showPlumes);$('plumes').setAttribute('aria-pressed',String(showPlumes));$('plumes').innerHTML=`${icon(showPlumes?'eye-off':'eye')} ${showPlumes?'Hide scent':'Reveal scent'}`;$('observer-label').textContent=showPlumes?'Illustrative overlay · for human eyes only':'Scent is invisible to the fly.';refreshIcons();};
$('full-world').onclick=async()=>{const panel=document.querySelector('.world-panel') as HTMLElement;try{if(document.fullscreenElement)await document.exitFullscreen();else await panel.requestFullscreen();}catch{notify('Fullscreen is unavailable in this browser.');}};
function invalidateProbe(){ $('evaluation').hidden=true; }
for(const odor of ['A','B'] as const)$(`reward-${odor.toLowerCase()}`).onclick=()=>{lab.setRewardOdor(odor);invalidateProbe();notify(`Scent ${odor} now predicts food. Existing memory is unchanged—train again to reverse it.`);update(lab.snapshot());};
$('condition').onclick=()=>{
  if(conditioning||!lab.snapshot().learning)return;conditioning=true;invalidateProbe();let trial=0;
  $('condition').innerHTML=`${icon('leaf')} Conditioning… <span>0 / 20</span>`;refreshIcons();
  const timer=setInterval(()=>{
    if(!lab.snapshot().learning){clearInterval(timer);finish();return;}
    lab.condition(1);trial+=1;$('condition').querySelector('span')!.textContent=`${trial} / 20`;update(lab.snapshot());
    if(trial>=20){clearInterval(timer);finish();notify('20 scent–reward pairings complete. Test memory or reverse the reward.');}
  },70);
  function finish(){conditioning=false;$('condition').innerHTML=`${icon('leaf')} Pair scent + reward <span>20 trials</span>`;refreshIcons();update(lab.snapshot());}
};
$('refill').onclick=()=>{if(typeof lab.refillFood==='function'){lab.refillFood();notify('Dishes refilled. Learned memory is unchanged.');update(lab.snapshot());}};
$('swap').onclick=()=>{lab.swapSources();world?.clearTrail();notify('Sources swapped. The controller still receives scent concentrations only.');};
$('reset-memory').onclick=()=>{lab.resetMemory();invalidateProbe();notify('Learned weights reset to zero. The world and reward rule stay the same.');update(lab.snapshot());};
for(const odor of ['A','B'] as const)$(`move-${odor.toLowerCase()}`).onclick=()=>{if(!world){notify('Moving sources requires WebGL. Try Swap locations instead.');return;}world.placeSource(odor);$('world-hint').textContent=`Click inside the arena to place scent ${odor} · Esc to cancel`;notify(`Click the ground to move scent ${odor}.`);};
if(world)world.onPlace=(id,x,z)=>{lab.moveSource(id,x,z);$('world-hint').textContent='Drag to orbit · scroll to explore';notify(`Scent ${id} moved. No location data is sent to the controller.`);};
window.addEventListener('keydown',e=>{if(e.key==='Escape'){world?.placeSource(null);$('world-hint').textContent='Drag to orbit · scroll to explore';}if(e.code==='Space'&&e.target===document.body){e.preventDefault();running=!running;playback();}});
$('evaluate').onclick=()=>{
  const r=lab.evaluate();$('evaluation').hidden=false;$('evaluation').innerHTML=`<div class="test-scores"><span>Memory at test <strong>${Math.round(r.trainedSuccess*100)}%</strong></span><span>Untrained control <strong>${Math.round(r.baselineSuccess*100)}%</strong></span></div><p>${r.trials} scent-choice probes · ${r.seeds} seeds · tested at trial ${lab.snapshot().trial}</p><p class="evaluation-description"></p>`;
  $('evaluation').querySelector('.evaluation-description')!.textContent=r.description;
  notify('Memory tested on new scent concentrations. This is a choice probe, not a navigation benchmark.');
};
const explain=`<h2>From scent to a decision.</h2><p>The world calculates a continuous concentration field for each scent. The fly samples each field at its left and right antenna. Those four numbers are its sensory input.</p><div class="flow-explainer"><span>Scent</span><b>→</b><span>Antennae</span><b>→</b><span>Circuit</span><b>→</b><span>Movement</span></div><h3>Where the learning happens</h3><p>At a food source, the fly stops, takes one portion and extends its proboscis. Bitter sources are tasted and rejected; empty dishes give zero reward. A reward is compared with the circuit’s prediction. The difference updates the association between that scent and its value. The same update runs during controlled conditioning trials.</p><p><strong>Learning rule:</strong> change in weight = learning rate × prediction error × scent activity.</p><h3>What this prototype represents</h3><p>A small artificial associative circuit and a simplified moving body. Moving dots illustrate signal flow; their size and visibility follow the actual model activity. They are not measured biological spikes. The 12 intermediate units are fixed sensory features; two aggregate scent features feed the learned value weights. Walking uses a fixed scent-following controller. The circuit diagram is a functional schematic, not anatomical wiring.</p><p>This version does not run the FlyWire connectome, MuJoCo physics or a Python backend. Its model interface is the integration point for those research components.</p><h3>Why the sources look the same</h3><p>The controller receives no colours, labels or positions. The optional scent overlay is an illustration for the audience and has no effect on sensing or learning.</p><a href="https://github.com/philshiu/Drosophila_brain_model" target="_blank" rel="noreferrer">Explore the original connectome model ↗</a>`;
function showDialog(html:string){$('dialog-body').innerHTML=html;$<HTMLDialogElement>('info-dialog').showModal();}
$('about').onclick=$('model-info').onclick=()=>showDialog(explain);
$('guide').onclick=()=>showDialog(`<h2>Teach it. Then challenge it.</h2><ol class="walkthrough"><li><strong>Observe the untrained fly.</strong><p>Both scent values begin at zero. Reveal the scent field to see what the antennae sample.</p></li><li><strong>Pair scent A with food.</strong><p>Click “Pair scent + reward”. Watch the learned values change over 20 controlled trials.</p></li><li><strong>Test the memory.</strong><p>“Test memory” compares scent choices against an untrained control using new concentrations. This measures association, not walking skill.</p></li><li><strong>Change the rules.</strong><p>Select scent B, condition again and watch the values reverse. Freeze learning to hold the memory, or reset it to begin again.</p></li></ol><p>Swap source locations to explore how the movement controller follows local scent rather than a memorised map.</p>`);
document.querySelector('.close-dialog')!.addEventListener('click',()=>$<HTMLDialogElement>('info-dialog').close());
$('info-dialog').addEventListener('click',e=>{if(e.target===$('info-dialog'))$<HTMLDialogElement>('info-dialog').close();});
// Read-only inspection hook for browser verification; no hidden policy inputs.
Object.assign(window,{flyLab:{snapshot:()=>lab.snapshot(),evaluate:()=>lab.evaluate()}});

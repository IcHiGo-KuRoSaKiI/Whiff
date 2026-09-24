import type { Snapshot } from './simulation/types';
import { cssColor, themeRevision } from './theme';
type InspectorColors={ink:string;a:string;b:string;c:string;cva:string;green:string;kc:string;approach:string;avoid:string;track:string;glomTrack:string;pnOff:string;kcTrack:string;inactive:string;zero:string;line:string;axis:string;grid:string};
let cachedColors:InspectorColors|null=null,cachedRevision=-1;
function inspectorColors():InspectorColors{
  const revision=themeRevision();if(cachedColors&&revision===cachedRevision)return cachedColors;cachedRevision=revision;
  return cachedColors={ink:cssColor('--inspector-ink'),a:cssColor('--inspector-a'),b:cssColor('--inspector-b'),c:cssColor('--inspector-c'),cva:cssColor('--inspector-cva'),green:cssColor('--inspector-green'),kc:cssColor('--inspector-kc'),approach:cssColor('--approach'),avoid:cssColor('--avoid'),track:cssColor('--inspector-track'),glomTrack:cssColor('--inspector-glom-track'),pnOff:cssColor('--inspector-pn-off'),kcTrack:cssColor('--inspector-kc-track'),inactive:cssColor('--inspector-inactive'),zero:cssColor('--inspector-zero'),line:cssColor('--inspector-line'),axis:cssColor('--inspector-axis'),grid:cssColor('--inspector-grid')};
}
import type { CircuitView } from './simulation/engine';
import { ODOR_A_GLOMERULI, ODOR_B_GLOMERULI, ODOR_C_GLOMERULI } from './simulation/mushroom-body';
type Zone = { x: number; y: number; w: number; h: number; text: () => string };
export class BrainInspector {
  private ctx:CanvasRenderingContext2D;
  private zones:Zone[]=[];
  private trace: [number,number][]=[];
  private lastSample=-1;
  constructor(private canvas:HTMLCanvasElement, private detail:HTMLElement){
    this.ctx=canvas.getContext('2d')!;
    const show=(e:PointerEvent)=>{
      const r=canvas.getBoundingClientRect(),x=(e.clientX-r.left)/r.width*320,y=(e.clientY-r.top)/r.height*230;
      const z=this.zones.find(z=>x>=z.x&&x<=z.x+z.w&&y>=z.y&&y<=z.y+z.h);
      detail.textContent=z?z.text():'Point to or tap any part of the circuit to see what it is.';
    };
    canvas.addEventListener('pointermove',show);canvas.addEventListener('pointerdown',show);
  }
  /** The selected fly's real circuit, live. Every dot is one real neuron (or receptor type). */
  draw(s:Snapshot,circuit?:CircuitView){
    const colors=inspectorColors();
    const dpr=Math.min(devicePixelRatio,2),w=320,h=230;
    if(this.canvas.width!==w*dpr){this.canvas.width=w*dpr;this.canvas.height=h*dpr;}
    const c=this.ctx;c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
    this.zones=[];
    c.font='9px "DM Sans",sans-serif';c.textAlign='left';c.fillStyle=colors.ink;
    const kcCount=circuit?.kc.length??2597,kcLabel=kcCount.toLocaleString('en-US');
    const heads:[number,string][]=[[4,'SMELL'],[46,'53 TYPES'],[92,'139 PN'],[146,`${kcLabel} KC`],[258,'48 MBON']];
    heads.forEach(([x,t])=>c.fillText(t,x,12));
    // Smell: A, B and fly smell (cVA) at each antenna.
    const crowd=s.sensors.crowd??[0,0];
    const sc=s.sensors.c??[0,0];
    const smells:[string,number,number,string][]=[['A',s.sensors.left[0],s.sensors.right[0],colors.a],['B',s.sensors.left[1],s.sensors.right[1],colors.b],['C',sc[0],sc[1],colors.c],['cVA',crowd[0],crowd[1],colors.cva]];
    smells.forEach(([name,l,r,col],i)=>{
      const y=30+i*28;c.fillStyle=colors.ink;c.fillText(name,4,y-4);
      for(const [k,v] of [[0,l],[1,r]] as const){c.fillStyle=colors.track;c.fillRect(4,y+k*8,34,5);c.fillStyle=col;c.fillRect(4,y+k*8,34*Math.min(1,v),5);}
      this.zones.push({x:0,y:y-12,w:42,h:26,text:()=>`${name==='cVA'?'Fly smell (cVA)':'Scent '+name} at left / right antenna: ${l.toFixed(2)} / ${r.toFixed(2)}`});
    });
    if(!circuit){c.fillStyle=colors.ink;c.fillText('Loading the wiring…',120,110);return;}
    // 53 receptor types (glomeruli).
    const gH=118/circuit.glom.length;
    for(let g=0;g<circuit.glom.length;g++){
      const name=circuit.glomeruli[g],v=Math.min(1,circuit.glom[g]);
      const col=ODOR_A_GLOMERULI.includes(name)?colors.a:ODOR_B_GLOMERULI.includes(name)?colors.b:ODOR_C_GLOMERULI.includes(name)?colors.c:name==='DA1'?colors.cva:colors.inactive;
      c.fillStyle=colors.glomTrack;c.fillRect(46,20+g*gH,38,Math.max(1,gH-1));
      c.fillStyle=col;c.globalAlpha=.25+.75*v;c.fillRect(46,20+g*gH,38*v,Math.max(1,gH-1));c.globalAlpha=1;
    }
    this.zones.push({x:44,y:18,w:42,h:122,text:()=>{const on=circuit.glomeruli.filter((_,g)=>circuit.glom[g]>.02);return `Receptor types firing: ${on.length?on.join(', '):'none'}. A, B and C are made-up smells on real channels (C shares three of A's); cVA uses its real one, DA1.`;}});
    // 139 projection neurons, 7 across.
    for(let i=0;i<circuit.pn.length;i++){
      const x=92+(i%7)*6,y=20+Math.floor(i/7)*5.9,v=Math.min(1,circuit.pn[i]);
      c.fillStyle=v>.01?colors.green:colors.pnOff;c.globalAlpha=v>.01?.35+.65*v:1;c.fillRect(x,y,4.6,4.6);c.globalAlpha=1;
    }
    this.zones.push({x:90,y:18,w:44,h:122,text:()=>`${Array.from(circuit.pn).filter(v=>v>.01).length} of 139 projection neurons (the relay cells) active. They carry each smell channel to the mushroom body, the smell-learning center.`});
    // Kenyon cells, 52 across.
    let active=0;
    c.fillStyle=colors.kcTrack;c.fillRect(146,20,104,102);
    for(let k=0;k<circuit.kc.length;k++){
      const v=circuit.kc[k];if(v<=0)continue;active++;
      c.fillStyle=colors.kc;c.globalAlpha=.45+.55*Math.min(1,v*3);c.fillRect(146+(k%52)*2,20+Math.floor(k/52)*2,2,2);
    }
    c.globalAlpha=1;c.fillStyle=colors.ink;c.fillText(`${(active/circuit.kc.length*100).toFixed(1)}% firing`,146,134);
    this.zones.push({x:144,y:18,w:108,h:120,text:()=>`${active} of ${kcLabel} Kenyon cells (the memory cells) firing. Each smell lights a small, sparse set; the single APL neuron keeps it that way. Learning lives in their synapses (connections) onto the output neurons.`});
    // 48 output neurons: approach (PPL1-taught) vs avoid (PAM-taught).
    const peak=Math.max(1e-6,...circuit.mbon);
    let ai=0,vi=0;
    for(let m=0;m<circuit.mbon.length;m++){
      const approach=circuit.mbonSign[m]>0,idx=approach?ai++:vi++,col=approach?colors.approach:colors.avoid;
      const x=approach?262+(idx%3)*9:294+(idx%3)*9,y=24+Math.floor(idx/3)*10.5,v=circuit.mbon[m]/peak;
      c.beginPath();c.arc(x,y,1.6+v*2.4,0,Math.PI*2);c.fillStyle=col;c.globalAlpha=.25+.75*v;c.fill();c.globalAlpha=1;
    }
    c.fillStyle=colors.approach;c.fillText('go',262,128);c.fillStyle=colors.avoid;c.fillText('avoid',292,128);
    this.zones.push({x:256,y:18,w:62,h:116,text:()=>`MBONs are the output neurons, the circuit's verdict. Green ones push toward a smell; red ones push away. Which is which comes from the real wiring: PPL1 dopamine teaches the green ones, and PAM teaches the red ones.`});
    // Value and movement network output.
    c.strokeStyle=colors.line;c.beginPath();c.moveTo(4,146);c.lineTo(316,146);c.stroke();
    c.fillStyle=colors.ink;c.fillText('LEARNED VALUE · L / R',4,160);c.fillText('MOVEMENT NETWORK (artificial)',160,160);
    s.brain.outputs.forEach((v,i)=>{
      const y=168+i*14;c.fillStyle=colors.track;c.fillRect(4,y,140,8);c.fillStyle=colors.zero;c.fillRect(73,y-1,1,10);
      const wv=Math.max(-1,Math.min(1,v))*70;c.fillStyle=v>=0?colors.approach:colors.avoid;c.fillRect(wv>=0?74:74+wv,y,Math.abs(wv),8);
    });
    this.zones.push({x:0,y:150,w:150,h:50,text:()=>`What this smell means to my fly, left / right: ${s.brain.outputs.map(v=>v.toFixed(2)).join(' / ')}. 0 means it has learned nothing yet.`});
    const motor=s.brain.motor,names=['turn','thrust','climb','fly','lunge'];
    names.forEach((n,i)=>{
      const y=164+i*12,v=i===1?motor[i]*2-1:motor[i];
      c.fillStyle=colors.ink;c.fillText(n,160,y+7);c.fillStyle=colors.track;c.fillRect(196,y,118,8);c.fillStyle=colors.zero;c.fillRect(255,y-1,1,10);
      const wv=Math.max(-1,Math.min(1,v))*59;c.fillStyle=colors.green;c.fillRect(wv>=0?255:255+wv,y,Math.abs(wv),8);
    });
    this.zones.push({x:156,y:150,w:164,h:80,text:()=>`A small artificial network (not fly wiring) turns the fly's senses into turn / thrust / climb / fly-or-land / lunge (a lunge fires above 0.5). It learned that from reward only. Right now: ${motor.map(v=>v.toFixed(2)).join(', ')}.`});
    c.fillStyle=colors.ink;c.fillText(`${s.fly.airborne?'flying':'walking'} · ${s.fly.y.toFixed(1)} up`,4,212);
  }
  private packet(x0:number,y0:number,x1:number,y1:number,x2:number,y2:number,x3:number,y3:number,t:number,activity:number,color:string){
    const u=1-t,c=this.ctx;
    const x=u*u*u*x0+3*u*u*t*x1+3*u*t*t*x2+t*t*t*x3;
    const y=u*u*u*y0+3*u*u*t*y1+3*u*t*t*y2+t*t*t*y3;
    c.globalAlpha=.35+Math.sqrt(activity)*.65;c.fillStyle=color;c.beginPath();c.arc(x,y,1.4+Math.sqrt(activity)*1.5,0,Math.PI*2);c.fill();c.globalAlpha=1;
  }
  drawScope(canvas:HTMLCanvasElement,s:Snapshot){
    const colors=inspectorColors();
    const sample=s.time+s.trial*.00001;
    if(sample!==this.lastSample){this.trace.push([(s.sensors.left[0]+s.sensors.right[0])/2,(s.sensors.left[1]+s.sensors.right[1])/2]);if(this.trace.length>140)this.trace.shift();this.lastSample=sample;}
    const c=canvas.getContext('2d')!,dpr=Math.min(devicePixelRatio,2);if(canvas.width!==320*dpr){canvas.width=320*dpr;canvas.height=42*dpr;}
    c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,320,42);c.strokeStyle=colors.line;c.lineWidth=1;c.beginPath();c.moveTo(0,37);c.lineTo(320,37);c.stroke();
    for(let k=0;k<2;k++){c.beginPath();c.strokeStyle=k?colors.b:colors.a;c.lineWidth=1.5;this.trace.forEach((p,i)=>{const x=i/139*320,y=37-Math.min(1,p[k])*33;if(i===0)c.moveTo(x,y);else c.lineTo(x,y);});c.stroke();}
  }
}
export function drawHistory(canvas:HTMLCanvasElement,s:Snapshot){
  const colors=inspectorColors();
  const rect=canvas.getBoundingClientRect(),w=Math.max(250,rect.width),h=120,dpr=Math.min(devicePixelRatio,2);
  if(canvas.width!==Math.round(w*dpr)){canvas.width=Math.round(w*dpr);canvas.height=h*dpr;}
  const c=canvas.getContext('2d')!;c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
  const left=26,right=w-12,top=14,bottom=97;
  c.font='10px "DM Sans",sans-serif';c.fillStyle=colors.axis;c.textAlign='left';
  for(const v of [-1,0,1]) {const y=top+(1-v)/2*(bottom-top);c.fillText(v>0?'+1':String(v),0,y+3);c.strokeStyle=colors.grid;c.lineWidth=1;c.beginPath();c.moveTo(left,y);c.lineTo(right,y);c.stroke();}
  const data=[{trial:0,a:0,b:0,reward:0},...s.history];
  for(const key of ['a','b'] as const){c.strokeStyle=colors[key];c.lineWidth=2;c.beginPath();data.forEach((p,i)=>{
    const x=left+i/Math.max(20,data.length-1)*(right-left),y=top+(1-Math.max(-1,Math.min(1,p[key])))/2*(bottom-top);if(i===0)c.moveTo(x,y);else c.lineTo(x,y);
  });c.stroke();}
  c.fillStyle=colors.axis;c.fillText(s.history.length>119?'Recent trials':'Trial 0',left,115);c.textAlign='right';c.fillText(`${s.trial} trials`,right,115);
}

import type { Snapshot } from './simulation/types';
const colors={ink:'#53634f',a:'#b4822e',b:'#5b8da4',green:'#486c3a'};
export class BrainInspector {
  private ctx:CanvasRenderingContext2D;
  private nodes:{x:number;y:number;v:number;label:string;color:string}[]=[];
  private trace: [number,number][]=[];
  private lastSample=-1;
  constructor(private canvas:HTMLCanvasElement, private detail:HTMLElement){
    this.ctx=canvas.getContext('2d')!;
    canvas.addEventListener('pointermove',e=>{
      const r=canvas.getBoundingClientRect(),x=(e.clientX-r.left)/r.width*320,y=(e.clientY-r.top)/r.height*230;
      const n=this.nodes.find(n=>Math.hypot(n.x-x,n.y-y)<14);
      detail.textContent=n?`${n.label} · ${n.v.toFixed(3)}`:'Hover a circuit unit to inspect its current activity.';
    });
  }
  draw(s:Snapshot){
    const dpr=Math.min(devicePixelRatio,2),w=320,h=230;
    if(this.canvas.width!==w*dpr){this.canvas.width=w*dpr;this.canvas.height=h*dpr;}
    const c=this.ctx;c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
    const sensory=s.brain.sensory,hidden=new Array(12).fill(s.brain.kcActive); // replaced by the real-circuit view
    this.nodes=[];
    const senseNames=['Left antenna · A','Left antenna · B','Right antenna · A','Right antenna · B'];
    const featureNames=['Left A','Left B','Right A','Right B','Total A → learned value','Total B → learned value','A difference (diagnostic)','B difference (diagnostic)','A coincidence (diagnostic)','B coincidence (diagnostic)','Total scent (diagnostic)','A / B contrast (diagnostic)'];
    for(let i=0;i<4;i++)this.nodes.push({x:38,y:56+i*42,v:sensory[i]??0,label:senseNames[i],color:i%2?colors.b:colors.a});
    for(let i=0;i<12;i++){const angle=i/12*Math.PI*2;this.nodes.push({x:159+Math.cos(angle)*42,y:120+Math.sin(angle)*66,v:hidden[i]??0,label:featureNames[i],color:colors.green});}
    for(let i=0;i<2;i++)this.nodes.push({x:281,y:93+i*60,v:s.brain.outputs[i],label:`Scent ${i?'B':'A'} value output`,color:i?colors.b:colors.a});
    // Match computeHidden's actual dependencies; never invent decorative synapses.
    const inputs=[[0],[1],[2],[3],[0,2],[1,3],[0,2],[1,3],[0,2],[1,3],[0,1,2,3],[0,1,2,3]];
    for(let i=0;i<4;i++)for(let j=0;j<12;j++) {
      if(!inputs[j].includes(i))continue; const a=this.nodes[i],b=this.nodes[4+j];
      c.strokeStyle=`rgba(87,112,70,${.13+Math.min(1,Math.abs(a.v*b.v))*.55})`;c.lineWidth=.85;
      c.beginPath();c.moveTo(a.x,a.y);c.bezierCurveTo(85,a.y,110,b.y,b.x,b.y);c.stroke();
      const activity=Math.min(1,Math.abs(a.v));
      if(activity>.003){
        const t=((s.time+s.trial*.13)*.75+i*.21+j*.07)%1;
        this.packet(a.x,a.y,85,a.y,110,b.y,b.x,b.y,t,activity,a.color);
      }
    }
    for(let k=0;k<2;k++){
      const a=this.nodes[8+k],b=this.nodes[16+k];c.strokeStyle=k?'rgba(91,141,164,.65)':'rgba(180,130,46,.65)';
      c.setLineDash(s.brain.weights[k]<0?[3,3]:[]);
      c.lineWidth=.6+Math.abs(s.brain.weights[k])*2;c.beginPath();c.moveTo(a.x,a.y);c.bezierCurveTo(226,a.y,228,b.y,b.x,b.y);c.stroke();c.setLineDash([]);
      if(Math.abs(b.v)>.003)this.packet(a.x,a.y,226,a.y,228,b.y,b.x,b.y,((s.time+s.trial*.13)*.75+k*.5)%1,Math.abs(b.v),b.color);
    }
    this.nodes.forEach(n=>{
      const v=Math.sqrt(Math.min(1,Math.abs(n.v)));c.beginPath();c.arc(n.x,n.y,4+v*4,0,Math.PI*2);c.fillStyle='#f8f8ef';c.fill();c.strokeStyle=n.color;c.lineWidth=1+v;c.stroke();
      c.beginPath();c.arc(n.x,n.y,2+v*2,0,Math.PI*2);c.fillStyle=n.color;c.globalAlpha=.2+v*.8;c.fill();c.globalAlpha=1;
    });
    c.font='10px "DM Sans",sans-serif';c.textAlign='center';c.fillStyle=colors.ink;
    c.fillText('SENSE',38,22);c.fillText('ENCODE',159,22);c.fillText('VALUE',281,22);
    c.font='11px "DM Sans",sans-serif';c.fillText('A',300,97);c.fillText('B',300,157);
  }
  private packet(x0:number,y0:number,x1:number,y1:number,x2:number,y2:number,x3:number,y3:number,t:number,activity:number,color:string){
    const u=1-t,c=this.ctx;
    const x=u*u*u*x0+3*u*u*t*x1+3*u*t*t*x2+t*t*t*x3;
    const y=u*u*u*y0+3*u*u*t*y1+3*u*t*t*y2+t*t*t*y3;
    c.globalAlpha=.35+Math.sqrt(activity)*.65;c.fillStyle=color;c.beginPath();c.arc(x,y,1.4+Math.sqrt(activity)*1.5,0,Math.PI*2);c.fill();c.globalAlpha=1;
  }
  drawScope(canvas:HTMLCanvasElement,s:Snapshot){
    const sample=s.time+s.trial*.00001;
    if(sample!==this.lastSample){this.trace.push([(s.sensors.left[0]+s.sensors.right[0])/2,(s.sensors.left[1]+s.sensors.right[1])/2]);if(this.trace.length>140)this.trace.shift();this.lastSample=sample;}
    const c=canvas.getContext('2d')!,dpr=Math.min(devicePixelRatio,2);if(canvas.width!==320*dpr){canvas.width=320*dpr;canvas.height=42*dpr;}
    c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,320,42);c.strokeStyle='#dce2d2';c.lineWidth=1;c.beginPath();c.moveTo(0,37);c.lineTo(320,37);c.stroke();
    for(let k=0;k<2;k++){c.beginPath();c.strokeStyle=k?colors.b:colors.a;c.lineWidth=1.5;this.trace.forEach((p,i)=>{const x=i/139*320,y=37-Math.min(1,p[k])*33;if(i===0)c.moveTo(x,y);else c.lineTo(x,y);});c.stroke();}
  }
}
export function drawHistory(canvas:HTMLCanvasElement,s:Snapshot){
  const rect=canvas.getBoundingClientRect(),w=Math.max(250,rect.width),h=120,dpr=Math.min(devicePixelRatio,2);
  if(canvas.width!==Math.round(w*dpr)){canvas.width=Math.round(w*dpr);canvas.height=h*dpr;}
  const c=canvas.getContext('2d')!;c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
  const left=26,right=w-12,top=14,bottom=97;
  c.font='10px "DM Sans",sans-serif';c.fillStyle='#6a7565';c.textAlign='left';
  for(const v of [-1,0,1]) {const y=top+(1-v)/2*(bottom-top);c.fillText(v>0?'+1':String(v),0,y+3);c.strokeStyle='#dfe4d7';c.lineWidth=1;c.beginPath();c.moveTo(left,y);c.lineTo(right,y);c.stroke();}
  const data=[{trial:0,a:0,b:0,reward:0},...s.history];
  for(const key of ['a','b'] as const){c.strokeStyle=colors[key];c.lineWidth=2;c.beginPath();data.forEach((p,i)=>{
    const x=left+i/Math.max(20,data.length-1)*(right-left),y=top+(1-p[key])/2*(bottom-top);if(i===0)c.moveTo(x,y);else c.lineTo(x,y);
  });c.stroke();}
  c.fillStyle='#6a7565';c.fillText(s.history.length>119?'Recent trials':'0',left,115);c.textAlign='right';c.fillText(`${s.trial} trials`,right,115);
}

import {LookTracker,quiet,type EyeSignal,type Point,type Reading} from "./look.ts";
import {BeamMotion} from "./beams.ts";
import type {Tracked, VisionSpeech} from "../../../lib/nubo-desk-vision.ts";
import type {DeskMicrophone} from "../../../lib/nubo-desk-microphone.ts";

type Info={look:Reading;faces:number; points:number; fps:number; sync:number|null; evidence:string; reason:string; db:number|null; open:boolean};
export const idle:Info={look:quiet("等待開啟"),faces:0,points:0,fps:0,sync:null,evidence:"待測",reason:"尚未收音",db:null,open:false};
const mint="#78f4ca", ice="#a3dcff", amber="#ffd395";
function clear(canvas:HTMLCanvasElement|null) {
  if(!canvas)return;
  const ctx=canvas.getContext("2d");
  ctx?.clearRect(0,0,canvas.width,canvas.height);
}
function lip(ctx:CanvasRenderingContext2D,points:[number,number][],size:number,grid=false){
  ctx.save();ctx.lineJoin="round";
  for(let loop=0;loop<2;loop++){
    ctx.beginPath();ctx.strokeStyle=loop?ice:mint;ctx.lineWidth=size;
    for(let i=loop*20;i<(loop+1)*20;i++)ctx.lineTo(...points[i]);
    ctx.closePath();ctx.stroke();
  }
  if(grid){
    ctx.strokeStyle="rgba(159,233,239,.37)";ctx.lineWidth=1.2;ctx.beginPath();
    for(let i=0;i<20;i++){
      ctx.moveTo(...points[i]);ctx.lineTo(...points[i+20]);
      ctx.lineTo(...points[(i+1)%20]);
    }
    ctx.stroke();
    ctx.fillStyle="#f0fffe";
    for(const [x,y] of points) {ctx.beginPath();ctx.arc(x,y,3.4,0,Math.PI*2);ctx.fill()}
  }
  ctx.restore();
}

export class Monitor {
  readonly tracker=new LookTracker();
  private readonly motion?:BeamMotion;
  constructor({beams=false}={}){if(beams)this.motion=new BeamMotion()}
  overlay:HTMLCanvasElement|null=null;
  private eyeAt=-Infinity;
  view:HTMLCanvasElement|null=null;
  detail:HTMLCanvasElement|null=null;
  trace:HTMLCanvasElement|null=null;
  private last=0;
  private history:number[]=[];
  private peaks:number[]=[];
  private info={...idle};
  publish:(info:Info)=>void=()=>{};
  toggleEyes(enabled:boolean){
    this.tracker.enabled=enabled;
    this.clearEyes(enabled?"等待入鏡":"已關閉");
  }
  expireEyes(now:number){
    if(this.tracker.enabled && this.eyeAt!==-Infinity && now-this.eyeAt>=500)
      this.clearEyes("等待新畫面");
  }
  private clearEyes(label:string){
    this.motion?.stop();
    this.tracker.reset();this.eyeAt=-Infinity;
    clear(this.overlay);this.info.look=quiet(label);this.publish({...this.info});
  }
  reset(){
    this.clearMic();this.history=[];this.info={...idle};
    clear(this.view);clear(this.detail);this.last=0;
    this.clearEyes(this.tracker.enabled?"等待開啟":"已關閉");
  }
  clearMic(){
    this.peaks=[];clear(this.trace);
    Object.assign(this.info,{db:null,open:false,reason:"尚未收音",sync:null,evidence:"待測"});
    this.publish({...this.info});
  }
  private refresh(now:number) {
    if(now-this.last>90){this.last=now;this.publish({...this.info})}
  }
  watch(mic:DeskMicrophone,s:VisionSpeech){
    mic.onMeter=(wave,rms,open,status)=>{
      const p=this.info;
      p.open=open;p.db=Math.round(20*Math.log10(Math.max(.0001,rms)));
      p.evidence=s.evidence;p.sync=s.sync;
      p.reason=status==="suspended"?"點一下啟用收音":!open&&status==="ready"&&s.reason==="嘴型與聲音吻合"?"確認是否插話":s.reason;
      const canvas=this.trace,ctx=canvas?.getContext("2d");
      if(canvas&&ctx){
        // Draw short peak envelopes. No PCM or video history is retained.
        for(let k=0;k<2;k++){
          let peak=0;
          for(let i=k*wave.length/2;i<(k+1)*wave.length/2;i++)peak=Math.max(peak,Math.abs(wave[i]));
          this.peaks.push(Math.min(1,Math.sqrt(peak*3.4))*(open?1:-1));
        }
        const {width:w,height:h}=canvas,n=Math.floor(w/5);
        this.peaks=this.peaks.slice(-n);ctx.clearRect(0,0,w,h);
        this.peaks.forEach((amp,i)=>{
          ctx.fillStyle=amp>0?mint:"#7395ac";
          const dy=Math.max(1,Math.abs(amp)*(h/2-4));
          ctx.fillRect(w-5*(this.peaks.length-i),h/2-dy,3,2*dy);
        });
      }
      this.refresh(performance.now());
    };
  }
  draw(bitmap:ImageBitmap|HTMLVideoElement,faces:Tracked[],primary:Tracked|null,now:number,eyes?:EyeSignal,captured=now) {
    const canvas=this.view,ctx=canvas?.getContext("2d");
    if(!canvas||!ctx)return;
    const w=canvas.width,h=canvas.height;
    const iw="videoWidth" in bitmap ? bitmap.videoWidth : bitmap.width;
    const ih="videoHeight" in bitmap ? bitmap.videoHeight : bitmap.height;
    if(!iw||!ih)return;
    const scale=Math.min(w/iw,h/ih),dw=iw*scale,dh=ih*scale,x0=(w-dw)/2,y0=(h-dh)/2;
    ctx.clearRect(0,0,w,h);
    ctx.save();ctx.translate(w,0);ctx.scale(-1,1);ctx.drawImage(bitmap,x0,y0,dw,dh);ctx.restore();
    const project=([x,y]:[number,number]):[number,number]=>[x0+(1-x)*dw,y0+y*dh];
    for(const f of faces){
      const [x,y]=project([f.cx+f.width/2,f.cy-f.height/2]);
      ctx.save();ctx.translate(x,y);
      ctx.strokeStyle=primary===f?mint:amber;ctx.lineWidth=4;
      ctx.shadowColor="#102630";ctx.shadowBlur=4;
      for(let k=0;k<4;k++){
        ctx.save();ctx.translate(k&1?dw*f.width:0,k&2?dh*f.height:0);ctx.scale(k&1?-1:1,k&2?-1:1);
        const a=Math.min(28,dw*f.width*.24,dh*f.height*.24);
        ctx.beginPath();ctx.moveTo(0,a);ctx.lineTo(0,0);ctx.lineTo(a,0);ctx.stroke();ctx.restore();
      }
      ctx.restore();
    }
    const points=primary?.mouth?.map(project);
    clear(this.detail);this.info.points=0;
    if(points?.length===40){
      const detail=this.detail, dc=detail?.getContext("2d");
      this.info.points=points.length;
      if(dc&&detail){
        const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
        const x1=Math.min(...xs),x2=Math.max(...xs),y1=Math.min(...ys),y2=Math.max(...ys);
        const W=detail.width,H=detail.height;
        const zoom=Math.min(W*.8/Math.max(1,x2-x1),H*.69/Math.max(1,y2-y1));
        lip(dc,points.map(([x,y])=>[W/2+(x-(x1+x2)/2)*zoom,H/2+(y-(y1+y2)/2)*zoom]),2.4,true);
      }
      ctx.shadowColor="#081f26";ctx.shadowBlur=3;lip(ctx,points,2.1);ctx.shadowBlur=0;
    }
    this.eyeAt=captured;
    const look=this.info.look=this.tracker.observe(captured,faces.length,primary,eyes);
    const layer=this.overlay?.getContext("2d");
    if(this.motion && layer && eyes && (look.vector || look.transition)){
      this.motion.update(layer,eyes.centres.map(project),look,now,captured);
    }else{
      this.motion?.stop();
      clear(this.overlay);
      if(!this.motion && layer && eyes && look.vector)drawLook(layer,eyes.centres.map(project),look);
    }
    this.history.push(now);this.history=this.history.filter(t=>now-t<1000);
    this.info.faces=faces.length;this.info.fps=this.history.length;
    this.refresh(now);
  }
}

// Render on a separate canvas so a stale frame or a switched-off overlay
// cannot leave an old gaze ray on the preview.
function drawLook(ctx:CanvasRenderingContext2D,eyes:Point[],reading:Reading){
  const [a,b]=eyes,[x,y]=reading.vector!;
  const ox=(a[0]+b[0])/2,oy=(a[1]+b[1])/2;
  const colour=reading.label==="正前方"?mint:"#ffcf70";
  ctx.save();ctx.lineWidth=3;ctx.strokeStyle=colour;ctx.fillStyle=colour;
  ctx.shadowColor="#04222c";ctx.shadowBlur=5;
  for(const [cx,cy] of eyes){
    ctx.beginPath();ctx.arc(cx,cy,6,0,Math.PI*2);ctx.stroke();
    ctx.beginPath();ctx.arc(cx,cy,2,0,Math.PI*2);ctx.fill();
  }
  if(reading.label!=="正前方"){
    const k=Math.min(82,155/Math.hypot(x,y));
    const tx=Math.max(17,Math.min(ctx.canvas.width-17,ox+x*k));
    const ty=Math.max(17,Math.min(ctx.canvas.height-17,oy+y*k));
    ctx.beginPath();ctx.moveTo(ox,oy);ctx.lineTo(tx,ty);ctx.stroke();
    ctx.beginPath();ctx.arc(tx,ty,13,0,Math.PI*2);ctx.stroke();
    ctx.beginPath();ctx.arc(tx,ty,4,0,Math.PI*2);ctx.fill();
  }
  ctx.restore();
}

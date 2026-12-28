// Sandbox only. One local model, one enrolment and one uplink per call.
// The capture worklet provides 80 ms mono blocks at 16 kHz.
type Job={crowd:boolean;length:number;kind:"enroll"|"verify";pcm:Float32Array;epoch:number;until:number};
const BLOCK=1280, ENROLL=24, VERIFY=12;
export const threshold=.46;
export class Cam221 {
  private worker?:Worker;
  private tap?:AudioWorkletNode;
  private sink?:GainNode;
  private timer?:ReturnType<typeof setTimeout>;
  private independent:boolean;
  failed=false;
  private stopped=false;
  private ready=false;
  private enrolled=false;
  private pending=false;
  private epoch=0;
  private inflight?:Job;
  private queue:Job[]=[];
  private blocks:Float32Array[]=[];
  private spoken=0;
  private wasGroup=false;
  private lastEye=-Infinity;
  private groupLip=-Infinity;
  private lastLip=-Infinity;
  private lastTick=-Infinity;
  private lastBlock=-Infinity;
  private lastSound=-Infinity;
  private capture=false;
  private accept=false;
  private learn=false;
  private sources=new Set<AudioBufferSourceNode>();
  private next=0;
  private label="";
  private lastSeen=-Infinity;
  private activeSince=0;
  private protectedMode=false;
  private say(s:string){if(s!==this.label){this.label=s;this.report(s);}}
  private ctx:AudioContext;
  private input:MediaStreamAudioSourceNode;
  private dest:MediaStreamAudioDestinationNode;
  private report:(s:string)=>void;
  private relay:boolean;
  private mask:boolean;
  private crowdSample=false;
  private lastTrusted=-Infinity;

  constructor(ctx:AudioContext,input:MediaStreamAudioSourceNode,
    dest:MediaStreamAudioDestinationNode,report:(s:string)=>void,relay=false,mask=false,independent=false){
    this.independent=independent;
    this.mask=mask;
    this.relay=relay;
    this.ctx=ctx;this.input=input;this.dest=dest;this.report=report;
  }
  async start(){
    if(this.stopped||this.worker)return;
    this.say("載入中 · 嘴型或按住說話");
    try{
      const worker=this.worker=new Worker("/ws/voice.js");
      worker.onerror=()=>this.fail();
      worker.onmessageerror=()=>this.fail();
      worker.onmessage=({data})=>this.reply(data);
      this.timer=setTimeout(()=>this.fail(),60000);
      await this.ctx.audioWorklet.addModule("/ws/capture.js");
      if(this.stopped)return;
      const tap=this.tap=new AudioWorkletNode(this.ctx,"desk-capture");
      tap.onprocessorerror=()=>this.fail();
      tap.port.onmessage=({data})=>this.block(data,performance.now());
      this.sink=this.ctx.createGain();this.sink.gain.value=0;
      this.input.connect(tap).connect(this.sink).connect(this.ctx.destination);
      worker.postMessage({kind:"init"});
    }catch{this.fail();}
  }
  get guarded(){return this.protectedMode;}
  get sending(){return this.sources.size>0;}
  private clearBlocks(){
    for(const b of this.blocks)b.fill(0);
    this.blocks=[];this.spoken=0;this.crowdSample=false;
  }
  private cancel(){
    if(this.blocks.length && !this.enrolled && !this.pending)this.say("待建立 · 請單人連續說話");
    this.epoch++;this.clearBlocks();
    for(const j of this.queue)j.pcm.fill(0);
    this.queue=[];
    for(const s of this.sources){try{s.stop();}catch{}s.disconnect();}
    this.sources.clear();this.next=0;
  }
  tick(now:number,visible:boolean,eyes:boolean,group:boolean,lip:boolean,held:boolean,listen:boolean,rms:number){
    if(!this.ready||this.stopped)return;
    if(visible)this.lastSeen=now;
    if(!this.relay && this.accept && group!==this.wasGroup)this.cancel();
    if(this.relay && group && !this.wasGroup && now-this.lastLip<270)this.groupLip=this.lastLip;
    this.wasGroup=group;
    if(!visible || group || !listen)this.lastEye=this.lastLip=-Infinity;
    if(visible && eyes && !group && listen)this.lastEye=now;
    if(!visible || !group || !listen)this.groupLip=-Infinity;
    if(visible && group && lip && listen)this.groupLip=now;
    const tracking=now-this.lastEye<280;
    if(lip && !group && listen)this.lastLip=now;
    if(rms>.008)this.lastSound=now;
    // Use the first pause, with a hard cap for steady background noise.
    if(this.enrolled && !this.protectedMode && !held &&
        (now-this.lastSound>160 || !listen || now-this.activeSince>3000)){
      this.protectedMode=true;this.say(this.mask?"聲紋已建立 · 等待比對":"已建立 · 等待比對");
    }
    const fresh=now-this.lastTick<=180;
    this.lastTick=now;
    const safe=visible && listen && !document.hidden && this.ctx.state==="running";
    const learn=!this.enrolled && safe && !group && (this.mask
      ? (held || (tracking && now-this.lastLip<320) || lip)
      : tracking && (held || now-this.lastLip<320));
    if(learn)this.lastTrusted=now;
    // Accumulate short trusted phrases from one uninterrupted visual track.
    // Never fill gaps with untrusted microphone samples.
    const retain=this.mask && safe && !group && !this.pending && !this.enrolled && now-this.lastTrusted<3500;
    if(this.mask && !this.enrolled && !this.pending && this.blocks.length && !retain)this.cancel();
    const linked=this.mask && this.guarded && visible ? true : group ? now-this.groupLip<310 : tracking || now-this.lastLip<310;
    // Admission and draining are separate. Losing lip sync stops new audio,
    // without destroying a verified syllable already travelling to the AI.
    const accept=safe && !held && this.guarded && (linked || (this.relay && group));
    this.capture=linked;
    if(!fresh || (this.accept && !accept) || (!retain && this.learn && !learn && !this.pending && !this.enrolled)){
      this.cancel();
    }
    this.learn=learn;this.accept=accept;
    if(!visible && now-this.lastSeen>(this.relay?2200:1200) && (this.enrolled||this.pending)){
      this.protectedMode=true;this.stop();this.say("追蹤中斷 · 已清除，請按住說話");
    }
  }
  private block(b:Float32Array,t:number){
    if(!this.ready||this.stopped || t-this.lastTick>130 || b.length!==BLOCK || document.hidden)return;
    if(t-this.lastBlock>200)this.clearBlocks();
    this.lastBlock=t;
    const training=!this.enrolled && !this.pending && this.learn;
    if(!training && !this.accept)return;
    if(!this.mask && this.relay && this.wasGroup && !this.blocks.length && t-this.groupLip>65)return;
    if(this.relay && !training && !this.capture){
      if(!this.blocks.length)return;
      b.fill(0);
    }
    const loud=b.reduce((n,x)=>n+x*x,0)>BLOCK*.008**2;
    if(!loud && !this.blocks.length)return;
    this.crowdSample ||= this.wasGroup;
    this.blocks.push(b);if(loud)this.spoken++;
    const n=training?ENROLL:VERIFY;
    if(training && this.blocks.length%6===0)this.say("建立中 "+Math.round(100*this.blocks.length/n)+"%");
    if(this.blocks.length<n){
      if(training || this.spoken<2 || this.blocks.length<5 || this.blocks.slice(-3).some(x=>x.some(y=>Math.abs(y)>.015)))return;
      // A short last phrase uses silence padding for inference only.
    }
    if(this.spoken<(training?11:2)){
      this.clearBlocks();if(training)this.say("待建立 · 請連續說話");return;
    }
    const pcm=new Float32Array(n*BLOCK);
    const crowd=this.crowdSample;
    const length=this.blocks.length*BLOCK;
    this.blocks.forEach((x,i)=>pcm.set(x,i*BLOCK));
    this.clearBlocks();
    if(training){this.pending=true;this.say("建立聲紋中");}
    if(this.queue.length>=1){if(this.independent){this.fail();return;}this.cancel();this.say("推論過慢 · 請按住說話");return;}
    this.queue.push({crowd,length,kind:training?"enroll":"verify",pcm,epoch:this.epoch,until:t+1900});
    this.pump();
  }
  private pump(){
    if(this.stopped||this.inflight||!this.queue.length)return;
    const job=this.inflight=this.queue.shift()!;
    this.timer=setTimeout(()=>this.fail(),5000);
    try{this.worker!.postMessage({kind:job.kind,pcm:job.pcm});}catch{this.fail();}
  }
  private reply(d:{kind:string;score:number;ms:number}){
    if(this.stopped)return;
    clearTimeout(this.timer);
    if(d.kind==="ready" && !this.ready){
      this.ready=true;this.say(this.mask?"待建立 · 單人說話，遮嘴請先按住說話":"待建立 · 單人說話約 3 秒");return;
    }
    const job=this.inflight;
    if(!job || d.kind!==job.kind || !Number.isFinite(d.score) || Math.abs(d.score)>1.001)return this.fail();
    const t=performance.now();
    if(job.kind==="enroll"){
      if(job.epoch!==this.epoch || t-this.lastSeen>400 || document.hidden)return this.fail();
      this.pending=false;this.enrolled=true;this.activeSince=t;this.say("已建立 · 停頓後開始比對");
    }else if(this.accept && job.epoch===this.epoch && t-this.lastTick<130 && !document.hidden &&
      t<=job.until && this.ctx.state==="running"){
      const min=this.mask && (job.crowd || this.wasGroup) ? .55 : threshold;
      const ok=d.score>=min;
      this.say((ok?"通過 ":"攔截 ")+d.score.toFixed(2)+" · "+Math.round(d.ms)+" ms");
      if(ok){
        try{
          const buffer=this.ctx.createBuffer(1,job.length,16000);
          buffer.getChannelData(0).set(job.pcm.subarray(0,job.length));
          const source=this.ctx.createBufferSource();
          source.buffer=buffer;
          // Destination is the existing gated WebRTC stream, never the speakers.
          source.connect(this.dest);
          const at=Math.max(this.ctx.currentTime+.008,this.next);
          this.next=at+buffer.duration;
          this.sources.add(source);
          source.onended=()=>{source.disconnect();this.sources.delete(source);};
          source.start(at);
        }catch{return this.fail();}
      }
    }else if(job.epoch===this.epoch)this.say("已略過過期片段 · 可按住說話");
    job.pcm.fill(0);this.inflight=undefined;this.pump();
  }
  private fail(){
    if(this.stopped)return;
    this.failed=true;
    if(this.enrolled)this.protectedMode=true;
    this.stop();this.say(this.guarded?"失效 · 僅按住說話":"未啟用 · 嘴型或按住說話");
  }
  stop(){
    if(this.stopped)return;
    this.stopped=true;clearTimeout(this.timer);this.cancel();
    this.inflight?.pcm.fill(0);this.inflight=undefined;
    this.worker?.terminate();this.worker=undefined;
    if(this.tap){this.tap.port.close();this.tap.disconnect();try{this.input.disconnect(this.tap);}catch{}}
    this.sink?.disconnect();
  }
}

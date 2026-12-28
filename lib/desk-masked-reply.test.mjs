import {test} from "node:test";
import assert from "node:assert/strict";
import {Cam221} from "./desk-cam221.ts";
import {DeskMicrophone} from "./nubo-desk-microphone.ts";
import {LockedVision} from "./desk-vision22.ts";
globalThis.document={hidden:false};
let time=1000,level=0;
Object.defineProperty(globalThis,"performance",{value:{now:()=>time}});
const node=()=>({connect:n=>n,disconnect(){},gain:{setTargetAtTime(){},cancelScheduledValues(){}},port:{close(){}}});
let worker,requests,outputs,stops,tap;
globalThis.Worker=class {
  constructor(url){assert.equal(url,"/ws/voice.js");worker=this;}
  postMessage(msg){requests.push(msg.kind);}
  terminate(){this.closed=true;}
};
globalThis.AudioWorkletNode=class{constructor(){return tap=node();}};
globalThis.AudioContext=class{
  state="running";currentTime=1;sampleRate=48000;
  audioWorklet={addModule:async url=>assert.equal(url,"/ws/capture.js")};
  createMediaStreamSource=node;createDelay=()=>({...node(),delayTime:{}});createGain=node;
  createAnalyser=()=>({...node(),getFloatTimeDomainData(wave){wave.fill(level)}});
  createMediaStreamDestination=()=>({...node(),stream:{getTracks:()=>[]}});
  createBuffer=(_,n)=>({duration:n/16000,getChannelData:()=>new Float32Array(n)});
  createBufferSource=()=>({...node(),start(){outputs++},stop(){stops++}});
  async resume(){} async close(){}
};
let tick;globalThis.window={setInterval:fn=>{tick=fn;return 1},clearInterval(){}};
const answer=(kind,score=1)=>worker.onmessage({data:{kind,score,ms:50}});
function feed(c,n,opts={}){
  for(let i=0;i<n;i++){
    time+=80;
    c.tick(time,opts.visible??true,opts.eyes??true,opts.group??false,opts.lip??false,opts.held??false,opts.listen??true,.03);
    tap.port.onmessage({data:new Float32Array(1280).fill(.03)});
  }
}
async function setup(relay=false,mask=false){
  requests=[];outputs=stops=0;worker=undefined;
  const c=new Cam221(new AudioContext(),node(),node(),()=>{},relay,mask);
  await c.start();answer("ready");return c;
}
async function trained(relay=false,mask=false){
  const c=await setup(relay,mask);
  feed(c,24,{lip:true});assert.deepEqual(requests,["init","enroll"]);
  answer("enroll");
  for(let i=0;i<4;i++)c.tick(time+=60,true,true,false,false,false,true,0);
  assert.ok(c.guarded);return c;
}
test("full microphone graph switches to masked verified route",async()=>{
 outputs=0;requests=[];stops=0;
 const s=new LockedVision([],"normal");
 const m=new DeskMicrophone(s,()=>{},true);
 let confirmed=0;m.replyFix=m.relay=m.mask=true;m.floor={sample:(pass,voice)=>{if(pass&&voice)confirmed++;return true},close(){}};m.camReport=()=>{};
 s.sample=()=>"passing";s.voiceNow=()=>true;s.evidence="高";s.eyeFresh=()=>true;
 m.attach({});m.beginCam();await Promise.resolve();answer("ready");
 function run(n){for(let i=0;i<n;i++){time+=80;tick();tap.port.onmessage({data:new Float32Array(1280).fill(.025)});}}
 run(24);answer("enroll");
 s.sample=()=>"unavailable";s.voiceNow=()=>false;s.eyeFresh=()=>false;
 Object.defineProperty(s,"grouped",{get:()=>true});
 run(12);assert.equal(requests.at(-1),"verify");answer("verify",.23);assert.equal(outputs,0);confirmed=0;
 run(12);answer("verify",.65);assert.equal(outputs,1);tick();assert.ok(confirmed>0);assert.match(m.signals(time),/聲紋放行/);m.stop();
});
function simulate(assist,volume,motion,guarded,group=false){
 const face={cx:.4,cy:.5,width:.25,height:.32};
 const s=new LockedVision([face],"normal");
 const m=new DeskMicrophone(s,()=>{},true);
 m.assist=assist;m.replyFix=m.relay=m.mask=true;m.camReport=()=>{};
 let passed=0;
 m.onMeter=(_,rms,open)=>{if(open)passed++};
 m.attach({});level=volume;
 if(guarded)m.cam={guarded:true,sending:false,tick(){},stop(){}};
 for(let i=0;i<12;i++){
   time+=80;
   const gap=motion&&i%2?.1:.04;
   const a={...face,gap,profile:Array(5).fill(gap)};
   s.observe(group?[a,{...face,cx:.82}]:[a],time,time);
   s.eyes(true,time);m.visual(true,true,time);tick();
 }
 const lamps=m.lamps(time);
 assert.deepEqual(m.lamps(time+501),[false,false,false]);
 m.stop();level=0;return {passed,lamps};
}
test("225 solo lip route stays open after enrollment without waiting for a speaker score",()=>{
 assert.equal(simulate(false,.025,true,true).passed,0);
 const result=simulate(true,.025,true,true);
 assert.ok(result.passed>0);assert.deepEqual(result.lamps,[true,true,true]);
 assert.equal(simulate(true,.025,true,true,true).passed,0);
});
test("225 softer synchronized onset passes, still lips and silence stay closed",()=>{
 assert.equal(simulate(false,.0053,true,false).passed,0);
 assert.ok(simulate(true,.0053,true,false).passed>0);
 assert.equal(simulate(true,.0053,false,false).passed,0);
 assert.equal(simulate(true,0,true,false).passed,0);
});
test("226 worker error leaves continuous face/eye/mouth frames and solo speech intact",async()=>{
 const a={cx:.4,cy:.5,width:.25,height:.32};
 const s=new LockedVision([a],"normal"),m=new DeskMicrophone(s,()=>{},true);
 m.independent=m.assist=m.relay=m.replyFix=m.mask=true;m.camReport=()=>{};requests=[];
 let passed=false;m.onMeter=(_,rms,open)=>{passed=open};
 m.attach({});m.beginCam();await Promise.resolve();answer("ready");level=.03;
 for(let i=0;i<24;i++){time+=80;if(i===10)worker.onerror();
 const gap=i%2?.1:.04;const {guest}=m.observePair([{...a,gap,profile:Array(5).fill(gap)}],time,time);
 s.eyes(!!guest,time);m.tracking.observe(guest,!!guest,time,time);tick();
 assert.deepEqual(m.lamps(time),[true,true,true]);}
 assert.equal(m.cam,undefined);assert.equal(passed,true);assert.ok(m.relay);
 m.stop();assert.deepEqual(m.lamps(time),[false,false,false]);level=0;
});
test("226 lights operate with no voice model and no audio even during a blink or occlusion",()=>{
 const m=new DeskMicrophone(new LockedVision([],"normal"),()=>{});
 m.independent=true;
 const a={cx:.4,cy:.5,width:.25,height:.32},face={...a,gap:0,profile:Array(5).fill(.01)};
 const check=(f,e,t,expect)=>{m.tracking.observe(f,e,t,t);assert.deepEqual(m.lamps(t),expect)};
 check(a,false,100,[true,false,false]);check(a,true,200,[true,true,false]);
 check(face,true,300,[true,true,true]);check(face,false,400,[true,true,true]);
 check(face,false,500,[true,false,true]);check(a,true,700,[true,true,false]);
 check(null,false,720,[false,false,false]);
});
test("226 slow valid frames, stale frames, immediate lock loss and expiry",()=>{
 const m=new DeskMicrophone(new LockedVision([],"normal"),()=>{});m.independent=true;
 const face={cx:.4,cy:.5,width:.25,height:.32,gap:.04,profile:Array(5).fill(.04)};
 m.tracking.observe(face,true,100,590);assert.deepEqual(m.lamps(710),[true,true,true]);
 m.tracking.observe(face,true,200,740);assert.deepEqual(m.lamps(755),[false,false,false]);
 m.tracking.observe(face,true,800,810);m.tracking.observe(null,false,870,880);
 assert.deepEqual(m.lamps(880),[false,false,false]);
});
test("226 silence with a tracked mouth does not open the microphone",()=>{
 const a={cx:.4,cy:.5,width:.25,height:.32,gap:.05,profile:Array(5).fill(.05)};
 const s=new LockedVision([a],"normal"),m=new DeskMicrophone(s,()=>{},true);
 m.independent=m.assist=m.mask=m.relay=true;m.camReport=()=>{};level=0;
 m.onMeter=(_,rms,open)=>{if(open)passed++};let passed=0;m.attach({});
 for(let i=0;i<12;i++){time+=80;const {guest}=m.observePair([a],time,time);
 m.tracking.observe(guest,true,time,time);s.eyes(true,time);tick()}
 assert.equal(passed,0);assert.deepEqual(m.lamps(time),[true,true,true]);m.stop();
});

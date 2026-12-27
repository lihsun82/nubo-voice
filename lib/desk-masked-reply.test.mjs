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

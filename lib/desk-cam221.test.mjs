import {test} from "node:test";
import assert from "node:assert/strict";
import {Cam221} from "./desk-cam221.ts";
import {DeskMicrophone} from "./nubo-desk-microphone.ts";
import {LockedVision} from "./desk-vision22.ts";
globalThis.document={hidden:false};
let time=1000;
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
  createAnalyser=()=>({...node(),getFloatTimeDomainData(){}});
  createMediaStreamDestination=()=>({...node(),stream:{getTracks:()=>[]}});
  createBuffer=(_,n)=>({duration:n/16000,getChannelData:()=>new Float32Array(n)});
  createBufferSource=()=>({...node(),start(){outputs++},stop(){stops++}});
  async resume(){} async close(){}
};
let tick;
globalThis.window={setInterval:fn=>{tick=fn;return 1},clearInterval(){}};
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
test("no CAM worker on attach or control; starts once after greeting",async()=>{
  for(const enabled of [false,true]){
    worker=undefined;requests=[];
    const mic=new DeskMicrophone(new LockedVision([],"normal"),()=>{},true);
    if(enabled)mic.camReport=()=>{};
    mic.attach({});assert.equal(worker,undefined);
    mic.beginCam();mic.beginCam();await Promise.resolve();
    assert.deepEqual(requests,enabled?["init"]:[]);
    mic.stop();
  }
});
test("masked eyes alone cannot enrol, explicit hold can",async()=>{
 const c=await setup();feed(c,30);assert.deepEqual(requests,["init"]);
 feed(c,24,{held:true});assert.equal(requests[1],"enroll");c.stop();
});
test("no enrolment during playback or crowds",async()=>{
 const c=await setup();feed(c,28,{lip:true,group:true});feed(c,30,{lip:true,listen:false});
 assert.deepEqual(requests,["init"]);c.stop();
});
test("masked verified frames only after score, reject mismatch",async()=>{
 const c=await trained();feed(c,12);assert.equal(requests.at(-1),"verify");assert.equal(outputs,0);
 answer("verify",.2);assert.equal(outputs,0);feed(c,12);answer("verify",.64);
 assert.equal(outputs,1);feed(c,1,{visible:false});assert.equal(stops,1);c.stop();assert.ok(worker.closed);
});
test("pending verification cannot pass after guest loss, crowd, playback or hold",async()=>{
 for(const opt of [{visible:false},{group:true},{listen:false},{held:true}]){
   const c=await trained();feed(c,12);feed(c,1,opt);answer("verify",.9);assert.equal(outputs,0);c.stop();
 }
});
test("bad inference or late reply cannot unguard the microphone",async()=>{
 const c=await trained();feed(c,12);answer("verify",NaN);assert.ok(c.guarded);assert.ok(worker.closed);assert.equal(outputs,0);
 const d=await trained();feed(d,12);d.stop();answer("verify",1);assert.equal(outputs,0);
});

const person=(cx,gap=.02)=>({cx,cy:.47,width:.24,height:.3,gap,profile:Array(5).fill(gap)});
const first=person(.36), next=person(.72);
function pair(){
 const m=new DeskMicrophone(new LockedVision([first],"normal"),()=>{},true);
 m.relay=true;
 return m;
}
const frame=(m,faces)=>m.observePair(faces,time+=90,time);
test("peer enters mid-word and lip pause does not stop verified output",async()=>{
 const c=await trained(true);
 feed(c,7,{lip:true});feed(c,5,{group:true,lip:true});
 assert.equal(requests.at(-1),"verify");feed(c,5,{group:true});answer("verify",.72);
 assert.equal(outputs,1);feed(c,12,{group:true});assert.equal(stops,0);
 assert.deepEqual(requests,["init","enroll","verify"]);c.stop();
});
test("only the neighbour talking cannot pass; a mismatch is dropped",async()=>{
 const c=await trained(true);
 feed(c,16,{group:true});assert.equal(requests.length,2);
 feed(c,12,{group:true,lip:true});answer("verify",.16);
 assert.equal(outputs,0);c.stop();
});
test("reordered detections and two missed frames keep first speaker",()=>{
 const m=pair();
 for(let i=0;i<9;i++)assert.equal(frame(m,i%2?[first,next]:[next,first]).guest,first);
 assert.ok(frame(m,[next]).pending);assert.ok(frame(m,[next]).pending);
 assert.equal(frame(m,[first,next]).guest,first);
});
test("handover clears old worker, keeps stream and accepts the next mouth",async()=>{
 requests=[];const m=pair();m.camReport=()=>{};let changes=0;
 m.onTransfer=()=>changes++;
 m.attach({});m.beginCam();await Promise.resolve();const old=worker;
 for(let i=0;i<5;i++)frame(m,[next,first]);
 frame(m,[next]);frame(m,[next]);
 const r=frame(m,[next]);assert.equal(r.guest,next);assert.ok(r.changed);
 assert.ok(old.closed);assert.notEqual(worker,old);
 assert.equal(changes,1);
 const user=person(.72,.13);assert.equal(frame(m,[user]).guest,user);
 assert.equal(m.speech.sample(.03,time),"passing");
 assert.equal(frame(m,[first,next]).guest,next);m.stop();
});
test("a stranger after an empty frame never inherits the turn",()=>{
 const m=pair();frame(m,[first,next]);frame(m,[]);
 for(let i=0;i<12;i++)assert.equal(frame(m,[next]).guest,null);
});
test("confirmed owner speaks even when the peer also moves; silent owner stays gated",()=>{
 const m=pair();m.cam={guarded:true};let passed=0;
 for(let i=0;i<15;i++){
   frame(m,[person(.36,i%2?.12:.01),person(.72,i%2?.09:.01)]);
   if(m.speech.sample(.03,time)==="passing")passed++;
 }
 assert.ok(passed>5);
 for(let i=0;i<15;i++){
   frame(m,[person(.36),person(.72,i%2?.09:.01)]);
   if(i>5)assert.notEqual(m.speech.sample(.03,time),"passing");
 }
});
test("223 masked enrolled owner: group, solo and eyes temporarily lost",async()=>{
 for(const opts of [{group:true},{eyes:false},{group:true,eyes:false},{}]){
   const c=await trained(true,true);
   feed(c,12,opts);assert.equal(requests.at(-1),"verify");
   assert.equal(outputs,0);answer("verify",.72);assert.equal(outputs,1);c.stop();
 }
});
test("223 low score, stricter group threshold, and no leaking on loss",async()=>{
 const c=await trained(true,true);
 feed(c,12,{group:true});answer("verify",.50);assert.equal(outputs,0);
 feed(c,12);answer("verify",.30);assert.equal(outputs,0);
 feed(c,12,{group:true});feed(c,1,{visible:false});answer("verify",.93);assert.equal(outputs,0);
 c.stop();
});
test("223 no passive enrolment from eyes or neighbours, explicit masked hold works",async()=>{
 const c=await setup(true,true);
 feed(c,30);feed(c,30,{group:true,lip:true});assert.equal(requests.length,1);
 feed(c,24,{held:true,eyes:false});assert.equal(requests.at(-1),"enroll");c.stop();
});
test("223 short trusted speech accumulates, loss cancels samples",async()=>{
 const c=await setup(true,true);
 feed(c,12,{lip:true});feed(c,1,{visible:false});feed(c,12,{lip:true});
 assert.equal(requests.length,1);feed(c,8,{});feed(c,12,{lip:true});
 assert.equal(requests.at(-1),"enroll");c.stop();
});
test("223 no sending on playback or after total loss",async()=>{
 const c=await trained(true,true);feed(c,18,{listen:false});feed(c,18,{visible:false});
 assert.deepEqual(requests,["init","enroll"]);assert.equal(outputs,0);c.stop();
});

test("worker failure restores 2.2, without starting a second microphone",async()=>{
 requests=[];worker=undefined;
 const mic=new DeskMicrophone(new LockedVision([],"normal"),()=>{},true);
 let label="initial";
 mic.camReport=s=>{label=s;};
 mic.attach({});mic.beginCam();await Promise.resolve();
 worker.onerror();tick();
 assert.equal(label,"");assert.equal(mic.camReport,undefined);
 assert.ok(mic.continuity);assert.ok(worker.closed);
 mic.beginCam();assert.deepEqual(requests,["init"]);mic.stop();
});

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
    c.tick(time,opts.visible??true,true,opts.group??false,opts.lip??false,opts.held??false,opts.listen??true,.03);
    tap.port.onmessage({data:new Float32Array(1280).fill(.03)});
  }
}
async function setup(){
  requests=[];outputs=stops=0;worker=undefined;
  const c=new Cam221(new AudioContext(),node(),node(),()=>{});
  await c.start();answer("ready");return c;
}
async function trained(){
  const c=await setup();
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
test("bad inference signals fallback; late replies never send audio",async()=>{
 const c=await trained();feed(c,12);answer("verify",NaN);assert.ok(c.failed);assert.ok(c.guarded);assert.ok(worker.closed);assert.equal(outputs,0);
 const d=await trained();feed(d,12);d.stop();answer("verify",1);assert.equal(outputs,0);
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

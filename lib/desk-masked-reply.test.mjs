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

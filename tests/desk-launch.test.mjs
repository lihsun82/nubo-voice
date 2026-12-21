// node --experimental-strip-types --test tests/desk-launch.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {FaceWakeGate} from "../lib/nubo-face-wake-gate.ts";
import {DeskLaunch} from "../lib/nubo-desk-launch.ts";

const person=(ms,change={})=>({cx:.48,cy:.46,width:.30,height:.38,
  ...(ms%240===80?{gap:ms===80?.08:.145}:{}),...change});
const first=(g,frames=(t)=>[person(t)],min=-Infinity)=>{
  for(let t=0;t<=1440;t+=80)if(g.update(frames(t),t,false,min).wake)return t;
  return null;
};
test("Quick arrival is opt-in, motion and three independent landmark frames are required",()=>{
  assert.equal(first(new FaceWakeGate()),1040);
  assert.equal(first(new FaceWakeGate(true)),560);
  for(const frames of [()=>[],t=>[person(t,{gap:.07})],t=>[person(t,{gap:undefined})],
    t=>[person(t,{width:.09})],t=>t===320?[person(t)]:[]]){
    assert.equal(first(new FaceWakeGate(true),frames),null);
  }
  assert.equal(first(new FaceWakeGate(true),t=>[person(t,{width:.2})]),1040);
  assert.equal(first(new FaceWakeGate(true),t=>[person(t,{cx:.22})]),1040);
  assert.equal(first(new FaceWakeGate(true),t=>[person(t),person(t,{cx:.72})]),1040);
  assert.equal(first(new FaceWakeGate(true),t=>[person(t)],920),960);
  assert.equal(first(new FaceWakeGate(true),t=>t===320?[]:[person(t)]),null);
});
test("Repeat, manual hang-up, stale frames and quiet-call protections survive",()=>{
  const g=new FaceWakeGate(true);
  assert.equal(first(g),560);
  g.afterManualHangup(650);
  for(let t=660;t<=6000;t+=80)assert.equal(g.update([person(t)],t).wake,false);
  g.interrupted();
  assert.equal(g.update([person(80)],6010).status,"locked");
  const h=new FaceWakeGate(true);
  assert.equal(first(h),560);
  h.finishGreeting(800,false);
  for(let t=880;t<=4000;t+=80)h.update([],t);
  let next;
  for(let t=4080;t<=5600;t+=80)if(h.update([person(t-4080)],t).wake){next=t;break;}
  assert.ok(next>=4560);
  h.finishGreeting(next+400,false);
  assert.equal(h.limited(next+500),true);
  assert.equal(h.limited(next+121000),false);
});
test("Speculation stays local, closes on a miss, never acquires audio or starts a session",async()=>{
  let peers=0,closed=0,opened=0;
  class Peer{
    constructor(cfg){assert.deepEqual(cfg.iceServers,[]);peers++}
    addTransceiver(kind){assert.equal(kind,"audio");return {sender:{}}}
    createDataChannel(){return {}}
    async createOffer(){return {sdp:"a=candidate:local"}}
    async setLocalDescription(o){this.localDescription=o;this.iceGatheringState="complete";this.signalingState="have-local-offer"}
    close(){closed++}
  }
  globalThis.window=globalThis;globalThis.document={hidden:false};
  globalThis.RTCPeerConnection=Peer;globalThis.fetch=()=>{opened++};
  Object.defineProperty(globalThis,"navigator",{value:{mediaDevices:{getUserMedia(){opened++;}}},configurable:true});
  const launch=new DeskLaunch(()=>{},()=>{});
  launch.approach();launch.approach();launch.clear();
  assert.equal(peers,1);assert.equal(closed,1);
  launch.approach();assert.equal(launch.take(),undefined);
  launch.approach();await new Promise(r=>setTimeout(r,1));
  const chosen=launch.take();assert.ok(chosen);chosen.pc.close();
  assert.equal(launch.take(),undefined);
  document.hidden=true;launch.approach();assert.equal(peers,3);
  assert.equal(closed,3);assert.equal(opened,0);
});

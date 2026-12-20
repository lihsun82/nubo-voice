import {test} from "node:test";
import assert from "node:assert/strict";
import {VisionSpeech,defaults} from "../lib/nubo-desk-vision.ts";
import {DeskSpeech} from "../lib/nubo-desk-speech.ts";
import {deskFloor} from "../lib/nubo-desk-turn.ts";
const face=(gap=.01,cx=.5)=>({cx,cy:.46,width:cx===.5?.34:.19,height:.38,gap,profile:Array(5).fill(gap)});
const side=gap=>face(gap,.82);
const missing={...face(),gap:undefined,profile:undefined};
function lab(opts={}){
  const s=new VisionSpeech([face()],{...defaults,...opts});
  const step=(t,faces,rms=.04)=>{s.observe(faces,t,t);return s.sample(rms,t)};
  return {s,step};
}
test("stationary guest, nearby speech and an unrelated moving face are not admitted",()=>{
 const {step}=lab();
 for(let t=0;t<2000;t+=90)assert.notEqual(step(t,[face(),side(t%180?.01:.14)],.13),"passing");
 assert.equal(step(2000,[side(.15)]),"waiting");
});
test("loud sound well after a lip motion is not synchronous",()=>{
 const {step,s}=lab();
 step(0,[face()],0);step(90,[face(.12)],0);
 assert.notEqual(step(320,[face(.12)],.1),"passing");
 assert.equal(s.sync,0);
});
test("a single centre landmark jump cannot impersonate a word",()=>{
 const {step}=lab();
 step(0,[face()]);const f=face();f.gap=f.profile[2]=.16;
 assert.notEqual(step(90,[f]),"passing");
});
test("quiet short word after stillness, manual sensitivity control and no double talk",()=>{
 for(const [sensitivity,level,ok] of [["soft",.0048,true],["normal",.0048,false],["normal",.007,true],["noisy",.007,false]]){
  const {step,s}=lab({sensitivity});
  step(0,[face()],0);
  assert.equal(step(90,[face(.082)],level)==="passing",ok);
  assert.equal(s.canInterrupt(90),false);
 }
});
test("two smaller changes are enough for soft continuous speech",()=>{
 const {step,s}=lab();
 step(0,[face(.040)],0);step(90,[face(.056)],.009);
 assert.equal(step(180,[face(.044)],.009),"passing");
 assert(s.sync>50);
});
test("background suppression rejects steady noise, then releases a new onset",()=>{
 const {step}=lab();
 for(let t=0;t<1200;t+=90)step(t,[face()],.015);
 assert.notEqual(step(1260,[face(.09)],.015),"passing");
 assert.equal(step(1350,[face(.03)],.038),"passing");
});
test("two moving mouths are held back only when suppression is on",()=>{
 for(const suppress of [false,true]){
  const {step}=lab({suppress});
  step(0,[face(),side(.021)],0);
  assert.equal(step(90,[face(.14),side(.12)]),suppress?"ambiguous":"passing");
 }
});
test("a brief missing lip can finish a word but cannot start or interrupt",()=>{
 const {s,step}=lab();
 assert.equal(step(0,[missing]),"unavailable");
 step(90,[face()],0);assert.equal(step(180,[face(.082)]),"passing");
 assert.equal(step(270,[missing]),"passing");
 assert.equal(s.canInterrupt(270),false);assert.equal(s.voiceNow(270),false);
 assert.equal(step(450,[missing]),"unavailable");
 assert.equal(step(540,[]),"waiting");
 assert.notEqual(step(630,[face(.07)]),"passing");
});
test("stale or missing video cannot hold a turn; press still works with a visible masked guest",()=>{
 const {s,step}=lab();
 step(0,[missing]);s.press(true,10);assert.equal(s.sample(.05,30),"held");
 assert.equal(step(90,[]),"waiting");s.press(false,91);
 step(180,[face()],0);step(270,[face(.16)]);
 assert.equal(s.sample(.09,800),"waiting");
 assert.equal(s.observe([face(.16)],360,900),null);assert.equal(s.sample(.09,900),"waiting");
});
test("original mode follows 2.01.9V unchanged including with extra landmarks absent",()=>{
 const {s,step}=lab({mode:"original",sensitivity:"soft"});
 const old=new DeskSpeech("smart",[face()]);
 for(let t=0;t<2000;t+=90){
  const fs=t<550?[face(t%180?.02:.105)]:t<1000?[]:t<1400?[missing]:[face(.11),side(.1)];
  const amp=t%180?.004:.035;
  old.observe(fs,t,t);
  assert.equal(step(t,fs,amp),old.sample(amp,t));
  assert.equal(s.canInterrupt(t),old.canInterrupt(t));
  assert.equal(s.voiceNow(t),old.voiceNow(t));
 }
});
test("an answer survives lost tracking, clicks, stale captions and a bystander, then yields once",()=>{
 const {s}=lab(),player={muted:false},events=[];let now=0,cuts=0;
 const f=deskFloor({vision:true,player,now:()=>now,signal:m=>events.push(m),interrupt(){cuts++}});
 try{
 for(;now<2400;now+=30){
  f.remote(.025);
  if(now%90===0){
   const gap=now%180?.01:.13;
   s.observe(now<360?[]:now<810?[missing]:now<1350?[face(),side(gap)]:[face(gap)],now,now);
  }
  const pass=s.sample(now<1350||now>=1980||now===1470?.04:0,now)==="passing";
  f.sample(pass,s.voiceNow(now),s.canInterrupt(now));
  if(now<2100){assert(!player.muted);assert(!f.input("尾字"))}
 }
 assert.deepEqual(events,["listen"]);assert.equal(cuts,1);
 }finally{f.close()}
 assert(!player.muted);
});

import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {readVisionSettings,saveVisionSettings,saveDeskMicMode,readDeskMicMode,readAbsenceSeconds,saveAbsenceSeconds,readDeskFaceAutoWakeEnabled} from "../lib/nubo-desk-face-settings.ts";
import {isVisionSettings} from "../lib/nubo-vision-settings.ts";

test("only the approved desk service defaults to Vision, independent of camera grants, original modes and absence seconds",async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),"nubo-vision-"));
 const old={...process.env};
 try{
  process.env.NUBO_DATA_DIR=dir;
  process.env.RAILWAY_ENVIRONMENT_ID="31a8d07a-c5fb-466f-b3f9-fa9adeb90adb";
  process.env.RAILWAY_SERVICE_ID="other";
  assert.equal((await readVisionSettings()).enabled,false);
  process.env.RAILWAY_SERVICE_ID="9e5ce390-6b81-4d14-a90c-7cdcc7438939";
  await saveDeskMicMode("smart");await saveAbsenceSeconds(15);
  assert.deepEqual(await readVisionSettings(),{enabled:true,sensitivity:"normal",suppress:true});
  for(const enabled of [true,false]){
   const option={enabled,sensitivity:"soft",suppress:false};
   await saveVisionSettings(option);
   assert.deepEqual(await readVisionSettings(),option);
   assert.equal(await readDeskMicMode(),"smart");assert.equal(await readAbsenceSeconds(),15);
   assert.equal(await readDeskFaceAutoWakeEnabled(),false);
  }
 }finally{
  for(const k of ["NUBO_DATA_DIR","RAILWAY_SERVICE_ID","RAILWAY_ENVIRONMENT_ID"]){
   if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];
  }
  await rm(dir,{force:true,recursive:true});
 }
});
test("invalid updates cannot alter stored parameters",async()=>{
 for(const bad of [null,{},false,{enabled:true,sensitivity:"aggressive",suppress:true},{enabled:true,sensitivity:"normal",suppress:"true"},{enabled:true,sensitivity:"normal",suppress:true,extra:1}]){
  assert.equal(isVisionSettings(bad),false);await assert.rejects(saveVisionSettings(bad));
 }
});

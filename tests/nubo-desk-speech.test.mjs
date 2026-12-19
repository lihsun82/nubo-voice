import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {DeskSpeech,preRollMs} from "../lib/nubo-desk-speech.ts";
import {DeskCallPresence} from "../lib/nubo-face-wake-gate.ts";
import {readDeskMicMode,saveDeskMicMode} from "../lib/nubo-desk-face-settings.ts";

const guest={cx:.5,cy:.45,width:.30,height:.35,gap:.01};
const side={...guest,cx:.79,width:.20};
const frame=(s,t,gap,other=.01)=>s.observe([{...side,gap:other},{...guest,gap}],t,t+12);
test("smart ignores a loud companion and static mouth, and requires sound plus primary motion",()=>{
  const s=new DeskSpeech("smart",[side,guest]);
  assert.equal(preRollMs,240);
  for(let t=0;t<1000;t+=100){
    assert.equal(frame(s,t,.02,t%200?.16:.01).cx,.5);
    assert.equal(s.sample(.16,t+20),t===0?"ready":"ambiguous");
  }
  frame(s,1000,.01);
  frame(s,1100,.01);
  frame(s,1200,.14);
  assert.equal(s.sample(0,1220),"ready");
  assert.equal(s.sample(.04,1280),"ready");
  frame(s,1300,.035);
  assert.equal(s.sample(.04,1320),"passing");
  frame(s,1400,.035);
  frame(s,1600,.035);
  assert.equal(s.sample(.17,1610),"ready");
  assert.equal(s.sample(.18,2200),"waiting");
  assert.equal(s.observe([guest],2200,2800),null);
});
test("strict needs repeat motion, refuses override and pauses immediately for competing motion",()=>{
  const s=new DeskSpeech("strict");
  frame(s,0,.02); frame(s,100,.18);
  s.press(true,115);
  assert.equal(s.sample(.05,120),"ready");
  frame(s,200,.02);
  assert.equal(s.sample(.05,220),"passing");
  frame(s,300,.19,.22);
  assert.equal(s.sample(.05,320),"ambiguous");
  frame(s,400,undefined);
  assert.equal(s.sample(.05,420),"unavailable");
});
test("masked guest can hold only while tracked, release, timeout, stale frames and loss mute",()=>{
  const s=new DeskSpeech("smart");
  frame(s,0,undefined);
  assert.equal(s.sample(.08,20),"unavailable");
  s.press(true,40);
  assert.equal(s.sample(.03,60),"held");
  s.press(false,70);
  assert.equal(s.sample(.03,80),"unavailable");
  s.press(true,90);
  for(let t=100;t<12200;t+=100) frame(s,t,undefined);
  assert.equal(s.sample(.08,12120),"unavailable");
  s.press(false,12130);s.press(true,12140);
  assert.equal(s.sample(.03,12150),"held");
  s.observe([side],12200,12210);
  assert.equal(s.sample(.2,12220),"waiting");
  frame(s,12300,undefined);
  assert.equal(s.sample(.03,12320),"unavailable");
});
test("a bystander cannot keep the call alive; returning guest resets six-second absence",()=>{
  const s=new DeskSpeech("smart",[guest,side]);
  const timer=new DeskCallPresence();
  timer.start(0);
  for(let t=0;t<=9000;t+=100){
    const primary=s.observe(t===0||t===2900?[guest,side]:[side],t,t+10);
    timer.observe(primary?[primary]:[],t+10);
    assert.equal(timer.check(t+10,6),t===9000?"absent":null);
  }
});
test("persist three modes and reject invalid values and damaged storage",async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),"desk-modes-"));
  const previous=process.env.NUBO_DATA_DIR;
  process.env.NUBO_DATA_DIR=dir;
  try {
    for(const mode of ["normal","strict","smart"]){
      await saveDeskMicMode(mode);
      assert.equal(await readDeskMicMode(),mode);
    }
    await assert.rejects(saveDeskMicMode("automatic"));
    await writeFile(path.join(dir,"nubo-desk-mic-mode.json"),"false");
    await assert.rejects(readDeskMicMode());
  } finally {
    if(previous===undefined) delete process.env.NUBO_DATA_DIR;
    else process.env.NUBO_DATA_DIR=previous;
    await rm(dir,{recursive:true,force:true});
  }
});

test("production upgrades keep normal audio until the admin explicitly opts in",async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),"desk-upgrade-"));
  const before=process.env.NUBO_DATA_DIR,environment=process.env.RAILWAY_ENVIRONMENT_NAME;
  process.env.NUBO_DATA_DIR=dir;
  process.env.RAILWAY_ENVIRONMENT_NAME="production";
  try {
    assert.equal(await readDeskMicMode(),"normal");
    delete process.env.RAILWAY_ENVIRONMENT_NAME;
    assert.equal(await readDeskMicMode(),"normal");
    process.env.RAILWAY_ENVIRONMENT_NAME="testing";
    assert.equal(await readDeskMicMode(),"smart");
    process.env.RAILWAY_ENVIRONMENT_NAME="production";
    await saveDeskMicMode("smart");
    assert.equal(await readDeskMicMode(),"smart");
    await saveDeskMicMode("strict");
    assert.equal(await readDeskMicMode(),"strict");
    await saveDeskMicMode("normal");
    assert.equal(await readDeskMicMode(),"normal");
  } finally {
    if(before===undefined) delete process.env.NUBO_DATA_DIR;
    else process.env.NUBO_DATA_DIR=before;
    if(environment===undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME;
    else process.env.RAILWAY_ENVIRONMENT_NAME=environment;
    await rm(dir,{recursive:true,force:true});
  }
});

test("subpixel jitter is not a short greeting, even twice with loud sound",()=>{
  for(const mode of ["smart","strict"]) {
    const s = new DeskSpeech(mode,[guest]);
    const see=(t,gap,extra=[])=>s.observe([{...guest,gap},...extra],t,t+8);
    see(0,.032);see(80,.040);
    assert.equal(s.sample(.045,90),"ready");
    see(160,.032);
    assert.equal(s.sample(.005,170),"ready");
    assert.equal(s.sample(.045,190),"ready");
    see(240,.040,[side]);
    assert.equal(s.sample(.045,250),"ready");
    see(320,.032,[side]);see(400,.040,[side]);
    assert.equal(s.sample(.045,410),"ready");
    s.observe([],480,485);
    assert.equal(s.sample(.045,490),"waiting");
    see(560,.032);see(640,.040);see(1000,.032);
    assert.equal(s.sample(.045,1010),"ready");
  }
});

test("speech arriving late cannot use old silent gestures or pre-existing background speech",()=>{
  for(const mode of ["smart","strict"]){
    const s=new DeskSpeech(mode,[guest]);
    for(let t=0;t<=1500;t+=30){
      if(t%90===0)s.observe([{...guest,gap:t<450?.02:t%180?.14:.02}],t,t+5);
      assert.notEqual(s.sample(.08,t+10),"passing");
    }
    const late=new DeskSpeech(mode,[guest]);
    for(const [t,gap] of [[0,.01],[100,.19],[200,.03],[300,.03]]){
      late.observe([{...guest,gap}],t,t+5);
      assert.notEqual(late.sample(0,t+10),"passing");
    }
    assert.equal(late.sample(.12,320),"ready");
  }
});

test("speech is anchored at the first matching lip and sound, never the preceding delay buffer",()=>{
  for(const mode of ["smart","strict"]){
    const s=new DeskSpeech(mode,[guest]);
    for(let t=0;t<600;t+=30){
      if(t%90===0)s.observe([guest],t,t+5);
      assert.notEqual(s.sample(.021,t+9),"passing");
    }
    s.observe([{...guest,gap:.19}],620,625);
    s.sample(.097,630);s.sample(.10,660);s.sample(.09,690);
    s.observe([{...guest,gap:.03}],710,715);
    assert.equal(s.sample(.12,725),"passing");
    assert.equal(s.admittedFrom(),630);
    assert.equal(s.sample(0,750),"ready");
    s.observe([],795,807);
    assert.equal(s.sample(.18,810),"waiting");
    assert.equal(s.admittedFrom(),-Infinity);
  }
});

test("a third face, a competing mouth, stale frames and missing landmarks revoke approval",()=>{
  for(const mode of ["smart","strict"]){
    for(const scene of [[guest,side,{...side,cx:.18,gap:.19}],[guest,{...side,gap:.22}],
      [{...guest,gap:undefined},side],[]]){
      const s=new DeskSpeech(mode,[guest]);
      frame(s,0,.02);frame(s,100,.19);s.sample(.06,120);frame(s,200,.03);
      assert.equal(s.sample(.08,222),"passing");
      s.observe(scene,300,306);
      assert.notEqual(s.sample(.3,315),"passing");
      assert.equal(s.admittedFrom(),-Infinity);
      assert.equal(s.observe([guest],200,320),null);
      assert.equal(s.sample(.15,340),"waiting");
    }
  }
});
test("no transfer to an approaching bystander when the primary leaves",()=>{
  const b={...side,cx:.34,width:.29,gap:.16};
  for(const mode of ["smart","strict"]){
    const s=new DeskSpeech(mode,[guest,b]);
    for(let t=0;t<300;t+=100)assert.equal(s.observe([b,guest],t,t+10)?.cx,guest.cx);
    for(let t=300;t<1400;t+=100){
      const next={...b,cx:.415,gap:t%200?.18:.02};
      assert.equal(s.observe([next],t,t+10),null);
      assert.equal(s.sample(.11,t+20),"waiting");
    }
    assert.equal(s.observe([guest,b],1500,1508)?.cx,guest.cx);
    assert.notEqual(s.sample(.08,1520),"passing");
  }
});

test("two visible speakers cannot reuse a grant after the other stops",()=>{
  const s=new DeskSpeech("strict",[guest,side]);
  for(let t=0;t<=800;t+=100){
    frame(s,t,t%200?.17:.01,t%200?.15:.01);
    assert.notEqual(s.sample(.14,t+20),"passing");
  }
  for(let t=900;t<=1300;t+=100){
    frame(s,t,.01,.01);
    assert.notEqual(s.sample(.1,t+20),"passing");
  }
  frame(s,1400,.02,.01);s.sample(0,1420);
  frame(s,1500,.14,.01);s.sample(.08,1520);
  frame(s,1600,.02,.01);
  assert.equal(s.sample(.08,1620),"passing");
});

test("queued microphone gain never plays the 240 ms before a guest or drains across a conflict",async t=>{
  const {DeskMicrophone}=await import("../lib/nubo-desk-microphone.ts");
  let now=0,tick;
  const channels=[];
  const node=()=>({connect(other){return other},disconnect(){}});
  class Audio {
    state="running";
    get currentTime(){return now/1000;}
    createMediaStreamSource(){return node();}
    createDelay(){return {...node(),delayTime:{}};}
    createAnalyser(){return {...node(),getFloatTimeDomainData(buf){buf.fill(now>=190?.11:.002)}};}
    createMediaStreamDestination(){return {...node(),stream:{getTracks(){return[]}}};}
    createGain(){
      const gain={
        events:[],
        setValueAtTime(v,time){this.events.push([time,v]);},
        cancelScheduledValues(time){this.events=this.events.filter(([at])=>at<time);},
        level(time){return this.events.filter(([at])=>at<=time).at(-1)?.[1]??0;}
      };
      channels.push(gain);
      return {...node(),gain};
    }
    async resume(){}
    async close(){}
  }
  const oldWindow=globalThis.window, oldAudio=globalThis.AudioContext;
  t.after(()=>{
    if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;
    if(oldAudio===undefined)delete globalThis.AudioContext;else globalThis.AudioContext=oldAudio;
  });
  globalThis.window={setInterval(f){tick=f;return 1},clearInterval(){}};
  globalThis.AudioContext=Audio;
  t.mock.method(performance,"now",()=>now);
  const s=new DeskSpeech("strict",[guest]);
  const mic=new DeskMicrophone(s,()=>{});
  const input={};
  assert.notEqual(mic.attach(input),input);
  const [gate,manual]=channels;
  for(now=0;now<=330;now+=30){
    if(now%90===0)frame(s,now,now===180?.19:.02);
    tick();
  }
  assert.equal(gate.level(.410),0);
  assert.equal(gate.level(.475),1);
  assert.equal(gate.level(.600),0);
  assert.equal(manual.level(.475),0);
  now=360;frame(s,now,.14,.20);tick();
  assert.equal(gate.level(.475),0);
  mic.stop();
});

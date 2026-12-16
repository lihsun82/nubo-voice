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
    assert.equal(s.sample(.16,t+20),"ready");
  }
  frame(s,1200,.14);
  assert.equal(s.sample(0,1220),"ready");
  assert.equal(s.sample(.04,1280),"passing");
  frame(s,1400,.14);
  frame(s,1600,.14);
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

test("soft lip motion in short greetings needs two movements, one face and clear sound",()=>{
  for(const mode of ["smart","strict"]) {
    const s = new DeskSpeech(mode,[guest]);
    const see=(t,gap,extra=[])=>s.observe([{...guest,gap},...extra],t,t+8);
    see(0,.032);see(80,.040);
    assert.equal(s.sample(.045,90),"ready");
    see(160,.032);
    assert.equal(s.sample(.005,170),"ready");
    assert.equal(s.sample(.045,190), mode==="smart"?"passing":"ready");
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

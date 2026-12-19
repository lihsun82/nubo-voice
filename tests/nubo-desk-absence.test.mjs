import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {DeskCallPresence} from "../lib/nubo-face-wake-gate.ts";
import {DeskSpeech} from "../lib/nubo-desk-speech.ts";
import {readAbsenceSeconds,saveAbsenceSeconds} from "../lib/nubo-desk-face-settings.ts";

const guest = {cx:.48,cy:.45,width:.30,height:.34};
const side = {...guest,cx:.86,width:.18};

test("all selectable delays are measured from first loss, even just before idle",()=>{
  for(let seconds=3;seconds<=15;seconds++){
    const p=new DeskCallPresence();
    p.start(0);
    p.observe([guest],11980);
    assert.equal(p.remaining(11980,seconds),null);
    assert.equal(p.defersIdle(11980,15000),false);
    for(let t=0;t<1000*seconds;t+=97){
      const now=12000+t;
      p.observe([],now);
      assert.equal(p.defersIdle(now,15000),true);
      assert.equal(p.remaining(now,seconds),seconds-Math.floor(t/1000));
      assert.equal(p.check(now,seconds),null);
    }
    const deadline=12000+seconds*1000;
    assert.equal(p.check(deadline-1,seconds),null);
    assert.equal(p.check(deadline,seconds),"absent");
    assert.equal(p.check(deadline+100,seconds),null);
  }
});

test("a returning speaker cancels absence and starts a new idle window",()=>{
  for(const mode of ["smart","strict"]){
    const p=new DeskCallPresence(), s=new DeskSpeech(mode,[guest]);
    p.start(0);
    for(let t=0;t<=42000;t+=100){
      const here=t<12000 || (t>=26900&&t<27000);
      const match=s.observe(here?[guest,side]:[side],t,t);
      p.observe(match?[match]:[],t);
      if(!here)assert.equal(s.sample(.20,t),"waiting");
      if(t===26900)assert.equal(p.remaining(t,15),null);
      if(t>=12000)assert.equal(p.defersIdle(t,15000),true);
      assert.equal(p.check(t,15),t===42000?"absent":null);
    }
  }
});

test("idle resumes after return; brief misses and new calls do not extend silence",()=>{
  const p=new DeskCallPresence();
  p.start(0);
  p.observe([],1000);p.observe([guest],1100);
  assert.equal(p.defersIdle(1100,15000),false);
  p.observe([],12000);p.observe([guest],20000);
  assert.equal(p.defersIdle(34999,15000),true);
  assert.equal(p.defersIdle(35000,15000),false);
  assert.equal(p.defersIdle(35000,30000),true);
  p.start(36000);
  assert.equal(p.defersIdle(36000,30000),false);
  assert.equal(p.remaining(36000,15),null);
});

test("camera watchdog remains independent of a 15 second grace period",()=>{
  const p=new DeskCallPresence();
  p.start(0);p.observe([],50);
  assert.equal(p.check(2549,15),null);
  assert.equal(p.check(2550,15),"stalled");
  assert.equal(p.check(16000,15),null);
});

test("an admin-selected delay survives re-reading, invalid changes are refused",async()=>{
  const before=process.env.NUBO_DATA_DIR;
  const dir=await mkdtemp(path.join(tmpdir(),"nubo-away-"));
  process.env.NUBO_DATA_DIR=dir;
  try{
    for(const seconds of [3,6,10,15]){
      await saveAbsenceSeconds(seconds);
      assert.equal(await readAbsenceSeconds(),seconds);
    }
    for(const invalid of [null,2,3.5,16,"15"])await assert.rejects(saveAbsenceSeconds(invalid));
    assert.equal(await readAbsenceSeconds(),15);
  } finally {
    if(before===undefined)delete process.env.NUBO_DATA_DIR;
    else process.env.NUBO_DATA_DIR=before;
    await rm(dir,{force:true,recursive:true});
  }
});

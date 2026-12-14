import test from "node:test";
import assert from "node:assert/strict";
import { defaultPilot, pilotLevel, decodeReport } from "../lib/nubo-wake-pilot.ts";
import { keywordOptions, verifyCandidate } from "../public/room-wake-v1/pilot-201.mjs";
import { roomWakeMatches } from "../lib/nubo-wake-words.ts";

test("only exact room 201 is eligible, with a per-room legacy fallback",()=>{
  for(const id of [null,"","2010","0201","202","203","desk","201 "]) assert.equal(pilotLevel(id,defaultPilot),undefined);
  assert.equal(pilotLevel("201",defaultPilot),3);
  assert.equal(pilotLevel("201",{enabled:false,level:3}),undefined);
  for(const level of [0,6,2.5,"3",NaN,Infinity]) {
    assert.equal(pilotLevel("201",{enabled:true,level}),undefined);
    assert.throws(()=>keywordOptions([["a"]],level));
  }
});
test("five monotonic detector settings leave legacy boost and threshold at midpoint",()=>{
  const matches=roomWakeMatches("ok nubo");
  const levels=[1,2,3,4,5].map(level=>keywordOptions(matches,level));
  assert.equal(levels[2].threshold,0.15);
  assert.equal(levels[2].score,2);
  for(let i=1;i<5;i++){
    assert.ok(levels[i].threshold<levels[i-1].threshold && levels[i].score>levels[i-1].score);
    assert.deepEqual(levels[i].matches,levels[0].matches);
  }
});
test("complete phrase and plausible ordered timings required for a single call",()=>{
  const matches=roomWakeMatches("ok nubo");
  const tokens=matches[0], timestamps=tokens.map((_,i)=>i*0.1);
  const candidate={label:"wake",tokens,timestamps};
  assert.ok(verifyCandidate(candidate,matches));
  for(const patch of [{label:"other"},{tokens:tokens.slice(3),timestamps:timestamps.slice(3)},
    {timestamps:timestamps.map(()=>0)},{timestamps:[...timestamps].reverse()},
    {timestamps:timestamps.map((v,i)=>i===1?NaN:v)},{timestamps:timestamps.map(v=>v*10)}])
    assert.equal(verifyCandidate({...candidate,...patch},matches),false);
});
test("device diagnostics only accept a fixed level and status, never free text",()=>{
  assert.deepEqual(decodeReport("3.ready",10),{level:3,state:"ready",at:10});
  for(const value of [null,"","2.private","3.constructor","9.ready","1.ready.hello","2.abc123"]) assert.equal(decodeReport(value,10),null);
});

import {createWakeMeter,pilotHealth,startWakeMeter} from "../lib/nubo-wake-meter.ts";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {totals} from "../lib/nubo-usage.ts";

test("standby reports one peak and a rolling floor without retaining audio",()=>{
  const m=createWakeMeter();
  assert.equal(m.sample(0),undefined);
  const audio=new Float32Array(128).fill(.001);
  for(let t=0;t<3000;t+=100)m.push(audio,t);
  audio.fill(.1);
  m.push(audio,3000);
  audio.fill(0);
  assert.deepEqual(m.sample(3001),{peak:-21,floor:-60});
  for(let t=3100;t<=5500;t+=100)m.push(audio,t);
  assert.deepEqual(m.sample(5500),{peak:-90,floor:-90});
  assert.equal(m.sample(7000),undefined);
  const meter=startWakeMeter();
  meter.push(audio,performance.now());
  assert.equal(pilotHealth("5","ready"),"5.ready.v21.90");
  assert.equal(pilotHealth("5","busy"),"5.busy.v21");
  meter.stop();
  assert.equal(pilotHealth("5","ready"),"5.ready.v21");
});
test("2.1 health is bounded and only a standby stream can provide levels",()=>{
  assert.deepEqual(decodeReport("5.ready.v21.21.60",1),{level:5,state:"ready",engine:"2.1",peak:-21,floor:-60,at:1});
  assert.deepEqual(decodeReport("1.silent.v21.90.90",1),{level:1,state:"silent",engine:"2.1",peak:-90,floor:-90,at:1});
  for(const bad of ["5.off.v21.18","3.busy.v21.0.90","5.ready.v21.93","5.ready.v21.20","3.ready.v21.-9","3.ready.v21.24.15.36","4.ready.raw","2.ready.v21.3.91"]) assert.equal(decodeReport(bad,1),null);
});
test("201 connection totals use one receipt for a real call, isolate rooms and roll over at Taipei midnight",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"wake-201-test-"));
  const before=process.env.NUBO_DATA_DIR;
  try{
    process.env.NUBO_DATA_DIR=dir;
    const db=await import("../lib/nubo-usage-store.ts?pilot21");
    const t=Date.parse("2026-12-14T15:59:59Z");
    const a={id:"test-a",role:"room",roomNumber:"201"};
    const b={...a,id:"test-b",roomNumber:"202"};
    const count=(src,id,m,source)=>db.recordMetric(src,id.repeat(32),m,t,source);
    assert.equal(db.parseReport({metric:"pilotVoice",event:"b".repeat(32)}),null);
    await count(a,"1","call","voice");
    assert.equal(await count(a,"1","call","button"),"duplicate");
    await count(a,"2","call","button");
    await count(a,"3","call",undefined);
    await count(a,"4","offer","voice");
    await count(a,"5","food","voice");
    await count(b,"6","call","voice");
    await count({...a,id:"test-c"},"7","call","voice");
    assert.deepEqual(db.pilotConnections(t),{date:"2026-12-14",voice:2,button:1});
    const report=totals(await db.readDays(t));
    assert.equal(report.calls,5);
    assert.equal(report.questions,1);
    assert.deepEqual(db.pilotConnections(t+1000),{date:"2026-12-15",voice:0,button:0});
  } finally {
    if(before===undefined)delete process.env.NUBO_DATA_DIR;else process.env.NUBO_DATA_DIR=before;
    await rm(dir,{force:true,recursive:true});
  }
});

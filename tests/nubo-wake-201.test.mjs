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

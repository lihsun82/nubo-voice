import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync,unlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {DeskLipClock} from "../lib/nubo-v5-timing.ts";
import {monitorLivePlayback} from "../lib/nubo-live-playback.ts";

test("a caption arriving early remains silent and two Chinese intervals use actual audio onset",()=>{
  const c=new DeskLipClock();
  c.caption("歡迎",1600,2020,160);
  c.caption("入住",2020,2440,320);
  assert.equal(c.sample(350,0,true).level,0);
  assert.equal(c.sample(400,.1,false).mode,"listen");
  let a=c.sample(510,.09,true);
  assert.equal(a.mode,"smile");assert.equal(a.text,"歡迎");assert.equal(a.elapsed,0);
  for (let i=540;i<930;i+=30) c.sample(i,.1,true);
  a=c.sample(930,.12,true);assert.equal(a.text,"入住");assert.equal(a.elapsed,0);
  assert.equal(c.sample(975,0,true).level,0);
  assert.equal(c.sample(985,.2,false).level,0);
  assert.equal(c.sample(1350,0,true).mode,"listen");
});
test("late, missing and invalid intervals never replay text, re-entry restarts greeting",()=>{
  const c=new DeskLipClock();
  assert.equal(c.sample(0,.1,true).text,"");
  c.caption("新寶",900,1300,80);
  assert.equal(c.sample(100,.1,true).elapsed,100);
  c.guest();
  assert.equal(c.sample(120,.1,true).text,"");
  c.caption("錯誤",NaN,1200,150);
  assert.equal(c.sample(160,.05,true).text,"");
  c.sample(700,0,true);
  assert.equal(c.sample(750,.1,true).mode,"speak");
  c.reset();
  assert.equal(c.sample(900,0,false).mode,"listen");
  assert.equal(c.sample(950,.05,true).mode,"smile");
});
test("mic energy is never passed to the avatar, callback failure cannot break face observation", async ()=>{
  const m=[],f=[];
  globalThis.window={setInterval:()=>1,clearInterval(){},nuboDeskFaceLevel:x=>f.push(x)};
  try{
    const pc={getStats:async()=>[{id:"guest",kind:"audio",type:"media-source",audioLevel:.7},{id:"remote",kind:"audio",type:"inbound-rtp",audioLevel:0}]};
    const meter=monitorLivePlayback(pc,{volume:1,srcObject:{}},()=>{},undefined,(v,playable)=>{m.push([v,playable]);throw Error("lost display")});
    await Promise.resolve();meter.stop();
    assert.deepEqual(m,[[0,true]]);assert.deepEqual(f,[.7]);
  }finally{delete globalThis.window}
});
test("activation requires a valid key and preserves subsequent staff overrides",{skip:!process.env.NUBO_DESK_V5_KEY},t=>{
  const dir=mkdtempSync(join(tmpdir(),"desk-v5-"));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const run=key=>execFileSync(process.execPath,["-e",'require("./scripts/activate-desk-v5.cjs")()'],{env:{
    NUBO_DESK_V5_ROLLOUT:"1.82V",NUBO_DESK_V5_KEY:key,NUBO_DATA_DIR:dir}}).toString();
  const marker=join(dir,"nubo-desk-face-auto-wake.enabled");
  const delay=join(dir,"nubo-desk-absence-seconds.json");
  writeFileSync(delay,"12");
  run("00".repeat(32));assert.equal(existsSync(marker),false);
  assert.match(run(process.env.NUBO_DESK_V5_KEY),/assets=ready live=true wake=true absence=6s/);
  assert.equal(readFileSync(delay,"utf8"),"6");
  unlinkSync(marker);writeFileSync(delay,"9");
  assert.match(run(process.env.NUBO_DESK_V5_KEY),/wake=false absence=9s/);
});

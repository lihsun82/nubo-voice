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

import {runInNewContext} from "node:vm";
import {deskRenderer} from "../lib/nubo-desk-renderer.ts";
import {deskAvatarDefaults,isDeskAvatarSettings} from "../lib/nubo-desk-avatar.ts";
import {readDeskAvatarSettings,readDisplaySettings,saveDeskAvatarSettings} from "../lib/nubo-desk-avatar-settings.ts";

test("an instant result holds the laptop for exactly 4 s while playback and captions advance",()=>{
  const c=new DeskLipClock();
  c.guest();
  const finish=c.beginLookup("search_nearby",10);
  finish();
  assert.equal(c.pending,false);
  assert.equal(c.sample(50,0,false).mode,"check");
  c.caption("附近有餐廳",250,5100,75);
  const early=c.sample(100,.1,true);
  assert.equal(early.mode,"check");
  assert.ok(early.level>0);
  assert.equal(early.text,"附近有餐廳");
  for(let n=150;n<4050;n+=50) assert.equal(c.sample(n,.12,true).mode,"check");
  assert.equal(c.sample(4049,.1,true).mode,"check");
  const reply=c.sample(4050,.1,true);
  assert.equal(reply.mode,"speak");
  assert.equal(reply.elapsed,3950);
  assert.equal(c.sample(4550,0,true).mode,"listen");
});

test("slow, overlapping and failed requests neither extend nor repeat the seated pose",()=>{
  const c=new DeskLipClock();
  const stock=c.beginLookup("pms_check_availability",0);
  assert.equal(c.sample(0,0,true).mode,"check");
  const travel=c.beginLookup("travel_plan",3700);
  assert.equal(c.sample(3999,0,true).mode,"check");
  assert.equal(c.sample(4000,0,true).mode,"listen");
  assert.ok(c.pending);
  stock(); travel();
  assert.equal(c.sample(4200,0,true).mode,"listen");
  assert.equal(c.pending,false);
  const fast=c.beginLookup("get_weather",4300);
  fast();
  assert.equal(c.sample(4300,0,false).mode,"check");
  assert.equal(c.sample(8300,0,false).mode,"listen");
});

test("non-query actions, staff override, interruptions and late callbacks never restart a shot",()=>{
  const c=new DeskLipClock();
  for(const action of ["guest_service_alert","end_voice_call","open_mobile_app","google_home_light","unknown"])
    assert.equal(c.beginLookup(action,0),undefined);
  const map=c.beginLookup("search_nearby",10);
  assert.equal(c.sample(50,0,false).mode,"check");
  assert.equal(c.sample(55,0,true,false).mode,"listen");
  map();
  assert.equal(c.sample(65,0,true).mode,"listen");
  const news=c.beginLookup("research_now",2600);
  assert.equal(c.sample(2600,0,true).mode,"check");
  c.guest();
  news();
  assert.equal(c.sample(3100,0,true).mode,"listen");
  assert.equal(c.sample(3100,0,true).laptopMs,0);
  const weather=c.beginLookup("get_weather",3200);
  c.reset();
  weather();
  assert.equal(c.sample(3400,0,false).mode,"listen");
  const stalled=c.beginLookup("travel_plan",5200);
  assert.equal(c.sample(5200,0,true).mode,"check");
  assert.equal(c.sample(35200,0,true).mode,"listen");
  stalled();
  assert.equal(c.sample(35400,0,true).mode,"listen");
});

test("only complete bounded visual preferences persist, no changes to face settings",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"avatar-settings-"));
  const prior=process.env.NUBO_DATA_DIR;
  process.env.NUBO_DATA_DIR=dir;
  t.after(()=>{
    if(prior===undefined) delete process.env.NUBO_DATA_DIR;
    else process.env.NUBO_DATA_DIR=prior;
    rmSync(dir,{recursive:true,force:true});
  });
  const d=await readDeskAvatarSettings();
  assert.deepEqual(d,deskAvatarDefaults);
  for(const invalid of [{mouthSpeed:0},{mouthSpeed:"80"},{mouthAmount:66},{laptop:1},{gestures:null},{enabled:true},
      {display:"globe"},{display:0},{roomDisplay:null},{roomDisplay:["orb"]}]){
    assert.equal(isDeskAvatarSettings({...d,...invalid}),false);
    await assert.rejects(()=>saveDeskAvatarSettings({...d,...invalid}));
  }
  const updated={...d,mouthSpeed:65,mouthAmount:110,laptop:false,gestures:false};
  await saveDeskAvatarSettings(updated);
  assert.deepEqual(await readDeskAvatarSettings(),updated);
  for (const room of [false,true]) assert.deepEqual(await readDisplaySettings(room),{...updated,display:"v5"});
  for (const [display,roomDisplay] of [["v5","orb"],["orb","v5"]]) {
    await saveDeskAvatarSettings({...updated,display,roomDisplay});
    assert.deepEqual(await readDisplaySettings(false),{...updated,display});
    assert.deepEqual(await readDisplaySettings(true),{...updated,display:roomDisplay});
  }
  assert.equal(existsSync(join(dir,"nubo-desk-absence-seconds.json")),false);
});

test("renderer softens short pulses, retains timestamped closures and closes at stop",async()=>{
  let tick,bind,ms=0,pose;
  const parent={},port={postMessage(){}};
  const ctx={
    performance:{now:()=>ms},parent,requestAnimationFrame:fn=>{tick=fn},
    canvas:{dataset:{},addEventListener(){}},addEventListener:(_,fn)=>{bind=fn},removeEventListener(){},
    loadRenderer:async()=>p=>{pose=p},gesture:()=>[.1,5,3,1],ease:()=>1,blend:(_,p)=>p,
    frame:(mode,t,c,l)=>({E:[0,0,0,l],T:[1,0,0,1],M:[.6,0,0,l],V:[0,0,0,0]}),
    score:()=>0,trajectory:()=>({units:[{}],duration:1}),talkingPose:p=>{p.E[3]=0},
  };
  runInNewContext(deskRenderer,ctx);
  bind({source:parent,data:"desk-v5-bind",ports:[port]});
  await new Promise(r=>setImmediate(r));
  const sample=(mode,level,speed,extra={})=>{
    ms+=50;
    port.onmessage({data:{mode,level,id:0,mouthSpeed:speed,...extra}});
    tick(ms);
    return pose.E[3];
  };
  const peaks=[100,80,60].map(speed=>{
    assert.equal(sample("listen",0,speed),0);
    const peak=sample("speak",.8,speed,{gestures:false});
    assert.equal(pose.T[0],1);
    assert.equal(sample("speak",.8,speed,{id:1,text:"媽",duration:500,elapsed:0}),0);
    return peak;
  });
  assert.equal(peaks[0],.8);
  assert.ok(peaks[0]>peaks[1]&&peaks[1]>peaks[2]);
  assert.equal(sample("speak",.8,100,{mouthAmount:75}).toFixed(2),"0.60");
  ms+=320; tick(ms);
  assert.equal(pose.E[3],0);
  assert.equal(ctx.canvas.dataset.mode,"speak");
  assert.equal(sample("listen",0,60),0);
  assert.ok(sample("check",.8,80)>0);
  ms+=650; tick(ms);
  assert.equal(ctx.canvas.dataset.mode,"check");
  assert.equal(sample("speak",.5,100),.5);
  assert.equal(ctx.canvas.dataset.mode,"speak");
  sample("check",0,80);
  ms+=2300; tick(ms);
  assert.equal(ctx.canvas.dataset.mode,"listen");
  sample("check",0,80,{laptopMs:4000});
  ms+=3690;
  sample("speak",.4,80,{laptopMs:4000});
  assert.equal(ctx.canvas.dataset.mode,"check");
  ms+=210;
  sample("speak",.4,80,{laptopMs:4000});
  assert.equal(ctx.canvas.dataset.mode,"speak");
  sample("check",0,80,{laptopMs:4000});
  sample("listen",0,80,{laptopMs:0});
  assert.equal(ctx.canvas.dataset.mode,"listen");
});

import test from "node:test";
import assert from "node:assert/strict";
import {beamTarget,drawBeams} from "../app/desk-talk/vision/beams.ts";
import {Monitor} from "../app/desk-talk/vision/monitor.ts";

const centres=[[460,230],[340,230]];
const canvas={width:800,height:600};
const eyes={x:0,y:0,centres:[[.425,230/600],[.575,230/600]]};
const face={cx:.5,cy:.42,width:.36,height:.5};
function fakeCanvas(){
  let moves=[],lines=[],clears=0;
  const ctx=new Proxy({
    canvas,get paths(){return [moves,lines]},get clears(){return clears},
    moveTo(x,y){moves.push([x,y])},lineTo(x,y){lines.push([x,y])},
    createRadialGradient(){return {addColorStop(){}}},
    clearRect(){moves=[];lines=[];clears++},
  },{get:(c,k)=>k in c?c[k]:()=>{}});
  return {...canvas,getContext:()=>ctx,ctx};
}
function reading(x=0,y=0,label="正前方"){return {label,vector:[x,y],seconds:.4}}
test("centred and off-centre beams start at the two distinct iris positions",()=>{
  for(const look of [reading(),reading(1.2,0,"偏右"),reading(0,-1.4,"偏上")]){
    const {ctx}=fakeCanvas();
    drawBeams(ctx,centres,look);
    const [from,to]=ctx.paths;
    assert.deepEqual(from,centres);
    assert.deepEqual(to[0],to[1]);assert.equal(to.length,2);
    assert(Math.hypot(to[0][0]-400,to[0][1]-230)>140);
    if(look.label==="正前方")assert.equal(to[0][0],400);
  }
});
test("mirror direction and angle survive clipping to the preview edge",()=>{
  for(const [x,y] of [[1,.1],[-1.3,0],[0,-1.2],[0,1.2],[2.1,-2.6],[-5,1.5]]){
    const [tx,ty]=beamTarget(centres,[x,y],false,800,600);
    assert(tx>=30-1e-6 && tx<=770+1e-6 && ty>=30-1e-6 && ty<=570+1e-6);
    assert(Math.abs((tx-400)*y-(ty-230)*x)<1e-6);
    assert((tx-400)*x+(ty-230)*y>0);
  }
});
test("only the opted-in local preview shows two forward rays, even without calibration",()=>{
  for(const beams of [false,true]){
    const m=new Monitor({beams});m.view=fakeCanvas();m.overlay=fakeCanvas();
    for(const now of [10,120,245])m.draw(canvas,[face],face,now,eyes);
    const [from]=m.overlay.ctx.paths;
    assert.equal(from.length,beams?2:0);
    if(beams)assert.deepEqual(from.map(p=>p.map(Math.round)),centres);
  }
});
test("no orphaned beams on uncertain eyes, two faces, absence, stale frames, toggle or reset",()=>{
  for(const drop of [
    m=>m.draw(canvas,[face],face,400),m=>m.draw(canvas,[face,face],face,400,eyes),
    m=>m.draw(canvas,[],null,400),m=>m.expireEyes(900),m=>m.toggleEyes(false),m=>m.reset()
  ]){
    const m=new Monitor({beams:true});m.view=fakeCanvas();m.overlay=fakeCanvas();
    for(const now of [10,120,245])m.draw(canvas,[face],face,now,eyes);
    const ctx=m.overlay.ctx;
    assert.equal(ctx.paths[0].length,2);
    const n=ctx.clears;drop(m);
    assert(ctx.clears>n);assert.deepEqual(ctx.paths,[[],[]]);
  }
});

function preview(){
  const m=new Monitor({beams:true});m.view=fakeCanvas();m.overlay=fakeCanvas();
  return m;
}

test("at 8, 9 and 10 FPS every valid turn frame draws both rays while labels still wait",()=>{
  for(const hz of [8,9,10])for(const calibrate of [false,true]){
    const m=preview(), ctx=m.overlay.ctx;
    let time=0,look;
    m.publish=i=>{look=i.look};
    function tick(x=0,y=0){
      time+=1000/hz;
      m.draw(canvas,[face],face,time,{...eyes,x,y});
    }
    for(let i=0;i<6;i++)tick();
    if(calibrate)m.tracker.calibrate(time);
    for(let i=0;i<20;i++)tick();
    assert.equal(look.calibrated,calibrate);
    for(const [x,y,label] of [[-.161,-.035,"偏左"],[.172,-.03,"偏右"],[0,-.136,"偏上"],[0,0,"正前方"]]){
      let pending=0;
      for(let i=0;i<hz;i++){
        tick(x,y);
        assert.equal(ctx.paths[0].length,2);
        if(!look.vector){
          pending++;
          assert.equal(look.label,"確認方向中");assert.equal(look.seconds,0);
          assert(look.transition?.vector.every(Number.isFinite));
        }
      }
      assert(pending>=2);
      assert.equal(look.label,label);assert(!look.transition);
      assert.equal(look.calibrated,calibrate);
    }
  }
});

test("even a turn faster than the label window uses fresh gaze and no stale rays after a blink",()=>{
  const m=preview(),ctx=m.overlay.ctx;
  for(const t of [100,200,300])m.draw(canvas,[face],face,t,eyes);
  for(let i=0;i<12;i++){
    const sign=i%2?1:-1;
    m.draw(canvas,[face],face,400+100*i,{...eyes,x:.32*sign});
    assert.equal(ctx.paths[0].length,2);
    assert((ctx.paths[1][0][0]-400)*sign>0);
  }
  m.draw(canvas,[face],face,1600);
  m.draw(canvas,[face],face,1700,eyes);
  assert.deepEqual(ctx.paths,[[],[]]);
});

function withFrames(fn){
  const next=new Map();
  const request=globalThis.requestAnimationFrame,cancel=globalThis.cancelAnimationFrame;
  let id=0;
  globalThis.requestAnimationFrame=paint=>{next.set(++id,paint);return id};
  globalThis.cancelAnimationFrame=n=>next.delete(n);
  try{fn(time=>{const frames=Array.from(next.values());next.clear();for(const f of frames)f(time)},next)}
  finally{
    if(request)globalThis.requestAnimationFrame=request;else delete globalThis.requestAnimationFrame;
    if(cancel)globalThis.cancelAnimationFrame=cancel;else delete globalThis.cancelAnimationFrame;
  }
}
test("the endpoint moves on intermediate display frames with both origins on current irises",()=>{
  withFrames((step,next)=>{
    const m=preview(),ctx=m.overlay.ctx;
    for(const t of [100,200,300])m.draw(canvas,[face],face,t,eyes);
    m.draw(canvas,[face],face,400,{...eyes,x:.19,centres:[[.44,.36],[.59,.36]]});
    let last=400;
    for(const t of [416,432,448,464,480]){
      step(t);
      const [from,to]=ctx.paths;
      assert.equal(next.size,t===480?0:1);
      assert.deepEqual(from.map(p=>p.map(Math.round)),[[448,216],[328,216]]);
      assert.deepEqual(to[0],to[1]);assert(to[0][0]>last && to[0][0]<=744);
      last=to[0][0];
    }
  });
});
test("pending animation stops immediately on tracking loss, expiry, calibration, switch and reset",()=>{
  withFrames((step,next)=>{
    for(const drop of [
      m=>m.draw(canvas,[face],face,435),m=>m.draw(canvas,[face,face],face,435,eyes),
      m=>m.draw(canvas,[],null,435),m=>m.expireEyes(901),
      m=>{m.tracker.calibrate(430);m.draw(canvas,[face],face,435,eyes)},
      m=>m.toggleEyes(false),m=>m.reset(),m=>step(915)
    ]){
      const m=preview();
      for(const t of [100,200,300])m.draw(canvas,[face],face,t,eyes);
      m.draw(canvas,[face],face,400,{...eyes,x:-.23});
      step(416);assert.equal(next.size,1);
      drop(m);assert.equal(next.size,0);
      step(450);assert.deepEqual(m.overlay.ctx.paths,[[],[]]);
    }
  });
});

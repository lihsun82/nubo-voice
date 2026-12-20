import {test} from "node:test";
import assert from "node:assert/strict";
import {LookTracker} from "../app/desk-talk/vision/look.ts";
import {readEyes} from "../public/desk-face/engine/eye-signal.mjs";
import {Monitor} from "../app/desk-talk/vision/monitor.ts";

const face={cx:.49,cy:.42,width:.32};
const signal=(x=0,y=0)=>({x,y,centres:[[.41,.36],[.59,.36]]});
function mesh(dx=0,dy=0){
  const p=new Float32Array(478*3);
  for(const [i,x,y] of [[33,78,100],[133,108,100],[362,148,100],[263,178,100],
    [159,93,94],[145,93,106],[386,163,94],[374,163,106],[1,128,140],
    [468,93+dx,99+dy],[473,163+dx,99+dy]])p.set([x,y,0],3*i);
  return p;
}
const read=(p,side=200)=>readEyes(p,{x:160,y:120,angle:0,side},320,240);
function hold(t,e,start=0){
  let r;
  for(let i=start;i<=start+800;i+=100)r=t.observe(i,1,face,e);
  return r;
}
test("unchanged head with only iris motion changes the mirror direction and dwell time",()=>{
  for(const [dx,dy,expected] of [[0,0,"正前方"],[-4,0,"偏右"],[4,0,"偏左"],[0,-3,"偏上"],[0,4,"偏下"]]){
    const measured=read(mesh(dx,dy));
    const r=hold(new LookTracker(),measured);
    assert.equal(r.label,expected);assert.equal(r.seconds,.8);
    assert(measured.centres[0][0]<measured.centres[1][0]);
  }
});
test("reject blinks, strong profile, small images, disagreement and missing or invalid iris",()=>{
  for(const [index,offset,v] of [[159,1,104],[1,0,164],[468,0,NaN],[473,1,107],[473,0,170]]){
    const m=mesh();m[3*index+offset]=v;
    assert.equal(read(m),undefined);
  }
  assert.equal(read(mesh(),70),undefined);
  assert.equal(read(mesh().slice(0,468*3)),undefined);
  assert.equal(read(undefined),undefined);
});
test("no instant classification from one frame and no stale direction for missing eyes",()=>{
  const tracker=new LookTracker();const e=signal();
  assert.equal(tracker.observe(0,1,face,e).vector,null);
  assert.equal(tracker.observe(90,1,face,e).vector,null);
  assert.equal(tracker.observe(180,1,face,e).label,"正前方");
  assert.equal(tracker.observe(240,1,face).vector,null);
  assert.equal(tracker.observe(320,1,face,e).seconds,0);
  assert.equal(tracker.observe(480,1,face,e).seconds,.1);
  assert.equal(tracker.observe(480,1,face,e).vector,null);
  assert.equal(tracker.observe(550,1,face,signal(NaN)).vector,null);
});
function calibrated(){
  const t=new LookTracker();hold(t,signal(.084,0));t.calibrate(850);
  assert.equal(t.observe(960,1,face,signal(-.1,.02)).busy,true);
  hold(t,signal(.084,0),1100);
  const r=hold(t,signal(.084,0),2000);
  assert.equal(r.label,"正前方");assert.equal(r.calibrated,true);
  return t;
}
test("calibration is transient and never inherited on lost tracking, crowding or a position jump",()=>{
  for(const [now,count,f] of [[2900,0,null],[2900,2,face],[2900,1,{...face,cx:.22}],[3350,1,face]]){
    const t=calibrated();
    const result=t.observe(now,count,f,signal(.084,0));
    assert.equal(result.calibrated,false);assert.equal(result.vector,null);
  }
});
test("a blink drops the ray, not the centred calibration, and dwell restarts",()=>{
  const t=calibrated();
  const blink=t.observe(2900,1,face);
  assert(blink.calibrated);assert.equal(blink.vector,null);
  const after=hold(t,signal(.084,0),3000);
  assert(after.calibrated);assert.equal(after.seconds,.8);
});
test("looking far away cannot be saved as a neutral calibration",()=>{
  const t=new LookTracker();hold(t,signal(.15));t.calibrate(800);
  for(let i=900;i<4800;i+=100)assert.equal(t.observe(i,1,face,signal(.15)).calibrated,false);
  assert.equal(hold(t,signal(.15),5800).label,"偏右");
});
test("turning off the overlay drops estimates and ignores late frames",()=>{
  const m=new Monitor(), t=m.tracker;
  hold(t,signal());m.toggleEyes(false);
  assert.equal(hold(t,signal(),900).vector,null);
  m.toggleEyes(true);assert.equal(t.observe(1800,1,face,signal()).vector,null);
});
test("the eye diagnostic does not modify a face match, mouth profile, or input mesh",()=>{
  const f=Object.freeze({...face,gap:.05,profile:Object.freeze([.1,.2,.3,.4,.5])});
  const p=mesh(), saved=p.slice(), t=new LookTracker();
  for(let i=0;i<40;i++)t.observe(i*90,1,f,read(p));
  assert.deepEqual(p,saved);assert.equal(t.observe(3600,2,f,read(p)).vector,null);
});

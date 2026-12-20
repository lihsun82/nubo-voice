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

import test from "node:test";
import assert from "node:assert/strict";
import {FaceWakeGate} from "./nubo-face-wake-gate.ts";
import {LockedVision} from "./desk-vision22.ts";
const face=(cx,width=.26)=>({cx,cy:.5,width,height:.32});
const a=face(.36), b=face(.59,.4);
function arrival(opt,move=true){
  const gate=new FaceWakeGate();
  for(let i=0;i<10;i++){
    const user=face(.36+(move?i*.004:0));
    const r=gate.update(i?[b,user]:[user],100*i,false,-Infinity,opt?new Set([user]):undefined);
    if(r.wake)return r.candidate;
  }
}
test("eyes and motion wake first guest despite larger arrival",()=>assert.ok(arrival(true).cx<.41));
test("D unchanged and still image cannot wake",()=>{
  assert.equal(arrival(false),undefined);assert.equal(arrival(true,false),undefined);
});
test("track first face, reject bystander and ambiguous crossing",()=>{
  const v=new LockedVision([a,b],"normal");
  assert.equal(v.observe([b,a],100,100),a);
  assert.equal(v.observe([face(.39),face(.34)],200,200),null);
  assert.equal(v.observe([b],300,300),null);
  assert.equal(v.observe([a,b],400,400),a);
  assert.equal(v.observe([a],500,1100),null);
});
test("push to talk works with eyes only and closes on loss",()=>{
  const v=new LockedVision([a],"normal");
  v.observe([b,a],100,100);v.press(true,120);
  assert.equal(v.sample(.02,130),"held");
  v.observe([b],200,200);assert.equal(v.sample(.02,220),"waiting");
});
class Probe extends LockedVision { frequency(){return this.hz??180;} }
function listen(eyes=true,allowed=true,group=false,hz=180){
  const v=new Probe([a],"normal");v.hz=hz;
  let status;
  for(let t=0;t<=600;t+=30){
    if(t%120===0){v.observe(group?[a,b]:[a],t,t);v.eyes(eyes,t);}
    status=v.fallback(v.sample(.02,t),null,48000,.02,t,allowed);
  }
  return [v,status];
}
test("solo eyes plus repeated voiced evidence, no interruption",()=>{
  const [v,status]=listen();assert.equal(status,"passing");assert.equal(v.canInterrupt(600),false);
  v.observe([a,b],680,680);v.eyes(true,680);
  assert.equal(v.fallback(v.sample(.02,680),null,48000,.02,680,true),"ambiguous");
});
test("no eye-only audio during playback, crowd, unvoiced noise or eye loss",()=>{
  for(const args of [[true,false],[true,true,true],[true,true,false,0],[false]])
    assert.notEqual(listen(...args)[1],"passing");
});

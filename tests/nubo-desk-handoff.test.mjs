import {test} from "node:test";
import assert from "node:assert/strict";
import {FaceWakeGate} from "../lib/nubo-face-wake-gate.ts";

const box={cx:.5,cy:.45,width:.29,height:.37};
const guest=t=>[{...box,gap:.06+.055*Math.sin(t*.009)}];
const empty=()=>[];
const group=t=>[...guest(t),{...box,cx:.71}];
function scan(gate,from,until,scene=guest,busy=false,step=100,notBefore=-Infinity){
  const calls=[];
  for(let t=from;t<until;t+=step){
    const r=gate.update(scene(t),t,busy,notBefore);
    if(r.wake)calls.push([t,r.arrivalAt]);
  }
  return calls;
}
function complete(heard=true) {
  const g=new FaceWakeGate();
  assert.deepEqual(scan(g,0,1200),[[1000,0]]);
  assert.deepEqual(scan(g,1200,10000,guest,true),[]);
  g.finishGreeting(10000,heard);
  return g;
}
test("confirmed exit re-arms the same spot once, even after a silent greeting",()=>{
 for(const heard of [false,true]){
   const g=complete(heard);
   scan(g,10100,10800,empty);
   assert.deepEqual(scan(g,10800,22000),[[11300,10800]]);
 }
});
test("configured absence already supplied raw blank frames; no second lock during close",()=>{
 const g=complete();
 scan(g,10100,14000,empty,true);
 g.afterAbsence(14000);
 g.finishGreeting(16800,true);
 assert.deepEqual(scan(g,16900,20200),[[17400,16900]]);
});
test("losing only the tracked speaker never greets a bystander already there",()=>{
 const g=complete();
 scan(g,10100,16200,group,true);
 g.afterAbsence(16200);g.finishGreeting(16250,true);
 assert.deepEqual(scan(g,16300,25000),[]);
 assert.equal(g.waitingForExit,true);
});
test("no automatic same-person redial after manual hang-up; new guest bypasses the old five-second delay",()=>{
 const g=complete();g.afterManualHangup(10020);
 assert.deepEqual(scan(g,10100,24000),[]);
 g.afterManualHangup(24050);
 scan(g,24100,24800,empty);
 assert.deepEqual(scan(g,24800,27000),[[25300,24800]]);
});
test("a glance away, a stalled stream, a restart and out-of-order frames are not exits",()=>{
 const g=complete();
 scan(g,10100,10500,empty);
 assert.deepEqual(scan(g,10500,11000),[]);
 scan(g,11000,11400,empty);
 g.interrupted();
 g.update([],11400);g.update([],11300);g.update([],NaN);
 g.update([],16400);
 assert.deepEqual(scan(g,16500,22000),[]);
});
test("no new microphone on motionless frames, groups, no landmarks or short walk-bys",()=>{
 for(const scene of [()=>[{...box,gap:.1}],group,()=>[box],()=>[{...box,gap:NaN}]]){
   const g=complete();
   scan(g,10100,10800,empty);
   assert.deepEqual(scan(g,10800,13800,scene),[]);
   scan(g,13800,14600,empty);
   assert.deepEqual(scan(g,14600,15000),[]);
   assert.deepEqual(scan(g,15000,15700,empty),[]);
 }
});
test("two unanswered automatic calls still suppress a third; history ages out",()=>{
 const g=complete(false);scan(g,10100,10800,empty);
 assert.deepEqual(scan(g,10800,12500),[[11300,10800]]);
 g.finishGreeting(16000,false);scan(g,16100,16800,empty);
 assert.deepEqual(scan(g,16800,23000),[]);
 assert.equal(g.limited(129999),true);
 assert.equal(g.limited(130000),false);
 assert.deepEqual(scan(g,131000,132500),[[131500,131000]]);
});
test("fresh frames only and no automatic wake while closing or within the service interval",()=>{
 const g=complete();scan(g,10100,10800,empty);
 assert.deepEqual(scan(g,10800,12400,guest,false,100,Infinity),[]);
 assert.deepEqual(scan(g,12400,14600,guest,false,100,13000),[[13000,10800]]);
 g.finishGreeting(14000,true);scan(g,14600,15400,empty);
 const calls=scan(g,15400,19200);
 assert.equal(calls.length,1);assert.ok(calls[0][0]>=17000);
});
test("typical camera cadence and intermittent landmark checks",()=>{
 for(const step of [80,100,130,160,200]){
   const g=complete();scan(g,10100,11100,empty,false,step);
   let verifyAt=-Infinity,checking=false,calls=[];
   for(let t=11200;t<13600;t+=step){
     const verify=checking&&t>=verifyAt;
     if(verify)verifyAt=t+175;
     const r=g.update(verify?guest(t):[box],t);
     checking=r.status==="approaching";
     if(r.wake)calls.push(t-r.arrivalAt);
   }
   assert.equal(calls.length,1);
   assert.ok(calls[0]>=420 && calls[0]<=850,calls[0]);
 }
});

test("wake confirms the central visitor rather than a larger moving bystander; ties wait",()=>{
  const gate=new FaceWakeGate();
  const side={...box,width:.38,cx:.76};
  const scenes=t=>[{...side,gap:.15+.11*Math.sin(t*.01)}, {...box,gap:.04}];
  assert.deepEqual(scan(gate,0,1800,scenes),[]);
  const ties=t=>[{...guest(t)[0],cx:.41},{...guest(t)[0],cx:.59}];
  assert.deepEqual(scan(gate,1800,3800,ties),[]);
  let started=0;
  for(let t=3800;t<5600;t+=100){
    const faces=[side,...guest(t)];
    const result=gate.update(t%200?faces:faces.reverse(),t);
    if(result.wake){started++;assert.equal(result.candidate.cx,.5);}
  }
  assert.equal(started,1);
});

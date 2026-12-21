import test from "node:test";
import assert from "node:assert/strict";
import {DeskLipClock} from "../lib/nubo-v5-timing.ts";
const mode = (clock,ms)=>clock.sample(ms,0,false).mode;
const ask = (clock,ms=0)=>clock.beginLookup("pms_check_availability",ms);

test("long PMS waits loop past four seconds and stop at the real result",()=>{
 const clock=new DeskLipClock(true);
 const finish=ask(clock);
 for(const ms of [100,3900,4010,5400,12000,23000]) assert.equal(mode(clock,ms),"check");
 finish(24000);
 assert.equal(mode(clock,24001),"listen");
 assert.equal(clock.pending,false);
});
test("parallel results and late disposers do not steal a new search",()=>{
 const c=new DeskLipClock(true);
 const a=ask(c),b=c.beginLookup("research_now",100);
 a(1200);a(1210);assert.equal(mode(c,1300),"check");
 c.guest();assert.equal(mode(c,1350),"listen");
 const stop=ask(c,1400);b(1500);
 assert.equal(mode(c,6100),"check");
 stop(6500);assert.equal(mode(c,6501),"listen");
});
test("subtitle heard in the recording works even when split before a tool",()=>{
 const c=new DeskLipClock(true);c.guest();
 ["不好意思，","我正在","確","認現在的空房。"].forEach((word,i)=>c.caption(word,undefined,undefined,100*i));
 assert.equal(mode(c,330),"check");assert.equal(c.pending,false);
 assert.equal(c.sample(460,.06,true).mode,"speak");
 assert.equal(mode(c,2000),"check");assert.equal(mode(c,12300),"check");
 c.caption("已經查到結果。",0,900,12600);
 assert.equal(mode(c,12630),"listen");
});
test("a status never claims an open-ended search and does not create a tool",()=>{
 const c=new DeskLipClock(true);
 c.caption("對，還在確認中，馬上給您最準確的狀況喔。",0,1000,0);
 assert.equal(mode(c,9000),"check");assert.equal(mode(c,16001),"listen");
 assert.equal(c.pending,false);
 const finish=ask(c,19000);
 assert.equal(mode(c,48999),"check");
 assert.equal(mode(c,49000),"listen");finish(49001);assert.equal(mode(c,49010),"listen");
});
test("a real result, including an error, retires the prior spoken cue",()=>{
 const c=new DeskLipClock(true);c.caption("正在確認現在的空房",0,1000,0);
 const finish=ask(c,500);finish(2300);
 assert.equal(mode(c,2400),"listen");
});
test("quick result remains visible momentarily unless NUBO responds",()=>{
 const c=new DeskLipClock(true);c.guest();ask(c)(50);
 assert.equal(mode(c,60),"check");assert.equal(c.sample(130,.1,true).mode,"speak");
 assert.equal(mode(c,600),"listen");
});
test("guest interruption, hangup and late arrival clear everything",()=>{
 const c=new DeskLipClock(true);const end=ask(c);
 c.reset();end(10);assert.equal(mode(c,20),"listen");
 c.caption("我來幫您查詢",0,1000,1000);assert.equal(mode(c,1400),"check");
 c.guest();assert.equal(mode(c,1410),"listen");
});
test("ordinary replies and non-lookup actions do not wear the headset",()=>{
 const c=new DeskLipClock(true);
 for(const phrase of ["歡迎光臨，請問幾位？","我已經幫您確認過了","我無法幫您查詢","請您確認訂單資料","請問要查房嗎？","您的訂單已確認","需要幫忙嗎？"]){
   c.guest();c.caption(phrase,0,1000,100);assert.equal(mode(c,350),"listen",phrase);
 }
 assert.equal(c.beginLookup("notify_arrival_intent",400),undefined);
 assert.equal(c.beginLookup("google_home_light",400),undefined);
});
test("status switches to mouth motion during playback and back if still busy",()=>{
 const c=new DeskLipClock(true);c.guest();ask(c);
 assert.equal(mode(c,1000),"check");assert.equal(c.sample(1200,.09,true).mode,"speak");
 assert.equal(c.sample(1250,0,true).mode,"speak");assert.equal(mode(c,1620),"check");
});
test("secondary languages can bridge the gap before the actual lookup",()=>{
 for(const phrase of ["Let me check your reservation.","ただいま確認中です。","확인 중입니다","Đang kiểm tra"]){
   const c=new DeskLipClock(true);c.caption(phrase,0,900,0);assert.equal(mode(c,1400),"check",phrase);
 }
});
test("room X1 timing, disabling the seated view and ordinary gestures stay unchanged",()=>{
 const c=new DeskLipClock();ask(c);assert.equal(mode(c,100),"check");
 assert.equal(mode(c,4100),"listen");assert.equal(c.pending,true);
 c.reset();c.caption("我正在確認現在的空房。",0,800,5000);assert.equal(mode(c,5900),"listen");
 const desk=new DeskLipClock(true);ask(desk);
 assert.equal(desk.sample(800,0,false,false).mode,"listen");
});

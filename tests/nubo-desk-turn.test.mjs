import {test} from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {deskFloor,deskSignals,deskIntent} from "../lib/nubo-desk-turn.ts";
import {DeskMicrophone} from "../lib/nubo-desk-microphone.ts";
import {DeskSpeech} from "../lib/nubo-desk-speech.ts";
import {attachLiveLanguage,setDeskFloor} from "../lib/nubo-live-language-server.ts";

const face={cx:.5,cy:.48,width:.34,height:.4,gap:.01};
function mock(t,muted=false){
  t.mock.timers.enable({apis:["Date","setTimeout"]});
  const player={muted}, cues=[],states=[];
  let cut=0;
  const floor=deskFloor({now:Date.now,player,interrupt(){cut++},signal(mode){cues.push(mode)},state:s=>states.push(s)});
  t.after(()=>floor.close());
  return {floor,cues,player,states,tick:ms=>t.mock.timers.tick(ms),cut:()=>cut};
}
test("hold silences output synchronously, double release is harmless, continuation after 1s",t=>{
  const {floor,player,tick,cues,cut}=mock(t);
  const mic=new DeskMicrophone(new DeskSpeech("smart",[face]),()=>{});
  mic.floor=floor;floor.remote(.04);mic.hold(true);
  assert(player.muted);assert.equal(cut(),1);
  tick(2300);assert.deepEqual(cues,["listen"]);floor.input("嗯，請繼續。");
  mic.hold(false);tick(145);mic.hold(false);tick(854);assert(player.muted);
  tick(1);assert.equal(player.muted,false);assert.deepEqual(cues,["listen","resume"]);
  mic.stop();tick(10000);assert.equal(cues.length,2);
});
test("the last real voice sample extends quiet period, including a pause inside a sentence",t=>{
  const {floor,tick,player,cues}=mock(t);
  floor.output();floor.sample(true,true);tick(30);floor.sample(true,true);
  assert(player.muted);floor.input("我要");
  for(let i=0;i<43;i++){tick(30);floor.sample(true,true)}
  tick(810);floor.sample(true,true);floor.input("改問早餐時間");
  tick(999);assert(player.muted);tick(1);
  assert(!player.muted);assert.deepEqual(cues,["listen","latest"]);
});
test("a silent face or a loud bystander is not a barge-in",t=>{
  const {floor,cues,player,tick}=mock(t);
  const s=new DeskSpeech("smart",[face]);
  for(let i=0;i<15;i++){
    const now=Date.now();
    floor.remote(.09);
    s.observe([face,{...face,cx:.8,width:.18,gap:i%2?.15:.01}],now,now);
    floor.sample(s.sample(.11,now)==="passing",s.voiceNow(now));tick(80);
  }
  floor.sample(true,true);tick(30);floor.sample(false,false);
  assert(!player.muted);assert.deepEqual(cues,[]);
});
test("primary mouth movement with speech interrupts; no lip-only trigger",t=>{
  const {floor,cues,tick,player}=mock(t);
  const s=new DeskSpeech("smart",[face]);
  for(const [gap,rms] of [[.02,0],[.16,0],[.12,.06],[.12,.05]]){
    floor.output();const now=Date.now();
    s.observe([{...face,gap}],now,now);
    floor.sample(s.sample(rms,now)==="passing",s.voiceNow(now));tick(30);
    if(!rms)assert(!player.muted);
  }
  floor.input("請接著說");tick(1001);
  assert.deepEqual(cues,["listen","resume"]);
});
test("stop remains silent until a fresh request and never resumes a replaced topic",t=>{
  const {floor,tick,player,cues}=mock(t);
  floor.output();floor.input("先等一下");tick(5000);
  assert(player.muted);assert(floor.quiet());assert.deepEqual(cues,["listen","wait"]);
  floor.input("我改問別的，退房幾點？");tick(1000);
  assert(!player.muted);assert.deepEqual(cues,["listen","wait","listen","latest"]);
});
test("a fast second press cancels the first resume; hangup cancels everything",t=>{
  const {floor,tick,cues,player}=mock(t);
  floor.output();floor.press(true);floor.press(false);tick(780);floor.press(true);
  tick(500);floor.input("不要講了");floor.press(false);tick(750);floor.close();tick(22000);
  assert(!player.muted);assert.deepEqual(cues,["listen"]);
});
test("tap with no preceding speech does not start a story; preserves external mute",t=>{
  const {floor,tick,player,cues}=mock(t,true);
  floor.press(true);floor.press(false);tick(1000);assert(player.muted);
  assert.deepEqual(cues,["listen","ready"]);floor.close();assert(player.muted);
});
test("a lost release does not strand the user in silent playback",t=>{
  const {floor,tick,player}=mock(t);floor.press(true);tick(12000);tick(1000);assert(!player.muted)
});
test("follow-ups and corrections take precedence over a polite acknowledgment",()=>{
 for(const q of ["嗯","好，你繼續","繼續講","go on","請繼續","はい","請接著說"])assert.equal(deskIntent(q),"resume",q);
 for(const q of ["等等","我還沒講完","暫停","先停一下","先等一下","stop","請等一下","我想要"])assert.equal(deskIntent(q),"wait",q);
 for(const q of ["嗯，換一題","先等一下，我是問明天","不要繼續講，我想問別的","好，那早餐呢","退房時間是幾點","不是一晚，是兩晚","Actually, I'm asking for the checkout time"])assert.equal(deskIntent(q),"latest",q);
});
test("only a desk owned by this call may send ordered fixed signals",()=>{
  const ws=new EventEmitter();ws.readyState=1;const sent=[];
  ws.send=x=>sent.push(JSON.parse(x));ws.close=()=>ws.emit("close");ws.terminate=ws.close;
  const desk=attachLiveLanguage("trial","none",()=>ws,"desk","zh",true);
  const room=attachLiveLanguage("room","none",()=>ws,"201","zh");
  assert(!setDeskFloor(room,"201","listen",1));assert(!setDeskFloor(desk,"other","listen",1));
  assert(!setDeskFloor(desk,"desk","__proto__",1));assert(!setDeskFloor(desk,"desk","speak",1));
  assert(setDeskFloor(desk,"desk","listen",2));assert(setDeskFloor(desk,"desk","latest",4));
  assert(!setDeskFloor(desk,"desk","listen",3));assert(!setDeskFloor(desk,"desk","resume",4));
  assert.deepEqual(sent.map(x=>x.content),[deskSignals.listen,deskSignals.latest]);
  ws.close();assert(!setDeskFloor(desk,"desk","listen",5));
});

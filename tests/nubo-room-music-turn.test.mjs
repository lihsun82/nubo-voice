import assert from "node:assert/strict";
import test from "node:test";
import { musicShortcut, roomMusicTurn } from "../lib/nubo-room-music-turn.ts";

test("room voice recognizes explicit music controls, never a generic continue or a quoted command",()=>{
  for(const s of ["音樂繼續撥放", "音樂繼續播放。", "幫我繼續播剛才那首", "請繼續播放音樂", "接著播", "resume music","继续播放音乐"]) {
    assert.equal(musicShortcut(s),"resume",s);
  }
  for(const s of ["換歌曲", "換歌", "換一首","下一首歌", "請幫我換一首歌", "next track"]) assert.equal(musicShortcut(s),"next",s);
  for(const s of ["繼續", "繼續說", "先不要繼續播放", "繼續播放嗎", "下一首？", "「換歌曲」", "換成周杰倫的晴天", "換一首爵士樂", "你聽得懂換歌嗎", "繼續播放如何設定"]) assert.equal(musicShortcut(s),null,s);
});

function harness(t){
  t.mock.timers.enable({apis:["setTimeout"]});
  const calls=[];
  let has=true;
  const turn=roomMusicTurn(()=>has,async cmd=>{calls.push(cmd);return {ok:true};});
  return {calls,turn,tick:ms=>t.mock.timers.tick(ms),setTrack:value=>{has=value;}};
}

test("music request after hotel Q&A reuses the original and never executes duplicate model tools",async t=>{
  const {calls,turn,tick}=harness(t);
  turn.input("幾點退房？");
  turn.reply();
  turn.input("音樂繼續");
  turn.input("撥放");
  tick(1500);
  await turn.execute("open_youtube",{query:"繼續撥放"});
  await turn.execute("control_youtube",{action:"resume"});
  assert.deepEqual(calls,[{name:"control_youtube",args:{action:"resume"}}]);
  turn.reply();
  turn.input("換歌曲");
  await turn.execute("open_youtube",{query:"換歌曲"});
  tick(2200);
  assert.deepEqual(calls.slice(1),[{name:"control_youtube",args:{action:"next"}}]);
});

test("specific replacement wins over interim transcript, hangup and unpair cancel local action",async t=>{
  const {turn,tick,calls,setTrack}=harness(t);
  turn.input("換歌曲");
  setTrack(false);
  tick(2000);
  setTrack(true);
  assert.equal(calls.length,0);
  turn.reply();
  turn.input("換一首");
  tick(300);
  turn.input("王菲的紅豆");
  tick(1600);
  assert.equal(calls.length,0);
  await turn.execute("open_youtube",{query:"王菲 紅豆"});
  assert.equal(calls[0].args.query,"王菲 紅豆");
  turn.reply();
  turn.input("音樂繼續播");
  turn.dispose();
  tick(2000);
  const next=roomMusicTurn(()=>true,async c=>calls.push(c));
  next.input("下一首");
  next.dispose();
  tick(2000);
  assert.equal(calls.length,1);
});

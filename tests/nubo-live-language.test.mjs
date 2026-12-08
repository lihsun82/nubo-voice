import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { attachLiveLanguage, setLiveLanguage } from "../lib/nubo-live-language-server.ts";
import { LIVE_LANGUAGE_RULE, LIVE_TURN_RULE, liveReplyLanguage } from "../lib/nubo-live-language.ts";

const guest = (delta, event_id, start_ms=0) =>
  ({ type: "session.input_transcript.delta", delta, event_id, start_ms, end_ms: start_ms + 200 });
const answer = { type: "session.output_transcript.delta", delta: "歡迎光臨。" };

test("automatic language follows audio from the first word with no second instruction", () => {
  assert.match(LIVE_LANGUAGE_RULE, /first word/);
  assert.match(LIVE_LANGUAGE_RULE, /Taiwanese Hokkien/);
  assert.match(LIVE_TURN_RULE, /一秒內/);
  assert.match(LIVE_TURN_RULE, /おはようございます/);
  assert.match(LIVE_TURN_RULE, /私はですね/);
  assert.match(LIVE_TURN_RULE, /先讓對方說完/);
  assert.equal(liveReplyLanguage("私"),null);
  assert.equal(liveReplyLanguage("私はリー"),"ja");
  assert.equal(liveReplyLanguage("おはよう"),"ja");
  assert.equal(liveReplyLanguage("Hel"),null);
  assert.equal(liveReplyLanguage("Hello"),"en");
});

test("follow clear first turns and explicit language requests; avoid weak cues", () => {
  for (const [lang,examples] of [
    ["ja", ["私はリーですね","こんにちは","すみません","チェックインしたいです","予約があります","Japanese, please","請用日文回答"]],
    ["en", ["Hi","Hello, I'm Lee","I'm Lee","My name is Lee","Good morning","Where is the lift?","Can I check in?","What time is checkout?","I have a reservation","請用英文回答","英語でお願いします。"]],
    ["zh", ["請問 Wi-Fi 怎麼連？","我想 check in","請問幾點退房？","你好","請用中文回答"]],
    ["ko", ["안녕하세요"]], ["vi", ["Xin chào"]], ["nan",["我欲歇睏三點鐘。"]],
    [null,["","......","201","NUBO","Wi-Fi","QR code","OK","LINE","Lee","李先生","私","今日","請用"]],
  ]) for (const text of examples) assert.equal(liveReplyLanguage(text),lang,text);
});

test("trusted sideband uses only its own session and ignores audio, malformed data and tool output", () => {
  const ws = new EventEmitter();
  ws.readyState = 1;
  const sent = [];
  ws.send = text => sent.push(JSON.parse(text));
  ws.close = () => {ws.readyState=3;ws.emit("close")};
  ws.terminate = ws.close;
  let url, auth;
  const handle = attachLiveLanguage("example/id","test-only",(u,opts) => {
    url=u;auth=opts.headers.Authorization;return ws;
  }, "paired-A");
  assert.equal(url,"wss://api.openai.com/v1/live/sessions/example%2Fid/attach");
  assert.equal(auth,"Bearer test-only");
  const emit = obj => ws.emit("message",Buffer.from(JSON.stringify(obj)),false);
  emit({type:"session.input_audio.delta",delta:"こんにちは"});
  emit({type:"response.event",event:guest("Hello","wrong")});
  ws.emit("message",Buffer.from("transcript.delta!"),false);
  emit(answer);
  assert.equal(sent.length,0);
  emit(guest("私はリーですね","one"));
  emit(guest("私はリーですね","one"));
  emit({type:"session.output_transcript.delta",delta:"おは"});
  // Late input while the response is already on the wire must not interrupt.
  emit(guest("おはようございます","late",2200));
  emit(guest("Hello, I'm Lee","two",4200));
  emit(guest("今仔日敢有空房？","three",6200));
  emit(guest("請用中文回答","four",8200));
  assert.deepEqual(sent,[]);
  assert.equal(setLiveLanguage(handle,"other-device","ja"),false);
  assert.equal(setLiveLanguage(handle,"paired-A","ja"),true);
  assert.equal(setLiveLanguage(handle,"paired-A","nan"),true);
  emit(guest("請問幾點退房？","normalized",11000));
  assert.equal(setLiveLanguage(handle,"paired-A","auto"),true);
  assert.equal(sent.length,3);
  assert.match(sent[0].content,/Japanese/);
  assert.match(sent[1].content,/Taiwanese Hokkien/);
  assert.match(sent[2].content,/Resume following/);
  for (const msg of sent) {
    assert.equal(msg.type, "session.instructions.append");
    assert.equal(msg.delegation_id, null);
    assert.doesNotMatch(msg.content,/リー|Lee|退房|空房/);
  }
  emit({type:"session.closed"});
  assert.equal(ws.readyState,3);
  assert.equal(setLiveLanguage(handle,"paired-A","auto"),false);
  assert.doesNotThrow(()=>attachLiveLanguage(null,"unused",()=>assert.fail()));
});

test("Taiwanese hotel speech, romanization and direct requests switch without treating Mandarin as Taiwanese", () => {
  for (const text of ["今仔日敢有空房？","阮欲蹛兩暝","我欲歇睏","這間一暝偌濟錢？","便所佇佗位？","停車場按怎行？",
    "恁遮有早餐無？","明仔載幾點退房？","台語","請用臺灣台語回答","你會曉講台語無？","Lí hó","Guá beh tī chia"]) {
    assert.equal(liveReplyLanguage(text),"nan",text);
  }
  for (const text of ["我沒有說台語，請問幾點退房？","這馬路附近有什麼好吃的？","拍謝，我想訂房","我想住一晚","請用國語回答","我的房間這馬桶壞掉了"]) {
    assert.equal(liveReplyLanguage(text),"zh",text);
  }
  assert.equal(liveReplyLanguage("My name is Li Ho."),"en");
  assert.equal(liveReplyLanguage("201"),null);
});

test("per-call manual limit survives incoming transcripts and resets on a new call", () => {
  for (let run = 0; run < 2; run++) {
    const ws = new EventEmitter();
    ws.readyState = 1;
    const sent = [];
    ws.send = text => sent.push(JSON.parse(text));
    const handle = attachLiveLanguage("mock","test",()=>ws,"paired");
    for (let i = 0; i < 64; i++) {
      assert.ok(setLiveLanguage(handle,"paired",i % 2 ? "en" : "zh"));
      ws.emit("message",Buffer.from(JSON.stringify(guest("今仔日敢有空房？",String(i)))),false);
    }
    assert.equal(setLiveLanguage(handle,"paired","auto"),false);
    assert.equal(sent.length,64);
    ws.emit("close");
  }
});

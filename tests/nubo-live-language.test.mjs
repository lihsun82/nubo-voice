import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { attachLiveLanguage, trackLiveLanguage } from "../lib/nubo-live-language-server.ts";
import { liveReplyLanguage } from "../lib/nubo-live-language.ts";

const guest = (delta, event_id, start_ms=0) =>
  ({ type: "session.input_transcript.delta", delta, event_id, start_ms, end_ms: start_ms + 200 });
const answer = { type: "session.output_transcript.delta", delta: "歡迎光臨。" };

test("first clear fragment selects the spoken answer before output, without replaying guest text", () => {
  const sent = [];
  const read = trackLiveLanguage(s => sent.push(JSON.parse(s)));
  read(answer);
  read(guest("私", "a"));
  assert.equal(sent.length,0);
  read(guest("はリー", "b"));
  assert.match(sent[0].content, /Japanese/);
  read(guest("ですね", "c"));
  read(guest("ですね", "c"));
  read(answer);
  read(guest("Hello", "d"));
  assert.match(sent[1].content, /English/);
  read(guest(", I'm Lee.", "e"));
  read(answer);
  read(guest("請問幾點退房", "f"));
  assert.match(sent[2].content, /Taiwan Mandarin/);
  assert.equal(sent.length,3);
  for (const msg of sent) {
    assert.equal(msg.type, "session.instructions.append");
    assert.equal(msg.delegation_id, null);
    assert.doesNotMatch(msg.content,/リー|Lee|退房/);
  }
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

test("a pause separates guest turns, repeated fragments and filler don't start a reply", () => {
  const sent = [];
  const read = trackLiveLanguage(x => sent.push(JSON.parse(x).content));
  read(guest("Hel", "a"));
  read(guest("lo", "b",200));
  read(guest("こんにちは", "c",2200));
  read(guest("lo", "b",200));
  read(answer);
  read(guest("201", "d",4000));
  read(guest("こんにちは", "e",6000));
  assert.equal(sent.length,2);
  assert.match(sent[0],/English/);
  assert.match(sent[1],/Japanese/);
});

test("trusted sideband uses only its own session and ignores audio, malformed data and tool output", () => {
  const ws = new EventEmitter();
  ws.readyState = 1;
  const sent = [];
  ws.send = text => sent.push(JSON.parse(text));
  ws.close = () => {ws.readyState=3;ws.emit("close")};
  ws.terminate = ws.close;
  let url, auth;
  attachLiveLanguage("example/id","test-only",(u,opts) => {
    url=u;auth=opts.headers.Authorization;return ws;
  });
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
  assert.equal(sent.length,1);
  assert.match(sent[0].content,/Japanese/);
  emit({type:"session.closed"});
  assert.equal(ws.readyState,3);
  assert.doesNotThrow(()=>attachLiveLanguage(null,"unused",()=>assert.fail()));
});

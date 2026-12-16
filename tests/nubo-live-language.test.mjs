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

test("latest short greeting and Taigi requests beat preceding text, including adjacent clauses",()=>{
  for(const [text,expected] of [
    ["請問幾點退房？こんにちは","ja"],["こんばんは。今仔日敢有空房？","nan"],
    ["こんにちは，請問幾點退房","zh"],["請問幾點退房，Hello","en"],
    ["閩南語","nan"],["請用閩南語回答","nan"],["改講臺灣閩南語","nan"],
    ["请用闽南语回答","nan"],["食飽未","nan"],["咱來講台語","nan"],
    ["汝好","nan"],["你飽未？","nan"],["tsia̍h-pá-buē","nan"],
    ["請用日文回答，現在幾點","ja"],["我不會講閩南語","zh"],
    ["沒有說閩南語，請問幾點退房","zh"],["請問怎麼說こんにちは","zh"],
    ["李先生",null],["Wi-Fi",null],["201",null]
  ]) assert.equal(liveReplyLanguage(text),expected,text);
});

function languageSocket(initial="zh") {
  const socket=new EventEmitter();
  const sent=[];
  socket.readyState=1;
  socket.send=t=>sent.push(JSON.parse(t));
  socket.close=()=>{socket.readyState=3; socket.emit("close")};
  socket.terminate=socket.close;
  const handle=attachLiveLanguage("test","offline",()=>socket,"desk",initial);
  const emit=event=>socket.emit("message",Buffer.from(JSON.stringify(event)),false);
  return {sent,emit,handle,socket};
}

test("silent cues on the first clear fragment, never a second reply, tool call, raw transcript or replay",()=>{
  const {sent,emit,socket}=languageSocket();
  emit(guest("你好","0",0));
  emit({...answer,end_ms:1200});
  emit(guest("こ","1",1300));
  assert.equal(sent.length,0);
  emit(guest("んに","2",1500));
  assert.match(sent[0].content,/Japanese/);
  emit(guest("んに","2",1500));
  emit(guest("ちは","3",1700));
  emit({...answer,end_ms:2700});
  emit(guest("Hello","old",2000));
  emit(guest("201","4",2800));
  emit(guest("Wi-Fi","5",3800));
  assert.equal(sent.length,1);
  emit(guest("今仔","6",4800));
  emit(guest("日敢有空房","7",5000));
  assert.match(sent[1].content,/Taiwanese Hokkien/);
  emit(guest("有空房","8",6100));
  assert.equal(sent.length,2);
  emit(guest("請問幾點退房？","9",7500));
  emit(guest("Hello, I'm Leo","10",8300));
  emit(guest("안녕하세요","11",9600));
  emit(guest("Xin chào","12",10800));
  assert.deepEqual(sent.map(s=>s.content.split(": ")[1].split(".")[0]),
    ["Japanese (日本語)","Taiwanese Hokkien","Taiwan Mandarin","English","Korean","Vietnamese"]);
  for(const m of sent) {
    assert.equal(m.type,"session.thinking.append");
    assert.equal(m.delegation_id,null);
    assert.doesNotMatch(m.content,/Leo|こんにちは|退房|空房|Wi-Fi|201/);
  }
  emit({type:"session.closed"});
  assert.equal(socket.readyState,3);
});

test("ignore missing timestamps, echo after output, manual Taigi ambiguity, and stop optional cues on rejection",()=>{
  const {sent,emit,handle,socket}=languageSocket("nan");
  emit({...guest("Hello","bad"),start_ms:undefined});
  emit(guest("房間多少錢？","1",0));
  emit({type:"response.event",event:guest("hello","2",200)});
  emit(guest("請問早餐","3",1000));
  assert.equal(sent.length,0);
  emit(guest("こんにちは","4",2000));
  assert.equal(sent.length,1);
  emit({type:"error",error:{client_event_id:sent[0].event_id}});
  emit(guest("用閩南語回答","5",3000));
  assert.equal(sent.length,1);
  assert.equal(setLiveLanguage(handle,"desk","nan"),true);
  assert.equal(sent[1].type,"session.instructions.append");
  assert.equal(socket.readyState,1);
  socket.close();
});

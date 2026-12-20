import {test} from "node:test";
import assert from "node:assert/strict";
import {LIVE_OPTIONS,STUDIO,WEB_DEFAULTS,STYLE,voiceDirections,replyPace,TIMBRES} from "../lib/nubo-web-voice.ts";
import {renderMotif} from "../lib/nubo-signature-tone.ts";
import {sampleSession} from "../lib/nubo-voice-demo.ts";

test("old clients keep pacing and instructions, without optional effects",()=>{
  const {studio,...legacy}=WEB_DEFAULTS;
  assert.deepEqual(voiceDirections(legacy),voiceDirections(WEB_DEFAULTS));
  assert.deepEqual(replyPace(legacy,true),{speech_eagerness:"low"});
  assert.deepEqual(replyPace(legacy,false),{});
  assert.equal(STUDIO.motif.enabled,false);
  assert.equal(STUDIO.hum.enabled,false);
  assert.doesNotMatch(voiceDirections(legacy).join(""),/哼|努波/);
});
test("48 selectable voices and seven isolated samples, without guest data, tools or storage",()=>{
  assert.equal(Object.keys(LIVE_OPTIONS).length,48);
  for(const voice of Object.keys(LIVE_OPTIONS)){
    for(const sample of ["zh","nan","ja","en","vi","ko","hum"]){
      const session=sampleSession({...WEB_DEFAULTS,voice},sample);
      assert.equal(session.audio.output.voice,voice);
      assert.equal(session.store,false);
      assert.equal(session.model,"gpt-live-1.1");
      assert.ok(!session.delegation && !session.tools && session.input.length===(sample==="hum"?2:1));
      assert.equal(session.input.at(-1).role,"developer");
      assert.equal(session.input.at(-1).content[0].text.includes("哼"),sample==="hum");
    }
  }
});
test("prosody, pronunciation, on-demand hum and separate timing reach the conversation",()=>{
  const s=structuredClone(WEB_DEFAULTS);
  for(const {key,label} of STYLE) {
    s.studio.style[key]=2;
    assert.ok(voiceDirections(s).join("").includes(label));
  }
  s.studio.brand="syllables";s.studio.manner="calm";
  Object.assign(s.studio.hum,{enabled:true,seconds:3,shape:"rise",syllable:"la"});
  const prompt=voiceDirections(s).join("");
  assert.match(prompt,/努波/);assert.match(prompt,/安定舒緩/);
  assert.match(prompt,/明確.*啦.*3 秒.*逐音上行/);
  assert.doesNotMatch(voiceDirections(s,true).join(""),/輕哼/);
  s.studio.desk="high";s.studio.room="low";
  assert.deepEqual(replyPace(s,true),{speech_eagerness:"high"});
  assert.deepEqual(replyPace(s,false),{speech_eagerness:"low"});
});
test("motifs are deterministic, bounded and distinct, with silent endpoints",()=>{
  const source={...STUDIO.motif,volume:100,notes:[0,2,4,6,8,10,12,14]};
  const seen=new Set();
  for(const timbre of Object.keys(TIMBRES)){
    const m={...source,timbre};
    const data=renderMotif(m);
    assert.ok(data.length<3.3*24000 && data.every(x=>Math.abs(x)<1));
    assert.equal(Math.abs(data[0])+Math.abs(data.at(-1)),0);
    assert.deepEqual(data,renderMotif(m));
    seen.add(data[300]);
    assert.ok(renderMotif({...m,bpm:180}).length<data.length);
    assert.ok(Math.abs(renderMotif({...m,volume:50})[300]-data[300]*.5)<1e-6);
  }
  assert.equal(seen.size,4);
  for(const notes of [[],[0],[1,1.5],[-1,2],[0,15],Array(9).fill(0)])assert.throws(()=>renderMotif({...source,notes}));
});

test("live calls use the saved singing mode but previews and the welcome stay separate",()=>{
  const active=structuredClone(WEB_DEFAULTS);
  Object.assign(active.studio.hum,{enabled:true,shape:"wave",seconds:4,syllable:"mm"});
  active.voice="gleam";
  const main=voiceDirections(active).join("\n");
  assert.match(main,/唱首歌給我聽.*約 4 秒.*高低交替/);
  assert.match(main,/哼一段.*「嗯」輕哼約 4 秒/);
  assert.doesNotMatch(voiceDirections(active,true).join(""),/唱首歌|哼一段/);
  const greeting=sampleSession(active,"zh"),sample=sampleSession(active,"hum");
  assert.doesNotMatch(JSON.stringify(greeting),/即興短歌|唱首歌|輕哼/);
  assert.match(sample.input.at(-1).content[0].text,/「嗯」輕哼約 4 秒.*高低交替/);
  assert.equal(sample.audio.output.voice,"gleam");
  assert.doesNotMatch(JSON.stringify(sample),/唱首歌給我聽/);
  active.studio.hum.enabled=false;
  assert.doesNotMatch(voiceDirections(active).join(""),/唱首歌|哼一段|即興短歌/);
});

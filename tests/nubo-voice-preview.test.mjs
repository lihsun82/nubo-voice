import {test} from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {previewAudio} from "../lib/nubo-voice-demo.ts";
import {WEB_DEFAULTS} from "../lib/nubo-web-voice.ts";
import {previewBuffer,maxPreviewBytes} from "../lib/nubo-preview-pcm.ts";
import {playPreview} from "../lib/nubo-preview-player.ts";

const pcm=Buffer.alloc(4800);
for(let i=0;i<2400;i++)pcm.writeInt16LE(Math.round(Math.sin(i*.05)*1800),i*2);
test("split packets reconstruct the exact same playable WAV, even across byte boundaries",()=>{
  const buf=previewBuffer();
  assert.equal(buf.push(pcm.subarray(0,1)),undefined);
  const a=buf.push(pcm.subarray(1,2501));
  const b=buf.push(pcm.subarray(2501));
  assert.equal(a.length+b.length,2400);
  assert.equal(b[0],pcm.readInt16LE(2500)/32768);
  const wav=Buffer.from(buf.finish());
  assert.equal(wav.toString("ascii",0,4),"RIFF");
  assert.equal(wav.readUInt32LE(24),24000);
  assert.equal(wav.readUInt32LE(40),4800);
  assert.deepEqual(wav.subarray(44),pcm);
  const z=previewBuffer();
  z.push(Buffer.alloc(4800));
  assert.throws(()=>z.finish());
  assert.throws(()=>previewBuffer().push(Buffer.alloc(maxPreviewBytes+1)));
  const odd=previewBuffer();
  odd.push(Buffer.concat([pcm,Buffer.alloc(1)]));
  assert.throws(()=>odd.finish());
});
function connection(id="hum"){
  const ws=Object.assign(new EventEmitter(),{readyState:1,bufferedAmount:0,
    sent:[],send(raw){this.sent.push(JSON.parse(raw))},close(){this.readyState=3},terminate(){this.readyState=3}});
  const ctl=new AbortController();
  const chunks=[];
  const result=previewAudio("test",WEB_DEFAULTS,id,ctl.signal,data=>chunks.push(data),()=>ws);
  const event=ev=>ws.emit("message",Buffer.from(JSON.stringify(ev)));
  const audio=b=>event({type:"session.output_audio.delta",delta:b.toString("base64")});
  ws.emit("open");event({type:"session.started"});
  return {ws,result,event,audio,chunks,ctl};
}
test("both previews emit sound before generation ends, skip leading silence and close once",async()=>{
  for(const id of ["hum","zh"]){
    const {ws,audio,result,chunks}=connection(id);
    audio(Buffer.alloc(4800));
    assert.equal(chunks.length,0);
    audio(pcm);
    assert.equal(chunks.length,1);
    assert.deepEqual(Buffer.from(chunks[0]),pcm);
    assert.equal(ws.sent.length,1);
    audio(Buffer.concat(Array.from({length:maxPreviewBytes/4800-1},()=>pcm)));
    const response=await result;
    assert.equal(response.length,maxPreviewBytes+44);
    assert.equal(ws.sent.filter(m=>m.type==="session.close").length,1);
    ws.emit("close");
  }
});
test("no valid preview on cancellation, silence, partial frames or upstream errors",async()=>{
  for(const mode of ["empty","cancel","odd","network"]){
    const {ctl,ws,audio,result,event}=connection();
    if(mode==="cancel")ctl.abort();
    if(mode==="odd")audio(pcm.subarray(1));
    if(mode==="empty"){audio(Buffer.alloc(4800));event({type:"session.closed"});}
    if(mode==="network"){audio(pcm);event({type:"error"});}
    await assert.rejects(result);
    ws.emit("close");
  }
});
test("a silent start gets just one fresh session, a stream with sound never restarts",async t=>{
  t.mock.timers.enable({apis:["Date","setInterval","setTimeout"],now:100});
  const step=()=>new Promise(resolve=>setImmediate(resolve));
  const sessions=[];
  const connect=()=>{
    const ws=Object.assign(new EventEmitter(),{readyState:1,bufferedAmount:0,send(){},terminate(){},close(){}});
    sessions.push(ws);
    queueMicrotask(()=>{ws.emit("open");ws.emit("message",'{"type":"session.started"}')});
    return ws;
  };
  const run=()=>previewAudio("test",WEB_DEFAULTS,"hum",new AbortController().signal,undefined,connect);
  const first=run();await step();
  assert.equal(sessions.length,1);
  t.mock.timers.tick(6501);await step();assert.equal(sessions.length,2);
  sessions[1].emit("message",JSON.stringify({type:"session.output_audio.delta",delta:pcm.toString("base64")}));
  t.mock.timers.tick(1100);assert.equal((await first).length,4844);
  const second=run();await step();t.mock.timers.tick(6501);await step();t.mock.timers.tick(10001);
  await assert.rejects(second);assert.equal(sessions.length,4);
  const third=run();await step();
  sessions[4].emit("message",JSON.stringify({type:"session.output_audio.delta",delta:pcm.toString("base64")}));
  t.mock.timers.tick(6800);await third;assert.equal(sessions.length,5);
  sessions.forEach(ws=>ws.emit("close"));
});
test("player schedules the first frame before EOF, keeps time order and will not replay an interrupted stream",async t=>{
  const starts=[],outputs=[];
  let stopped=0,playing=0,ctl;
  class Context{
    currentTime=0;state="running";
    async resume(){}
    async close(){this.state="closed";stopped++}
    createBuffer(_,n,rate){assert.equal(rate,24000);return {getChannelData:()=>new Float32Array(n),duration:n/rate}}
    createBufferSource(){return {connect(){},disconnect(){},start(at){starts.push(at);queueMicrotask(()=>this.onended())}}}
  }
  globalThis.AudioContext=Context;
  t.after(()=>delete globalThis.AudioContext);
  const opts={headers:{"Content-Type":"audio/pcm;rate=24000"}};
  const run=()=>playPreview(async()=>new Response(new ReadableStream({start(c){ctl=c}}),opts),new AbortController().signal,()=>playing++,clip=>outputs.push(clip));
  const step=()=>new Promise(resolve=>setImmediate(resolve));
  const p=run();await step();
  ctl.enqueue(pcm);await step();
  assert.equal(playing,1);assert.equal(starts.length,1);assert.equal(outputs.length,0);
  ctl.enqueue(pcm);ctl.close();await p;
  assert.ok(starts[1]>=starts[0]+.1);assert.equal(outputs.length,1);
  const p2=run();await step();
  ctl.enqueue(pcm);await step();ctl.error(Error("interrupted"));await assert.rejects(p2);
  assert.equal(outputs.length,1);assert.equal(stopped,2);
  const p3=run();await step();ctl.close();await assert.rejects(p3,/未收到有效語音/);
  assert.equal(playing,2);assert.equal(stopped,3);
});

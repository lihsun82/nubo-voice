import test from "node:test";
import assert from "node:assert/strict";
import { openInstantAudio, preloadInstantAudio } from "../lib/nubo-instant-opening.ts";

test("a Taiwanese call never borrows a cached Hello, even after a Mandarin call", async t => {
  const requested = [];
  t.mock.method(globalThis, "fetch", async url => {
    requested.push(url);
    return {ok:true, arrayBuffer:async()=>new ArrayBuffer(0)};
  });
  let port;
  const node = { connect(next) { return next; }, disconnect() {} };
  const ctx = {
    state:"running", async resume() {}, addEventListener(){}, removeEventListener(){},
    createMediaStreamSource:()=>node, createMediaStreamDestination:()=>({stream:{getTracks:()=>[]}}),
  };
  const globals = {
    window:globalThis,
    OfflineAudioContext:class { async decodeAudioData(){ return {duration:4}; } },
    AudioWorkletNode:class {
      constructor(){ this.port=port={ postMessage(){}, close(){} }; }
      connect(next){ return next; }
      disconnect(){}
    },
  };
  for(const [key,value] of Object.entries(globals)) {
    const before=Object.getOwnPropertyDescriptor(globalThis,key);
    t.after(()=>{ if(before) Object.defineProperty(globalThis,key,before); else delete globalThis[key]; });
    Object.defineProperty(globalThis,key,{value, configurable:true});
  }
  await preloadInstantAudio("nan");
  assert.equal(requested.length,0);
  await preloadInstantAudio("zh");
  for (const [language,early,expected] of [["zh",false,"local"],["nan",false,"cloud"],["nan",true,"guest"]]) {
    const call = await openInstantAudio({ctx,moduleReady:Promise.resolve(true)}, {}, {
      language, autoWake:early, short:true, signal:new AbortController().signal,
      caption:()=>assert.fail("unexpected local greeting"), level(){}, failure:assert.fail,
    });
    if(early) port.onmessage({data:"speech"});
    const mode=await call.select();
    assert.equal(mode,expected);
    if(language==="nan") call.afterRings(mode);
    call.stop();
  }
  assert.equal(requested.length,1);
});

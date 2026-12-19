import test from "node:test";
import assert from "node:assert/strict";
import { openInstantAudio, preloadInstantAudio } from "../lib/nubo-instant-opening.ts";
import { NUBO_SELECTED_GREETINGS } from "../lib/nubo-greetings.ts";
import { getNuboKioskLanguage, resetNuboKioskLanguage, selectNuboKioskLanguage } from "../lib/nubo-kiosk-language.ts";

const prefixes = { zh:"您好", nan:"恁好", en:"Hello", ja:"こんにちは", ko:"안녕하세요", vi:"Xin chào" };

test("manual greetings start in the spoken selection, including when the UI stays Chinese", t => {
  t.after(resetNuboKioskLanguage);
  for (const [language, prefix] of Object.entries(prefixes)) {
    selectNuboKioskLanguage(language);
    const choice = getNuboKioskLanguage();
    assert.equal(choice.preference, language);
    assert.equal(choice.voiceLanguage, language);
    assert.ok(NUBO_SELECTED_GREETINGS[choice.voiceLanguage].startsWith(prefix));
  }
});

test("manual calls bypass Hello clips even with a warm cache and still yield to guests", async t => {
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
  for (const [language,early,expected] of [["zh",false,"cloud"],["zh",true,"cloud"],["nan",false,"cloud"],["nan",true,"cloud"]]) {
    const call = await openInstantAudio({ctx,moduleReady:Promise.resolve(true)}, {}, {
      language, autoWake:early, roomCall:true, signal:new AbortController().signal,
      caption:()=>assert.fail("unexpected local greeting"), level(){}, failure:assert.fail,
    });
    if(early) port.onmessage({data:"speech"});
    const mode=await call.select();
    assert.equal(mode,expected);
    if(language==="nan") call.afterRings(mode);
    call.stop();
  }
  for (const language of Object.keys(prefixes)) {
    for (const [roomCall,autoWake,early] of [[false,false,false],[false,true,false],[false,true,true],[true,false,false],[true,true,false],[true,true,true]]) {
      const call = await openInstantAudio({ctx,moduleReady:Promise.resolve(true)}, {}, {
        language, roomCall, autoWake, selectedLanguage:true, liveWelcome:!roomCall && autoWake,
        signal:new AbortController().signal, caption:assert.fail, level(){}, failure:assert.fail,
      });
      if (early) port.onmessage({data:"speech"});
      const mode=await call.select();
      assert.equal(mode,early && !roomCall ? "guest" : "cloud",language);
      call.afterRings(mode);
      call.stop();
    }
  }
  assert.equal(requested.length,1);
});

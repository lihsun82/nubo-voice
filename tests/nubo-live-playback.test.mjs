import test from "node:test";
import assert from "node:assert/strict";
import { liveLevels, monitorLivePlayback } from "../lib/nubo-live-playback.ts";
import { notifyNuboVoicePhase, syncNuboLivePlaybackPhase } from "../lib/nubo-voice-phase.ts";

function harness() {
  const phases = [], gaps = [];
  const meter = liveLevels(value => phases.push(value), ms => gaps.push(ms));
  const frame = (t, remote = 0, mic = 0) => meter.sample(t, remote, mic, true);
  return { phases, gaps, meter, frame };
}

test("late captions, a click and the welcome do not produce a fake response score", () => {
  const { phases, gaps, meter, frame } = harness();
  frame(0,.07); frame(100,.08);
  frame(500); frame(600,0,.03); frame(700,0,.04);
  meter.caption(750,true);
  frame(800,.08); frame(900);
  assert.deepEqual(phases,[true,false]);
  assert.deepEqual(gaps,[]);
  for (let i=1000;i<1500;i+=100) frame(i);
  frame(1500,.05); frame(1600,.08);
  assert.deepEqual(gaps,[800]);
  assert.deepEqual(phases,[true,false,true]);
});

test("audio, not the transcript timeout, owns the status through sentence pauses", () => {
  const { phases, frame, meter } = harness();
  frame(0); meter.caption(40,true);
  assert.deepEqual(phases,[]);
  frame(100,.02); frame(200,.08);
  frame(300); frame(400);
  for (let i=500;i<=3400;i+=100) frame(i,.03);
  assert.deepEqual(phases,[true]);
  frame(3700); assert.ok(meter.busy());
  frame(3800); assert.ok(!meter.busy());
  meter.caption(3850,true);
  assert.deepEqual(phases,[true,false]);
});

test("split speech restarts the gap at the last guest sound; overlap is not a win", () => {
  const { frame,gaps } = harness();
  frame(0,0,.04); frame(100,0,.03); frame(300); frame(500,0,.05); frame(600,0,.04);
  for (let ms=700;ms<1900;ms+=100) frame(ms);
  frame(1900,.06); frame(2000,.04); frame(2400);
  frame(2500,0,.05); frame(2600,.04,.04); frame(2700,.06,.03);
  assert.deepEqual(gaps,[1300,"overlap"]);
});

test("unsupported stats only allow a transient caption fallback; blocked audio stays quiet", () => {
  const { phases, gaps, meter } = harness();
  meter.caption(0,false);
  meter.sample(50,.04,.03,false); meter.sample(150,.06,.03,false);
  assert.deepEqual(phases,[]);
  meter.caption(180,true); meter.sample(500,undefined,undefined,true);
  assert.deepEqual(phases,[true]);
  meter.sample(1200,undefined,undefined,true);
  assert.deepEqual(phases,[true,false]); assert.deepEqual(gaps,[]);
});

test("a live phase clears old caption timers, while other engines retain their hold", t => {
  t.mock.timers.enable({apis:["setTimeout","Date"],now:10000});
  const phases = [];
  globalThis.window = {setTimeout,clearTimeout,dispatchEvent: e => phases.push(e.detail.phase)};
  try {
    notifyNuboVoicePhase("speaking"); notifyNuboVoicePhase("listening");
    t.mock.timers.tick(1000); assert.deepEqual(phases,["speaking"]);
    syncNuboLivePlaybackPhase(true); t.mock.timers.tick(3000);
    assert.deepEqual(phases,["speaking","speaking"]);
    syncNuboLivePlaybackPhase(false); assert.equal(phases.at(-1),"listening");
  } finally { delete globalThis.window; }
});

test("hangup cancels a queued menu choice and discards in-flight stats", async () => {
  let poll, cleared = false;
  globalThis.window = {setInterval: cb => { poll=cb; return 3; }, clearInterval:id=>{cleared=id===3;}, setTimeout};
  try {
    const phases = [];
    let energy = 0, duration = 0;
    const stats = () => [{type:"inbound-rtp",kind:"audio",id:"test",totalAudioEnergy:energy+=.01,totalSamplesDuration:duration+=.1}];
    const peer = {getStats:async()=>stats()};
    const meter = monitorLivePlayback(peer,{srcObject:{},paused:false,volume:1},v=>phases.push(v));
    await Promise.resolve(); await poll(); await poll();
    assert.deepEqual(phases,[true]);
    let finish;
    peer.getStats = () => new Promise(resolve=>{finish=resolve;});
    const waiting = meter.waitForQuiet();
    const inFlight = poll();
    meter.stop(); finish([]); await inFlight;
    assert.equal(await waiting,false); assert.ok(cleared); assert.deepEqual(phases,[true]);
  } finally { delete globalThis.window; }
});

test("a quiet ending or short gap inside a syllable does not reward talking over the guest", () => {
  const { frame, gaps } = harness();
  frame(0,0,.03); frame(100,0,.025); frame(200,0,.008);
  frame(300,.07,.004); frame(400,.06,.025);
  assert.deepEqual(gaps,["overlap"]);
});

test("opt-in language timing needs adjacent speech samples, expires and never reuses a turn",async()=>{
  const {languageClock}=await import("../lib/nubo-live-playback.ts");
  const clock=languageClock();
  clock.sample(.03,50);
  assert.equal(clock.detect(80),undefined);
  clock.sample(.041,800);clock.sample(.038,900);
  assert.equal(clock.detect(1280),480);
  assert.equal(clock.detect(1400),undefined);
  clock.sample(.025,1700);clock.sample(.022,1800);
  assert.equal(clock.detect(3900),undefined);
  clock.sample(.025,4000);clock.sample(.02,4100);
  clock.reset();
  assert.equal(clock.detect(4200),undefined);
});

import test from "node:test";
import assert from "node:assert/strict";
import { LiveAudioLevels, idleSeconds } from "../lib/nubo-live-activity.ts";
import { getNuboGuestConfigSnapshot, setNuboGuestConfigSnapshot } from "../lib/nubo-guest-features.ts";

const pair = (n, input, output) => [
  { id: "mic", kind: "audio", type: "media-source", audioLevel: 0,
    totalAudioEnergy: input, totalSamplesDuration: n },
  { id: "remote", mediaType: "audio", type: "inbound-rtp", audioLevel: 0,
    totalAudioEnergy: output, totalSamplesDuration: n },
];

test("voice activity uses the actual configured hotel limit, defaulting to 30 s", () => {
  const original = getNuboGuestConfigSnapshot();
  try {
    for (const [value, seconds] of [[30,30],[12,12],[90,90],[300,300],[0,30],[NaN,30],[undefined,30]]) {
      setNuboGuestConfigSnapshot({ ...original, idleSeconds: value });
      assert.equal(idleSeconds(), seconds);
    }
  } finally { setNuboGuestConfigSnapshot(original); }
});

test("speech on either side between samples survives pauses and missing transcripts", () => {
  const levels = new LiveAudioLevels();
  assert.deepEqual(levels.measure(pair(0,0,0)), {mic:0, speaker:0});
  assert.deepEqual(levels.measure(pair(0.5,0.0002,0)), {mic:0.02, speaker:0});
  assert.deepEqual(levels.measure(pair(1,0.0002,0.00005)), {mic:0, speaker:0.01});
  assert.deepEqual(levels.measure(pair(1.5,0.0002,0.00005)), {mic:0, speaker:0});
});

test("ignore unrelated and stale counters, retain WebView track levels and reset on renegotiation", () => {
  const levels = new LiveAudioLevels();
  levels.measure(pair(10,1,1));
  assert.deepEqual(levels.measure(pair(0,0,0)),{mic:0,speaker:0});
  assert.deepEqual(levels.measure([
    {id:"cam", kind:"video", type:"inbound-rtp", audioLevel:1},
    {id:"network", type:"remote-inbound-rtp", audioLevel:1},
    {id:"local", type:"track", audioLevel:0.015},
    {id:"peer", type:"track", remoteSource:true, audioLevel:0.035},
  ]),{mic:0.015,speaker:0.035});
  assert.deepEqual(levels.measure([]),{mic:null,speaker:null});
});

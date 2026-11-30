import assert from "node:assert/strict";
import test from "node:test";
import { NuboLiveAudioInput } from "../lib/nubo-live-audio-input.ts";

function capture(t) {
  let now = 0;
  const commands = [];
  t.mock.method(performance, "now", () => now);
  const input = new NuboLiveAudioInput((pcm) => commands.push(pcm), () => commands.push("end"));
  const frame = (pcm, possibleSpeech = false, elapsedMs = 20) => {
    now += elapsedMs;
    input.write(pcm, possibleSpeech);
  };
  return { input, commands, frame };
}

test("a cloud turn with sustained captured silence gets one end signal and resumes with preroll", (t) => {
  const { input, commands, frame } = capture(t);

  input.startCloudActivity();
  frame("first words", true);
  for (let i = 0; i < 27; i++) frame("brief pause");
  assert.equal(commands.includes("end"), false);
  frame("rest of sentence", true);
  for (let i = 0; i < 47; i++) frame("quiet");
  assert.equal(commands.includes("end"), false);
  frame("quiet");
  assert.equal(commands.at(-1), "end");
  assert.ok(input.endCloudActivity() !== null);

  for (let i = 0; i < 20; i++) frame(`quiet-${i}`);
  assert.equal(commands.at(-1), "end", "silence does not reopen the stream");
  frame("next words", true);
  assert.deepEqual(commands.slice(-13), [
    ...Array.from({ length: 12 }, (_, i) => `quiet-${i + 8}`),
    "next words",
  ]);
  assert.equal(commands.filter((value) => value === "end").length, 1);
});

test("ordinary server turn endings and silent rooms do not get a local end marker", (t) => {
  const { input, commands, frame } = capture(t);
  input.startCloudActivity();
  for (let i = 0; i < 100; i++) frame("background");
  assert.equal(commands.includes("end"), false);
  frame("guest", true);
  for (let i = 0; i < 20; i++) frame("quiet");
  input.endCloudActivity();
  for (let i = 0; i < 100; i++) frame("quiet");
  assert.equal(commands.includes("end"), false);
});

test("bursty capture uses elapsed silence and a capture stall restarts the wait", (t) => {
  const { input, commands, frame } = capture(t);
  input.startCloudActivity();
  frame("guest", true);
  frame("quiet", false, 600);
  frame("first frame after a stall", false, 2_000);
  assert.equal(commands.includes("end"), false);
  for (let i = 0; i < 13; i++) {
    frame("quiet", false, 70);
    frame("quiet", false, 0);
  }
  assert.equal(commands.includes("end"), false);
  frame("quiet", false, 70);
  assert.equal(commands.at(-1), "end");
});

test("a short tablet utterance ends even if the cloud never sends activity start", (t) => {
  const { input, commands, frame } = capture(t);
  frame("isolated noise", true);
  for (let i = 0; i < 60; i++) frame("quiet");
  assert.equal(commands.includes("end"), false);
  for (let i = 0; i < 9; i++) frame("我要入住", true);
  for (let i = 0; i < 100; i++) frame("quiet");
  assert.equal(commands.filter(x => x === "end").length, 1);
  frame("next guest turn", true);
  assert.equal(commands.at(-1), "next guest turn");
  input.endCloudActivity();
  for (let i = 0; i < 60; i++) frame("quiet");
  assert.equal(commands.filter(x => x === "end").length, 1);
});

test("buffered words ending in a recorded pause flush once without more microphone callbacks", (t) => {
  const { input, commands, frame } = capture(t);
  frame("我要入住", true, 0);
  frame("recorded tail", false, 0);
  input.flushCapturedPause();
  input.flushCapturedPause();
  assert.deepEqual(commands, ["我要入住", "recorded tail", "end"]);
  frame("next words", true);
  assert.equal(commands.at(-1), "next words");
});

test("a tablet that stops delivering capture callbacks still flushes the recorded opening", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const sent = [];
  const input = new NuboLiveAudioInput(pcm => sent.push(pcm), () => sent.push("end"));
  input.write("buffered words", true);
  input.finishBufferedSpeech(false);
  now = 1401;
  t.mock.timers.tick(1401);
  assert.deepEqual(sent, ["buffered words", "end"]);
  input.write("continued words", true);
  input.endCloudActivity();
  now = 4000;
  t.mock.timers.tick(2600);
  assert.deepEqual(sent, ["buffered words", "end", "continued words"]);
});

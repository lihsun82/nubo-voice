import assert from "node:assert/strict";
import test from "node:test";
import { NuboOpeningInput } from "../lib/nubo-opening-input.ts";

const rate = 16000;
const words = Float32Array.from({ length: 1600 }, (_, i) => 0.4 * Math.sin(i * 0.135));
const silence = new Float32Array(1600);

test("opening retains the first utterance with bounded silence, then drains only once", () => {
  const input = new NuboOpeningInput();
  for (let i = 0; i < 20; i++) input.capture(silence, i * 100);
  input.capture(words, 2000);
  for (let i = 0; i < 50; i++) input.capture(silence, 2100 + i * 100);
  const saved = input.take();
  const start = saved.findIndex(sample => sample === words[1]) - 1;
  assert.ok(start >= rate * 0.25 && start < rate * 0.35);
  assert.deepEqual(saved.slice(start, start + words.length), words);
  assert.ok(Math.abs(saved.length - start - words.length - rate * 0.8) < 640);
  assert.equal(input.take().length, 0);
});

test("silence and a delayed loopback of the recorded welcome produce no guest turn", () => {
  const input = new NuboOpeningInput();
  input.reference(words, 1000);
  input.capture(silence, 1050);
  input.capture(words.map(value => value * 0.17), 1160);
  assert.equal(input.take().length, 0);
});

test("a guest talking over the welcome is kept, and storage is bounded on a stalled call", () => {
  const input = new NuboOpeningInput();
  input.reference(words, 1000);
  const mix = words.map((x, i) => 0.1 * x + 0.2 * Math.cos(i * 0.21));
  input.capture(mix, 1150);
  assert.deepEqual(input.take(1150), mix);
  for (let i = 0; i < 400; i++) input.capture(words, i * 100);
  assert.equal(input.take().length, 30 * rate);
});


test("a mobile track that stops delivering silence still closes a finished opening utterance", () => {
  const input = new NuboOpeningInput();
  input.capture(words, 1000);
  assert.equal(input.take(2000).length, words.length + rate * 0.8);
  input.capture(words, 3000);
  assert.deepEqual(input.take(3000), words);
});

test("only a transcript of the actual welcome is an opening echo", async () => {
  const { isNuboOpeningEcho, NUBO_KIOSK_GREETINGS } = await import("../lib/nubo-kiosk-language.ts");
  for (const [language, greeting] of Object.entries(NUBO_KIOSK_GREETINGS)) {
    assert.equal(isNuboOpeningEcho(greeting, language), true);
  }
  assert.equal(isNuboOpeningEcho("Hello, 欢 迎 新 宝 智 慧 酒 店 。 我 是 你 的 智 慧 管 家 Nubot", "zh"), true);
  assert.equal(isNuboOpeningEcho("Hello 我要入住 智慧酒店 我是你的智慧管家 Nubo", "zh"), false);
  assert.equal(isNuboOpeningEcho("我要訂房", "zh"), false);
  assert.equal(isNuboOpeningEcho("新寶智慧酒店有停車位嗎", "zh"), false);
});

test("ambiguous speech only flags a review after a lodging-specific response", async () => {
  const { needsBookingSpeechReview } = await import("../lib/nubo-arrival-intent.ts");
  assert.equal(needsBookingSpeechReview("我 要 病 房。", "請問您預計哪天入住、住幾晚？"), true);
  assert.equal(needsBookingSpeechReview("我要病房", "請問您要住幾晚，然後有幾位成人呢？"), true);
  assert.equal(needsBookingSpeechReview("我不要病房", "請問您哪天入住、有幾位？"), false);
  assert.equal(needsBookingSpeechReview("我要病房", "請問您要去醫院嗎？"), false);
  assert.equal(needsBookingSpeechReview("我要病房", "請問有幾位？"), false);
});

test("the welcome's changing energy identifies filtered loudspeaker echo while keeping overlapping words", () => {
  let seed = 41;
  const levels = Array.from({ length: 440 }, () => {
    seed = (48271 * seed) % 2147483647;
    return 0.02 + seed / 2147483647 * 0.12;
  });
  const count = rate * 2;
  const welcome = Float32Array.from({ length: count }, (_, i) => levels[Math.floor(i / 80)] * Math.sin(i * 0.21));
  const filtered = Float32Array.from({ length: count }, (_, i) => levels[Math.floor(i / 80)] * 0.5 * Math.sin(i * 0.56));
  function capture(mixed) {
    const input = new NuboOpeningInput();
    input.reference(new Float32Array(0), 0);
    input.reference(welcome, 1000);
    const room = new Float32Array(count + rate / 2);
    room.set(filtered);
    if (mixed) for (let i = 0; i < 8000; i++) room[8000 + i] += 0.4 * Math.sin(i * 0.08);
    for (let pos = 0; pos < room.length; pos += 160) {
      const frame = room.subarray(pos, pos + 160);
      input.capture(frame, 1080 + (pos + frame.length) * 1000 / rate);
    }
    return input.take(3700);
  }
  const echoOnly = capture(false);
  // A short unmatched boundary is too short to be a rendering of the welcome.
  assert.ok(echoOnly.filter(value => Math.abs(value) > 0.004).length < rate / 8);
  assert.ok(capture(true).filter(value => Math.abs(value) > 0.2).length > 2500);
});

test("independent speech over the ring can skip the welcome and is still delivered exactly once", () => {
  const ring = Float32Array.from({ length: rate }, (_, i) => 0.2 * Math.sin(i * 0.36));
  for (const caller of [false, true]) {
    const input = new NuboOpeningInput();
    input.reference(ring, 0);
    for (let pos = 0; pos < ring.length; pos += 640) {
      const frame = ring.slice(pos, pos + 640).map((v, i) => v * 0.2 + (caller ? 0.3 * Math.sin((pos + i) * 0.08) : 0));
      input.capture(frame, (pos + frame.length) * 1000 / rate);
    }
    assert.equal(input.hasSpeechBeforeGreeting(), caller);
    assert.equal(input.take(1100).length > 0, caller);
    assert.equal(input.take().length, 0);
  }
});

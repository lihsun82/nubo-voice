import assert from "node:assert/strict";
import test from "node:test";
import { NuboFirstGuestReply } from "../lib/nubo-first-guest-reply.ts";
function fixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const prompt = t.mock.fn();
  return { reply: new NuboFirstGuestReply(prompt), count: () => prompt.mock.callCount(), tick: ms => t.mock.timers.tick(ms) };
}
test("a first question about any subject gets one recovery without another utterance", t => {
  const { reply, count, tick } = fixture(t);
  reply.transcript(); reply.speechEnded();
  tick(2399); assert.equal(count(), 0);
  tick(1); assert.equal(count(), 1);
  reply.transcript(); reply.speechEnded(); tick(10000); assert.equal(count(), 1);
});
test("silence and brief noise cannot prompt an answer, but a completed untranscribed first utterance can", t => {
  const { reply, count, tick } = fixture(t);
  reply.speechEnded(); tick(5000); assert.equal(count(), 0);
  reply.voiceFrame(25); reply.speechEnded(); tick(5000); assert.equal(count(), 0);
  for (let now = 5000; now <= 5500; now += 20) reply.voiceFrame(now);
  reply.speechEnded(); tick(3000); assert.equal(count(), 1);
});
test("normal audio, hanging up and a corrected request cancel pending recovery", t => {
  const { reply, count, tick } = fixture(t);
  reply.transcript(); reply.newTurn(); tick(5000); assert.equal(count(), 0);
  reply.transcript(); tick(300); reply.stop(); tick(5000); assert.equal(count(), 0);
});
test("continuing speech and an in-flight hotel lookup take priority over recovery", t => {
  const { reply, count, tick } = fixture(t);
  reply.transcript(); tick(2200); reply.voiceFrame(2200); tick(1000); assert.equal(count(), 0);
  reply.toolStarted(); tick(10000); assert.equal(count(), 0);
  reply.toolFinished(); tick(2400); assert.equal(count(), 1);
});

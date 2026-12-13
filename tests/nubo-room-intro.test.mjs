import assert from "node:assert/strict";
import test from "node:test";
import { roomIntro } from "../lib/nubo-room-intro.ts";

function simulate(t) {
  t.mock.timers.enable({apis:["setTimeout"]});
  const end=t.mock.fn();
  return {intro:roomIntro(end), tick:n=>t.mock.timers.tick(n), count:()=>end.mock.callCount()};
}

test("do not stop on a prior reply, thinking or a brief pause in the song introduction",t=>{
  const {intro,tick,count}=simulate(t);
  intro.phase("speaking");
  intro.request();
  intro.phase("listening");
  tick(1100);
  intro.phase("speaking");
  tick(700);
  intro.phase("listening");
  tick(220);
  intro.phase("speaking");
  tick(530);
  assert.equal(count(),0);
  intro.phase("listening");
  tick(305);
  assert.equal(count(),1);
  tick(30000);
  assert.equal(count(),1);
});

test("cancelled, failed or revoked tracks cannot close a later conversation",t=>{
  const {intro,tick,count}=simulate(t);
  intro.request();
  intro.phase("speaking");
  intro.phase("listening");
  intro.cancel();
  tick(18000);
  assert.equal(count(),0);
  intro.request();
  tick(6200);
  intro.request();
  tick(900);
  assert.equal(count(),0);
  intro.cancel();
  tick(18000);
  assert.equal(count(),0);
});

test("silent replies and stuck audio cannot leave a waiting music call open indefinitely",t=>{
  const {intro,tick,count}=simulate(t);
  intro.request();
  tick(7001);
  assert.equal(count(),1);
  intro.request();
  intro.phase("speaking");
  tick(9500);
  assert.equal(count(),1);
  tick(6600);
  assert.equal(count(),2);
});

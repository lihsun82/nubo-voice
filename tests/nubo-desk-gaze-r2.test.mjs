import { test } from "node:test";
import assert from "node:assert/strict";
import { DeskGaze } from "../lib/nubo-desk-gaze.ts";
import { DeskLipClock } from "../lib/nubo-v5-timing.ts";
import { addDeskGaze } from "../lib/nubo-desk-r2.ts";
import { readFileSync } from "node:fs";
const face=(cx,width=.22)=>({cx,cy:.47,width,height:.25,gap:.6});
test("desk sends two mirrored coordinates, never alters the wake or speaker input",()=>{
  const t=new DeskGaze(),boxes=[face(.28),face(.8,.13)],saved=structuredClone(boxes);
  t.observe(boxes,0,25);
  const first=t.sample(50);
  assert(first.x>0&&first.y===0);assert.deepEqual(Object.keys(first),["x","y"]);
  assert.deepEqual(boxes,saved);
  t.observe([face(.8,.42),face(.281)],110,135);
  assert.deepEqual(t.sample(140),first);
  t.observe([face(.78)],220,235);assert.deepEqual(t.sample(240),first);
  t.observe([face(.78)],801,815);assert(t.sample(830).x<0);
  t.observe([face(.01)],23,830);assert(t.sample(850).x<0);
  assert.equal(t.sample(1400),null);
  t.observe([face(.6)],1800,2400);assert.equal(t.sample(2400),null);
  t.observe([face(.6)],2500,2501);t.clear();assert.equal(t.sample(2502),null);
});
test("the lookup clock keeps its full four seconds",()=>{
 const c=new DeskLipClock();c.beginLookup("search_nearby",100)?.();
 assert.equal(c.sample(140,0,false,true).mode,"check");
 assert.equal(c.sample(4139,0,false,true).mode,"check");
 assert.equal(c.sample(4140,0,false,true).mode,"listen");
});
test("R2 runs on desk only, after the room, pairing, and authorization checks",()=>{
 const s=readFileSync(new URL("../app/api/desk-avatar/v5/route.ts",import.meta.url),"utf8");
 assert(s.includes("roomDisplay ? null : addDeskGaze(code)"));
 assert(s.indexOf("if (!device) return denied()")<s.indexOf("await unseal()"));
 assert(s.includes("device.room !== null || !await readDeskFaceAutoWakeEnabled()"));
 const a=readFileSync(new URL("../components/NuboDeskAvatar.tsx",import.meta.url),"utf8");
 assert(a.includes('!x1 && gaze && !document.hidden && pose.mode !== "check"'));
 const old=readFileSync(new URL("../lib/nubo-desk-renderer.ts",import.meta.url),"utf8");
 assert(!old.includes("state.target"));
});
test("a different V5 layout falls back atomically",()=>{
 assert.equal(addDeskGaze("const images={};"),null);
});

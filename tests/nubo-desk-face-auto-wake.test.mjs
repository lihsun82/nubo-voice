import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  readDeskFaceAutoWakeEnabled,
  readDeskFaceEnabled,
  setDeskFaceAutoWakeEnabled,
  setDeskFaceEnabled,
} from "../lib/nubo-desk-face-settings.ts";
import { FaceWakeGate } from "../lib/nubo-face-wake-gate.ts";

const near = { cx: .5, cy: .48, width: .24, height: .3 };
const far = { cx: .5, cy: .48, width: .08, height: .1 };
const peripheral = { cx: .96, cy: .5, width: .3, height: .4 };

test("auto-wake flag defaults off and is independent of manual face trial flag", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "nubo-face-wake-"));
  const prior = process.env.NUBO_DATA_DIR;
  process.env.NUBO_DATA_DIR = dir;
  t.after(async () => {
    if (prior === undefined) delete process.env.NUBO_DATA_DIR; else process.env.NUBO_DATA_DIR = prior;
    await rm(dir, { recursive: true, force: true });
  });
  assert.equal(await readDeskFaceEnabled(), false);
  assert.equal(await readDeskFaceAutoWakeEnabled(), false);
  await setDeskFaceEnabled(true);
  assert.equal(await readDeskFaceAutoWakeEnabled(), false);
  await setDeskFaceAutoWakeEnabled(true);
  assert.equal(await readDeskFaceEnabled(), true);
  assert.equal(await readDeskFaceAutoWakeEnabled(), true);
  await setDeskFaceEnabled(false);
  assert.equal(await readDeskFaceAutoWakeEnabled(), true);
  await setDeskFaceAutoWakeEnabled(false);
  assert.deepEqual((await readdir(dir)).sort(), []);
});

test("only a stable, centered, sufficiently large face triggers once", () => {
  const gate = new FaceWakeGate();
  assert.equal(gate.update([far], 0).wake, false);
  assert.equal(gate.update([peripheral], 300).wake, false);
  for (const time of [600, 800, 1000, 1200, 1400]) assert.equal(gate.update([near], time).wake, false);
  assert.equal(gate.update([near], 1600).wake, true);
  assert.equal(gate.update([near], 2200).wake, false);
  assert.equal(gate.update([near], 3000).status, "locked");
});

test("the closest eligible face wins when several people enter the frame", () => {
  const gate = new FaceWakeGate();
  const result = gate.update([{ ...near, width: .2 }, { ...near, cx: .58, width: .34 }], 100);
  assert.equal(result.candidate?.cx, .58);
});

test("a voice call locks the current arrival until the frame is clear for three seconds", () => {
  const gate = new FaceWakeGate();
  assert.equal(gate.update([near], 0, true).status, "busy");
  assert.equal(gate.update([], 5000, true).status, "busy");
  assert.equal(gate.update([near], 5500).status, "locked");
  assert.equal(gate.update([], 6000).status, "clearing");
  assert.equal(gate.update([], 9000).status, "waiting");
  assert.equal(gate.update([near], 9001).status, "approaching");
});

test("admin-only route and paired desk scope are enforced", async () => {
  const route = await readFile(new URL("../app/api/desk-face/auto-wake/route.ts", import.meta.url), "utf8");
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const voice = await readFile(new URL("../components/NuboVoiceConsole.tsx", import.meta.url), "utf8");
  const runtime = await readFile(new URL("../components/NuboDeskFaceWake.tsx", import.meta.url), "utf8");
  const connection = await readFile(new URL("../lib/nubo-live-connection.ts", import.meta.url), "utf8");
  const worker = await readFile(new URL("../public/desk-face/engine/wake-worker.js", import.meta.url), "utf8");
  const detector = await readFile(new URL("../public/desk-face/vendor/cpu-faces.mjs", import.meta.url), "utf8");
  assert.match(route, /device\.room !== null/);
  assert.match(route, /getAdminSession/);
  assert.match(page, /device\?\.room === null/);
  assert.match(voice, /liveTarget\.room === null/);
  assert.match(runtime, /getAudioTracks\(\)\.forEach\(track => track\.stop\(\)\)/);
  assert.match(runtime, /new MediaStream\(permissionStream\.getVideoTracks\(\)\)/);
  assert.match(runtime, /new Worker\("\/desk-face\/engine\/wake-worker\.js"\)/);
  assert.match(connection, /call\.autoWake\s*\?/);
  assert.match(worker, /createCpuFacePresenceDetector/);
  assert.match(detector, /export async function createCpuFacePresenceDetector/);
});

test("successive guests without a blank frame, no auto-call during speech", () => {
  const g = new FaceWakeGate();
  const left = {...near,cx:.25}, right={...near,cx:.72};
  const wakes=[];
  for (let i=0;i<100;i++){
    const faces=i<20?[left]:i<30?[left,right]:[right];
    if(g.update(faces,i*140,i>=15&&i<25).wake) wakes.push(i);
  }
  assert.deepEqual(wakes,[8,38]);
});
test("brief occlusion and continuous motion don't re-arm",()=>{
  const g=new FaceWakeGate();
  let n=0;
  for(let i=0;i<90;i++){
    if(g.update(i>=40&&i<50?[]:[{...near,cx:.5+.10*Math.sin(i/6)}],i*140).wake)n++;
  }
  assert.equal(n,1);
});

test("only the admin page exposes camera controls and permission requests", async () => {
  const read = name => readFile(new URL("../"+name,import.meta.url),"utf8");
  const wake = await read("components/NuboDeskFaceWake.tsx");
  const guest = await read("components/NuboGuestConfigRuntime.tsx");
  const admin = await read("app/admin/DeskFaceAutoWakeSwitch.tsx");
  assert.doesNotMatch(wake, /<button|onClick|role="alert"|data-nubo-face-wake/);
  assert.doesNotMatch(guest, /desk-face\/panel/);
  assert.match(wake,/audio: false/);
  assert.match(wake,/g.state !== "granted"/);
  assert.match(wake,/data\?\.pairedDesk/);
  assert.match(admin,/role="switch"/);
  assert.match(admin,/method:"DELETE"/);
});

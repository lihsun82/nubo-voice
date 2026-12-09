import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { readDeskFaceEnabled, setDeskFaceEnabled } from "../lib/nubo-desk-face-settings.ts";
import { monitorLivePlayback } from "../lib/nubo-live-playback.ts";
import { PrimaryTracker } from "../public/desk-face/engine/primary-tracker.mjs";

test("desk trial defaults off, is idempotent, and never writes either existing voice setting", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "nubo-desk-face-"));
  const prior = process.env.NUBO_DATA_DIR;
  process.env.NUBO_DATA_DIR = dir;
  t.after(async () => {
    if (prior === undefined) delete process.env.NUBO_DATA_DIR; else process.env.NUBO_DATA_DIR = prior;
    await rm(dir, { recursive: true, force: true });
  });
  const files = ["nubo-guest-config.json", "nubo-web-voice.json"];
  for (const name of files) await writeFile(path.join(dir, name), '{"revision":17}');
  assert.equal(await readDeskFaceEnabled(), false);
  await Promise.all([setDeskFaceEnabled(true), setDeskFaceEnabled(true)]);
  assert.equal(await readDeskFaceEnabled(), true);
  await Promise.all([setDeskFaceEnabled(false), setDeskFaceEnabled(false)]);
  assert.equal(await readDeskFaceEnabled(), false);
  assert.deepEqual((await readdir(dir)).sort(), files.sort());
  for (const name of files) assert.equal(await readFile(path.join(dir, name), "utf8"), '{"revision":17}');
});

test("WebRTC trial reuses the existing stats poll and stops reading mic levels on opt-out", async t => {
  let poll, stats = 0, reads = 0;
  const prior = globalThis.window;
  globalThis.window = { setInterval(fn) { poll = fn; return 1; }, clearInterval() {} };
  t.after(() => { if (prior) globalThis.window = prior; else delete globalThis.window; });
  const report = { kind: "audio", type: "media-source", id: "fixture", get audioLevel() { reads++; return .18; } };
  const peer = { async getStats() { stats++; return [report]; } };
  const meter = monitorLivePlayback(peer, { srcObject: {}, paused: false, volume: 1 }, () => {});
  await Promise.resolve(); assert.equal(reads, 0);
  let seen;
  window.nuboDeskFaceLevel = level => { seen = level; throw Error("optional worker unavailable"); };
  await poll(); assert.equal(seen, .18);
  delete window.nuboDeskFaceLevel;
  await poll(); assert.equal(reads, 1); assert.equal(stats, 3);
  meter.stop();
});

test("proximity alone cannot promote a still face; a confirmed guest survives a nearer bystander", () => {
  const tracker = new PrimaryTracker();
  const f = (cx, width, gap) => ({ cx, cy: .48, width, height: width * 1.2, gap });
  let state;
  for (let i = 0; i < 14; i++) {
    state = tracker.step([f(.35, .24, .02)], i * 100, i % 2 ? -46 : -22, -40);
    assert.equal(state.selected, -1);
  }
  for (let i = 14; i < 28; i++) state = tracker.step([f(.35, .24, i % 2 ? .02 : .22)], i * 100, i % 2 ? -46 : -22, -40);
  assert.equal(state.selected, 0);
  const primary = state.id;
  for (let i = 28; i < 45; i++) state = tracker.step([f(.72, .36, i % 2 ? .02 : .22), f(.35, .24, .02)], i * 100, i % 2 ? -46 : -22, -40);
  assert.equal(state.selected, 1); assert.equal(state.id, primary);
});

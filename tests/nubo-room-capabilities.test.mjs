import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const tools = read("lib/browser-nubo-tools-line.ts");
const voice = read("components/GeminiVoiceConsole.tsx");
const light = read("app/api/smart-home/light/route.ts");
const guest = read("app/api/guest-config/route.ts");
const runtime = read("components/NuboGuestConfigRuntime.tsx");
const runtimeVersion = read("lib/nubo-runtime-version.ts");
const management = read("components/NuboRoomManagement.tsx");
const smartHome = read("app/smart-home/page.tsx");
const googleHomePanel = read("components/NuboGoogleHomePanel.tsx");
const entry = read("components/NuboX1Entry.tsx");

test("room capabilities are enforced while the front desk keeps the global profile", () => {
  assert.match(guest, /if \(!device\?\.room\).*room: null/s);
  assert.match(guest, /musicEnabled: room\.musicEnabled/);
  assert.match(tools, /runtime\.room && !runtime\.room\.weatherEnabled/);
  assert.match(tools, /runtime\.room && !runtime\.room\.lightEnabled/);
  assert.doesNotMatch(tools, /const room = runtime\.room\?\.lightRoom/);
  assert.doesNotMatch(tools, /const device = runtime\.room\?\.lightDevice/);
  assert.match(tools, /runtime\.room\?\.weatherLocation/);
  assert.match(voice, /你目前是.*roomConfig\.roomNumber.*assistantName/s);
});

test("native Google Home uses the tablet binding and rejects empty target rooms", () => {
  assert.doesNotMatch(runtime, /nubo_google_home_room_v1/);
  assert.match(googleHomePanel, /hasControllableRoom/);
  assert.match(googleHomePanel, /controllableRooms\.filter/);
  assert.match(googleHomePanel, /請選擇有燈具的房間/);
  assert.match(googleHomePanel, /這個房間沒有可控制的燈具/);
});

test("paired X1 tablets detect deployments and reload only after the call is idle", () => {
  assert.match(guest, /runtimeVersion: getNuboRuntimeVersion|const runtimeVersion = getNuboRuntimeVersion/);
  assert.match(guest, /X-Nubo-Runtime-Version/);
  assert.match(runtimeVersion, /RAILWAY_DEPLOYMENT_ID/);
  assert.match(runtime, /observeNuboRuntimeVersion/);
  assert.match(runtime, /canApplyNuboRuntimeUpdate/);
  assert.match(runtime, /nubo-voice-phase/);
  assert.match(runtime, /nubo:native-foreground/);
  assert.match(runtime, /window\.location\.reload\(\)/);
});

test("room light requests are locked to the signed room assignment", () => {
  assert.match(light, /getGuestDeviceSession/);
  assert.match(light, /body\.room = roomProfile\.lightRoom \|\| roomProfile\.roomNumber/);
  assert.match(light, /body\.device = roomProfile\.lightDevice/);
  assert.match(light, /ROOM_LIGHT_DISABLED/);
});

test("backend health, optional cloud fallback and native X1 setup are distinct states", () => {
  assert.match(management, /NUBO 雲端後端/);
  assert.match(management, /未設定（不影響 X1）/);
  assert.match(management, /device\.nativeVersion\.startsWith\("NUBO-"\)/);
  assert.match(guest, /recordRoomDeviceHeartbeat/);
  assert.match(smartHome, /NuboGoogleHomePanel/);
  assert.match(smartHome, /這台 X1 尚未配對房間/);
  assert.match(entry, /"NuboNative" in window \? "\/smart-home" : "\/admin"/);
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const tools = read("lib/browser-nubo-tools-line.ts");
const voice = read("components/GeminiVoiceConsole.tsx");
const light = read("app/api/smart-home/light/route.ts");
const guest = read("app/api/guest-config/route.ts");

test("room capabilities are enforced while the front desk keeps the global profile", () => {
  assert.match(guest, /if \(!device\?\.room\).*room: null/s);
  assert.match(guest, /musicEnabled: room\.musicEnabled/);
  assert.match(tools, /runtime\.room && !runtime\.room\.weatherEnabled/);
  assert.match(tools, /runtime\.room && !runtime\.room\.lightEnabled/);
  assert.match(tools, /runtime\.room\?\.lightRoom/);
  assert.match(tools, /runtime\.room\?\.weatherLocation/);
  assert.match(voice, /你目前是.*roomConfig\.roomNumber.*assistantName/s);
});

test("room light requests are locked to the signed room assignment", () => {
  assert.match(light, /getGuestDeviceSession/);
  assert.match(light, /body\.room = roomProfile\.lightRoom \|\| roomProfile\.roomNumber/);
  assert.match(light, /body\.device = roomProfile\.lightDevice/);
  assert.match(light, /ROOM_LIGHT_DISABLED/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { controlGoogleHome, readGoogleHomeAccess, setDefaultGoogleHomeRoom } from "../lib/google-home-native.ts";

function tablet(t, storage, inventory) {
  const events = new EventTarget();
  const calls = [];
  const reply = (requestId, payload) => {
    events.dispatchEvent(new CustomEvent("nubo:google-home-result", { detail: { requestId, ...payload } }));
    return true;
  };
  const previous = globalThis.window;
  globalThis.window = Object.assign(events, {
    setTimeout, clearTimeout,
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
    NuboNative: {
      googleHomeRequestPermissions: () => { calls.push("prompt"); return false; },
      googleHomeListDevices: id => { calls.push("list"); return reply(id, inventory); },
      googleHomeControl: (id, ...target) => { calls.push(target); return reply(id, { ok: true }); },
    },
  });
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  return calls;
}

test("X1 voice control reuses the persisted room without entering setup or requesting consent", async t => {
  const storage = new Map([["nubo_google_home_room_v1", "主臥室"]]);
  const calls = tablet(t, storage);
  await controlGoogleHome({ action: "on" });
  await controlGoogleHome({ action: "off" });
  assert.deepEqual(calls, [["on", "主臥室", ""], ["off", "主臥室", ""]]);
  setDefaultGoogleHomeRoom("");
  await assert.rejects(controlGoogleHome({ action: "on" }), /請先到智慧家庭設定/);
  assert.equal(calls.length, 2);
});

test("a read-only access probe never stores consent, changes the room, or sends a command", async t => {
  for (const [inventory, expected] of [
    [{ ok: true, rooms: [{ room: "主臥室" }], devices: [] }, "connected"],
    [{ ok: true, rooms: [], devices: [] }, "empty"],
    [{ ok: true }, "unavailable"],
    [{ ok: false, error: "HomeException 2: unknown | root=16:unauthenticated" }, "permission"],
    [{ ok: false, status: "PERMISSION_DENIED" }, "permission"],
    [{ ok: false, error: "HomeException 14: offline" }, "unavailable"],
  ]) {
    await t.test(JSON.stringify(inventory), async sub => {
      const storage = new Map([["nubo_google_home_room_v1", "主臥室"]]);
      const calls = tablet(sub, storage, inventory);
      assert.equal((await readGoogleHomeAccess()).state, expected);
      assert.deepEqual(calls, ["list"]);
      assert.deepEqual([...storage], [["nubo_google_home_room_v1", "主臥室"]]);
    });
  }
});

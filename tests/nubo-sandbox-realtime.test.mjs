import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { GET, POST, HEAD } = require("../.next/server/app/api/realtime-token/route.js").routeModule.userland;
const mockCode = "sandbox-test-only-credential-placeholder";

function setup(t, overrides = {}) {
  for (const [k, v] of Object.entries({
    RAILWAY_SERVICE_NAME: "nubo-jinxin-voice-test", RAILWAY_ENVIRONMENT_NAME: "testing",
    OPENAI_API_KEY: "dummy-test-only", NUBO_OPENAI_VOICE_ACCESS_CODE: mockCode,
    ...overrides,
  })) {
    const old = process.env[k];
    process.env[k] = v;
    t.after(() => { if (old === undefined) delete process.env[k]; else process.env[k] = old; });
  }
  return t.mock.method(globalThis, "fetch", async () => { throw Error("no outgoing request expected"); });
}

function request(method, access, body) {
  return new Request("https://example.test/api/realtime-token", {
    method, headers: access ? { "x-nubo-voice-access": access } : {}, body,
  });
}

test("preview recognizes the owner without creating a paid session", async t => {
  const remote = setup(t);
  const result = await HEAD(request("HEAD", mockCode));
  assert.equal(result.status, 204);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.equal(await result.text(), "");
  assert.equal(remote.mock.callCount(), 0);
});

test("both credentials and call creation require the owner even after a preview", async t => {
  const remote = setup(t);
  for (const fn of [GET, POST, HEAD]) {
    for (const code of ["", "short", mockCode.replace("s", "z")]) {
      assert.equal((await fn(request(fn === POST ? "POST" : fn === GET ? "GET" : "HEAD", code))).status, 401);
    }
  }
  assert.equal(remote.mock.callCount(), 0);
});

for (const [key, value, status] of [
  ["RAILWAY_ENVIRONMENT_NAME", "production", 404],
  ["RAILWAY_SERVICE_NAME", "different-test-service", 404],
  ["OPENAI_API_KEY", "", 503],
  ["NUBO_OPENAI_VOICE_ACCESS_CODE", "", 503],
]) {
  test("preview fails closed for " + key, async t => {
    const remote = setup(t, { [key]: value });
    assert.equal((await HEAD(request("HEAD", mockCode))).status, status);
    assert.equal(remote.mock.callCount(), 0);
  });
}

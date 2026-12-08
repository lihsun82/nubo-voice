import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { emptyMetrics } from "../lib/nubo-call-meter.ts";
const require = createRequire(import.meta.url);
const { POST } = require("../.next/server/app/api/sandbox-voice-usage/route.js").routeModule.userland;
const code = "owner-test-only-credential";
function send(data, access=code) {
  const body = JSON.stringify(data);
  return POST(new Request("https://example.test/api/sandbox-voice-usage", {
    method: "POST", body, headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)),
      "x-nubo-voice-access": access }
  }));
}
test("only an authorized test service can log a closed summary with numeric fields", async t => {
  const info = t.mock.method(console,"info", () => {});
  const external = t.mock.method(globalThis, "fetch", async () => { throw Error("network access"); });
  const report = { engine: "realtime", end: "stop", metrics: emptyMetrics() };
  const old = process.env;
  process.env = { ...old, RAILWAY_SERVICE_NAME: "nubo-jinxin-voice-test", RAILWAY_ENVIRONMENT_NAME: "testing",
    NUBO_OPENAI_VOICE_ACCESS_CODE: code };
  t.after(() => { process.env = old; });
  assert.equal((await send(report,"")).status,401);
  assert.equal((await send(report,code.replace("o","q"))).status,401);
  assert.equal((await send({ ...report, metrics: { ...report.metrics, input: "guest-text" } })).status,400);
  assert.equal((await send({ ...report, end:"guest-text" })).status,400);
  assert.equal((await send({ ...report, field:"x".repeat(5000) })).status,413);
  assert.equal((await send({ ...report, room:"guest-text", metrics: { ...report.metrics, transcript: "guest-text" } })).status,204);
  process.env.RAILWAY_ENVIRONMENT_NAME = "production";
  assert.equal((await send(report)).status,404);
  process.env.RAILWAY_ENVIRONMENT_NAME = "testing";
  process.env.RAILWAY_SERVICE_NAME = "other";
  assert.equal((await send(report)).status,404);
  assert.equal(info.mock.callCount(),1);
  assert.doesNotMatch(info.mock.calls[0].arguments[0],/guest-text|owner-test-only/);
  assert.equal(external.mock.callCount(),0);
});

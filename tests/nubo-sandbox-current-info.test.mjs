import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { POST } = require("../.next/server/app/api/current-info/route.js").routeModule.userland;

function setup(t, overrides = {}) {
  const env = {
    RAILWAY_ENVIRONMENT_NAME: "testing",
    RAILWAY_SERVICE_NAME: "nubo-jinxin-voice-test",
    NUBO_CURRENT_INFO_MODEL: "",
    OPENAI_API_KEY: "mock-only",
    ...overrides,
  };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
}

function query() {
  return POST(new Request("https://example.test/api/current-info", {
    method: "POST", body: JSON.stringify({ mode: "local", question: "一中街在哪一區？" }),
  }));
}

for (const [label, overrides, quick] of [
  ["Jinxin test", {}, true],
  ["production", { RAILWAY_ENVIRONMENT_NAME: "production" }, false],
  ["other service", { RAILWAY_SERVICE_NAME: "other" }, false],
  ["custom model", { NUBO_CURRENT_INFO_MODEL: "custom-test-model" }, false],
]) {
  test("local search scope: " + label, async t => {
    setup(t, overrides);
    const fetchMock = t.mock.method(globalThis, "fetch", async (url, init) => {
      assert.equal(url, "https://api.openai.com/v1/responses");
      const body = JSON.parse(init.body);
      assert.equal(body.model, overrides.NUBO_CURRENT_INFO_MODEL || "gpt-5-nano");
      assert.equal(body.max_tool_calls, quick ? 1 : undefined);
      assert.equal(body.reasoning?.effort, quick ? "low" : undefined);
      assert.equal(body.text?.verbosity, quick ? "low" : undefined);
      assert.equal(body.tools[0].type, "web_search");
      assert.equal(body.tool_choice, "required");
      assert.equal(body.store, false);
      return Response.json({ output: [{ type: "message", content: [{ type: "output_text", text: "北區" }] }] });
    });
    const response = await query();
    assert.equal(response.status, 200);
    assert.equal((await response.json()).result, "北區");
    assert.equal(fetchMock.mock.callCount(), 1);
  });
}

test("failed lookup does not retry, return unverified content, or log raw errors", async t => {
  setup(t);
  const logs = [];
  t.mock.method(console, "warn", (...args) => logs.push(args));
  const http = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: { code: "invalid_api_key", message: "private error details" } }, { status: 401 }));
  const response = await query();
  assert.equal(http.mock.callCount(), 1);
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.doesNotMatch(JSON.stringify(body), /private error details|mock-only/);
  assert.deepEqual(logs, [["[sandbox:openai:current-info]", 401, "invalid_api_key"]]);
});

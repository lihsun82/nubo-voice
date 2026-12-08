import assert from "node:assert/strict";
import test from "node:test";
import { callMeter, estimate } from "../lib/nubo-call-meter.ts";

function harness(engine = "realtime") {
  const reports = [];
  const meter = callMeter(engine, s => reports.push(s));
  return { ...meter, reports };
}
const response = {
  type: "response.done",
  response: {
    id: "private-response-id", model: "gpt-realtime-2.1-mini-2026-01-01",
    output: [{ type: "function_call", arguments: "private-text" }],
    usage: { input_tokens: 1000, output_tokens: 100,
      input_token_details: { text_tokens: 800, audio_tokens: 200, cached_tokens: 400,
        cached_tokens_details: { text_tokens: 300, audio_tokens: 100 } },
      output_token_details: { audio_tokens: 80, text_tokens: 20 } },
  },
};

test("mixed modalities: charge only uncached counts at full rates; dedupe and redact", () => {
  const m = harness();
  m.observe({ type: "session.created", session: { instructions: "private-prompt" } });
  m.observe({ type: "response.created", response: { id: response.response.id } });
  m.observe(response); m.observe(response);
  m.finish("stop"); m.finish("closed"); m.observe(response);
  assert.equal(m.reports.length, 1);
  const s = m.reports[0];
  assert.equal(s.metrics.input, 1000);
  assert.equal(s.metrics.cached, 400);
  assert.equal(s.metrics.duplicates, 1);
  assert.equal(s.metrics.toolCalls, 1);
  assert.equal(s.metrics.unfinished, 0);
  assert.equal(estimate(s).tokenUsd, .002996);
  assert.equal(estimate(s).partial, false);
  assert.doesNotMatch(JSON.stringify(s), /private-/);
});
test("missing modality prevents invented costs and never swallows observed tokens", () => {
  const m = harness();
  m.observe({ type: "response.done", response: { id: "x", usage: { input_tokens: 130, output_tokens: 3 } } });
  m.observe({ type: "response.done", response: { id: "unknown" } });
  m.finish("closed");
  const s = m.reports[0];
  assert.equal(s.metrics.input, 130); assert.equal(s.metrics.missingUsage, 1);
  assert.equal(estimate(s).tokenUsd, null); assert.equal(estimate(s).partial, true);
});
test("transcription kept separate, duplicate ignored; no text or identifiers in summary", () => {
  const m = harness();
  const e = { type: "conversation.item.input_audio_transcription.completed", item_id: "guest-id",
    transcript: "secret", usage: { input_tokens: 20, output_tokens: 10 } };
  m.observe(e); m.observe(e); m.observe(response); m.finish("stop");
  const s = m.reports[0];
  assert.equal(s.metrics.transcriptions, 1); assert.equal(s.metrics.transcriptionInput, 20);
  assert.equal(s.metrics.input, 1000); assert.doesNotMatch(JSON.stringify(s), /guest-id|secret/);
});
test("first, peak, cached and last turn totals are isolated per call", () => {
  const m = harness();
  m.observe(response);
  const next = structuredClone(response);
  next.response.id = "new";
  next.response.usage.input_tokens += 500;
  next.response.usage.input_token_details.text_tokens += 500;
  m.observe(next); m.finish("stop");
  const n = harness(); n.observe(response); n.finish("stop");
  assert.deepEqual([m.reports[0].metrics.firstInput, m.reports[0].metrics.lastInput,
    m.reports[0].metrics.peakUncached, n.reports[0].metrics.input], [1000,1500,1100,1000]);
});
test("Live replaces cumulative snapshots and deduplicates nested response.completed", () => {
  const m = harness("live");
  for (const seconds of [12,15,15]) m.observe({ type: "session.usage.updated", usage: { seconds } });
  const event = { type: "response.event", event: { type: "response.completed", response: {
    id: "resp", model: "gpt-5.4-mini", usage: { input_tokens: 10000, input_tokens_details: { cached_tokens: 8000 }, output_tokens: 100 },
  } } };
  m.observe(event); m.observe(event);
  m.observe({ type: "session.closed", usage: { seconds: 60, active_seconds: 40, paused_seconds: 20 } });
  m.finish("stop");
  const s = m.reports[0];
  assert.equal(s.metrics.liveSeconds, 60); assert.equal(s.metrics.responses, 1);
  assert.equal(estimate(s).tokenUsd, .00255); assert.equal(estimate(s).liveUsd, .04);
  assert.equal(estimate(s).observedUsd, .04255); assert.equal(estimate(s).partial, false);
});
test("Live interrupt reports partial usage and marks active-rate assumption", () => {
  const m = harness("live");
  m.observe({ type: "session.usage.updated", usage: { seconds: 4312 } });
  m.finish("error");
  const e = estimate(m.reports[0]);
  assert.equal(e.partial, true); assert.equal(e.assumedActive, true); assert.equal(e.liveUsd.toFixed(2), "3.59");
});
test("a missing response stays partial; startup never manufactures a session", () => {
  const a = harness(); a.finish("error"); assert.equal(a.reports.length, 0);
  const m = harness(); m.observe({ type: "response.created", response: { id: "pending" } });
  m.finish("pagehide"); assert.equal(m.reports[0].metrics.unfinished, 1);
  assert.equal(estimate(m.reports[0]).observedUsd, null);
});
test("reporting errors do not propagate or re-run teardown", () => {
  let calls = 0;
  const m = callMeter("realtime", () => { calls++; throw Error("offline"); });
  m.observe(null); m.observe(response); m.finish("stop"); m.finish("error");
  assert.equal(calls, 1);
});

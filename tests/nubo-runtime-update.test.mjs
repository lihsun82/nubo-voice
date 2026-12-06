import test from "node:test";
import assert from "node:assert/strict";
import {
  canApplyNuboRuntimeUpdate,
  observeNuboRuntimeVersion,
} from "../lib/nubo-runtime-update.ts";

test("a deployment must be observed twice before an X1 reload is requested", () => {
  const first = observeNuboRuntimeVersion({
    serverVersion: "web-new",
    currentVersion: "web-old",
    history: ["web-old"],
    candidateVersion: "",
    candidateObservations: 0,
  });
  assert.equal(first.readyVersion, "");
  assert.equal(first.candidateObservations, 1);

  const second = observeNuboRuntimeVersion({
    serverVersion: "web-new",
    currentVersion: "web-old",
    history: ["web-old"],
    candidateVersion: first.candidateVersion,
    candidateObservations: first.candidateObservations,
  });
  assert.equal(second.readyVersion, "web-new");
});

test("first load establishes a baseline and old rolling-deploy versions are ignored", () => {
  const baseline = observeNuboRuntimeVersion({
    serverVersion: "web-current",
    currentVersion: null,
    history: [],
    candidateVersion: "",
    candidateObservations: 0,
  });
  assert.equal(baseline.baselineVersion, "web-current");
  assert.equal(baseline.readyVersion, "");

  const old = observeNuboRuntimeVersion({
    serverVersion: "web-old",
    currentVersion: "web-current",
    history: ["web-old", "web-current"],
    candidateVersion: "web-other",
    candidateObservations: 1,
  });
  assert.deepEqual([old.candidateVersion, old.candidateObservations, old.readyVersion], ["", 0, ""]);
});

test("runtime updates never interrupt an active or hidden voice session", () => {
  for (const phase of ["connecting", "listening", "thinking", "speaking"]) {
    assert.equal(canApplyNuboRuntimeUpdate("visible", phase), false);
  }
  assert.equal(canApplyNuboRuntimeUpdate("hidden", "idle"), false);
  assert.equal(canApplyNuboRuntimeUpdate("visible", "idle"), true);
  assert.equal(canApplyNuboRuntimeUpdate("visible", "error"), true);
});

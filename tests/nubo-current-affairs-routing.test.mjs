import assert from "node:assert/strict";
import test from "node:test";
import { hasCurrentAffairsIntent, shouldBlockVoiceResearch } from "../lib/nubo-voice-tool-guard.ts";
import { LIVE_CONCIERGE_INSTRUCTION, isKioskTool } from "../lib/nubo-kiosk-session.ts";
import { webVoiceTools } from "../lib/nubo-live-tools.ts";

test("latest office-holder, election and current-trend questions route to live sources", () => {
  for (const question of [
    "最新上任台中市長是誰",
    "目前台中市長是誰",
    "誰是最新當選的台中市長",
    "新任美國總統是誰",
    "Who is the current mayor of Taichung?",
    "最新AI產業趨勢是什麼",
    "最近有哪些新產品發表",
    "永元智能最新消息",
  ]) {
    assert.equal(hasCurrentAffairsIntent(question), true, question);
    assert.equal(shouldBlockVoiceResearch(question).blocked, false, question);
  }
});

test("guest live voice exposes research_now and mandates current-affairs verification", () => {
  assert.equal(isKioskTool("research_now", false), true);
  assert.ok(webVoiceTools(null).some(tool => tool.name === "research_now"));
  assert.match(LIVE_CONCIERGE_INSTRUCTION, /最新、目前、現任、新任、剛上任、當選/);
  assert.match(LIVE_CONCIERGE_INSTRUCTION, /必須先呼叫 research_now/);
  assert.match(LIVE_CONCIERGE_INSTRUCTION, /已當選但尚未就職/);
});

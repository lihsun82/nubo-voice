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

import { isTaichungIncumbent, readCityMayor } from "../lib/nubo-current-office.ts";

test("Hokkien and Mandarin questions about the current Taichung mayor", () => {
  for (const q of ["最新台中市長是誰", "這馬台中市長是啥人？", "這陣臺中市長是佗一位", "啥人是台中市長", "現任臺中市市長是誰", "Who is the current mayor of Taichung?"]) {
    assert.equal(shouldBlockVoiceResearch(q).blocked, false, q);
    assert.equal(isTaichungIncumbent(q), true, q);
  }
  for (const q of ["最新當選的台中市長是誰", "前台中市長是誰", "台中市長候選人是誰", "最新上任台中市長是誰", "台中市長今天去哪裡", "台中市長和台北市長是誰", "台中市長選舉", "台北市長是誰", "2018年台中市長是誰"]) {
    assert.equal(isTaichungIncumbent(q), false, q);
  }
});

test("follow current city navigation and require a matching heading", async () => {
  const nav = '<a href="/123/456/post" title="市長簡歷">市長簡歷</a>';
  const page = "<title>臺中市政府全球資訊網-市長簡歷-林小明</title><h2>林小明</h2>";
  const read = async url => url.endsWith("Nodelist") ? nav : page;
  assert.deepEqual(await readCityMayor(read), { name: "林小明", url: "https://www.taichung.gov.tw/123/456/post" });
  await assert.rejects(readCityMayor(async () => nav.replace("/123", "https://invalid.example")), /directory/);
  await assert.rejects(readCityMayor(async url => (await read(url)).replace("<h2>林", "<h2>陳")), /profile/);
});


test("broad Taiwan and global affairs, industry outlooks and colloquial Hokkien route to live research", () => {
  for (const question of [
    "國內外最近有哪些重要時勢？",
    "現在世界局勢有什麼變化？",
    "台灣半導體產業未來走向",
    "全球 AI 和機器人產業趨勢",
    "這陣世界有啥代誌？",
    "這馬國際有啥重要新聞？",
    "What are the major global developments this week?",
    "What is the outlook for the semiconductor industry?",
  ]) {
    assert.equal(hasCurrentAffairsIntent(question), true, question);
    assert.equal(shouldBlockVoiceResearch(question).blocked, false, question);
  }
  for (const question of ["一加一等於多少", "台中在哪裡", "飯店入住時間是幾點"]) {
    assert.equal(hasCurrentAffairsIntent(question), false, question);
  }
});

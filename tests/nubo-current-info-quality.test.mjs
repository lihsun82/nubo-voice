import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCurrentInfoPrompt,
  currentInfoSourceNotice,
  extractGeminiCitations,
  extractOpenAICitations,
  isBroadTrendQuestion,
  uniqueSourceDomainCount,
} from "../lib/nubo-current-info-quality.ts";

test("extracts and de-duplicates only valid OpenAI URL citations", () => {
  const sources = extractOpenAICitations({
    output: [{ content: [{ annotations: [
      { type: "url_citation", title: "Official", url: "https://www.gov.tw/news/1" },
      { type: "url_citation", title: "Duplicate", url: "https://www.gov.tw/news/1#top" },
      { type: "url_citation", title: "Unsafe", url: "javascript:alert(1)" },
      { type: "other", url: "https://example.com" },
    ] }] }],
  });
  assert.equal(sources.length, 1);
  assert.equal(sources[0].title, "Official");
});

test("extracts grounded Gemini web sources", () => {
  const sources = extractGeminiCitations({
    candidates: [{ groundingMetadata: { groundingChunks: [
      { web: { title: "Reuters", uri: "https://www.reuters.com/world/example" } },
      { web: { title: "AP", uri: "https://apnews.com/article/example" } },
    ] } }],
  });
  assert.equal(sources.length, 2);
  assert.equal(uniqueSourceDomainCount(sources), 2);
});

test("identifies broad current-affairs and trend requests", () => {
  for (const question of [
    "國內外最近有哪些重要時勢？",
    "現在世界局勢有什麼變化？",
    "台灣半導體產業未來走向",
    "全球 AI 和機器人產業趨勢",
  ]) assert.equal(isBroadTrendQuestion(question), true, question);
  assert.equal(isBroadTrendQuestion("一加一等於多少"), false);
});

test("asks for evidence, date separation and fact-versus-analysis separation", () => {
  const prompt = buildCurrentInfoPrompt("全球 AI 產業趨勢", "2026/12/12 21:00");
  assert.match(prompt, /必須實際使用網路搜尋/);
  assert.match(prompt, /事件發生日期與文章發布日期/);
  assert.match(prompt, /至少兩個獨立來源/);
  assert.match(prompt, /已發生事實、來源觀點與你的推論/);
});

test("flags a broad trend answer backed by only one independent domain", () => {
  const sources = [{ title: "One source", url: "https://example.com/news" }];
  assert.match(currentInfoSourceNotice("全球 AI 產業趨勢", sources), /初步整理/);
  assert.equal(currentInfoSourceNotice("今天台中市政府公告", [
    ...sources, { title: "Official", url: "https://www.gov.tw/notice" },
  ]), "");
});

import { newsTopics, selectNews } from "../lib/nubo-current-info-quality.ts";
test("voice news backup covers four guest requests but excludes emergencies and incumbents", () => {
  for (const q of ["國內外最近有哪些重要時事", "最近九十天全球AI機器人和半導體趨勢", "最近國際經濟金融地緣政治有哪些重大變化", "台灣經濟和政治趨勢對旅宿市場的影響"]) {
    assert.equal(newsTopics(q).length, 3);
  }
  for (const q of ["最新台中市長是誰", "國內外地震警報"]) assert.deepEqual(newsTopics(q), []);
});
test("news backup rejects stale, future, invalid links and duplicate outlets", () => {
  const now = Date.UTC(2026,11,12);
  const xml = '<item><title>測試 - 中央社</title><source>中央社</source><link>https://news.google.com/rss/articles/123</link><pubDate>'+new Date(now).toUTCString()+'</pubDate></item>';
  assert.equal(selectNews([xml,xml],7,now).length,1);
  assert.equal(selectNews([xml],7,now+864000000).length,0);
  assert.equal(selectNews([xml],7,now-1000).length,0);
  assert.equal(selectNews([xml.replace("news.google.com","example.org")],7,now).length,0);
});

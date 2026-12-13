import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { roomWakeMatches } from "../lib/nubo-wake-words.ts";

test("guest's selected phrase alone is compiled into the bilingual wake model",()=>{
  const phrases=roomWakeMatches("嗨 NUBO");
  assert.deepEqual(phrases,roomWakeMatches("嗨nubo"));
  assert.ok(phrases.some(row=>row.join(" ")==="h āi n ǔ b ō"));
  assert.ok(phrases.some(row=>row.join(" ")==="HH AY1 N UW1 B OW0"));
  assert.ok(phrases.every(row=>row.length>=6));
  assert.ok(!phrases.some(row=>row.join(" ")==="n ǔ b ō"));
  assert.deepEqual(roomWakeMatches("有人嗎"),[["y","ǒu","r","én","m","a"]]);
});
test("admin Mandarin and English words have supported phones and invalid input cannot enter the recognizer",()=>{
  const tokens=new Set(readFileSync(new URL("../public/room-wake-v1/tokens.txt",import.meta.url),"utf8").trim().split(/\r?\n/).map(s=>s.split(" ")[0]));
  for(const word of ["嗨 NUBO","ha nubo","nubo","兄弟","有人嗎","小寶小寶","新寶你好","Hello NUBO","嘿 NUBO"]) {
    const matches=roomWakeMatches(word);
    assert.ok(matches.length>0 && matches.every(row=>row.every(t=>tokens.has(t))),word);
  }
  for(const input of ["","?", "XQKKK", "😀", "a", "NUBO @anything", "NUBO NUBO NUBO"]) assert.deepEqual(roomWakeMatches(input),[]);
});

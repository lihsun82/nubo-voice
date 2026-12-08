import assert from "node:assert/strict";
import test from "node:test";
import { isLiveFarewell } from "../lib/nubo-live-farewell.ts";

test("accept complete guest farewells including common transcription variants", () => {
  for (const text of ["沒事了", "那，沒事了。", "那没事了，谢谢", "掰掰！", "拜拜", "再見", "再见。", "Bye bye!", "bye-bye", "BYEBYE", "好，謝謝，掰掰"]) {
    assert.equal(isLiveFarewell(text), true, text);
  }
});

test("keep listening for questions, partial phrases, negations and other requests", () => {
  for (const text of ["", "沒事", "拜", "bye", "謝謝", "沒事了嗎？", "那沒事了，我還想問房價", "先不要掛", "我還沒說再見", "「再見」", "再見用英文怎麼說", "附近哪裡可以拜拜", "don't say bye bye"]) {
    assert.equal(isLiveFarewell(text), false, text);
  }
});

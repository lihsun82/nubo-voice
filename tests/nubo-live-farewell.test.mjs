import assert from "node:assert/strict";
import test from "node:test";
import { createLiveFarewellGate, isLiveFarewell } from "../lib/nubo-live-farewell.ts";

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

test("recognize goodbyes and no-more-needs across languages without a locale switch", () => {
  for (const text of [
    "再會", "好啊，多謝，再會！", "無代誌矣", "bô tāi-tsì--ah", "冇事喇", "没事了，再见。",
    "Goodbye!", "Okay, that’s all, thank you. Bye bye!", "I don't need anything else.", "Nothing else, thanks!",
    "さよなら", "もう大丈夫です。ありがとうございました。", "バイバイ！", "안녕히 계세요.", "이제 됐어요. 감사합니다.",
    "Dạ, không còn gì nữa ạ.", "Tạm biệt!", "Hẹn gặp lại", "ไม่มีอะไรแล้วครับ", "Sampai jumpa",
    "Adiós", "Nada más, gracias", "Au revoir", "C’est tout, merci", "Tschüss", "Auf Wiedersehen",
    "Arrivederci", "Tchau", "До свидания!", "مع السلامة", "अलविदा।", "Tot ziens", "Paalam", "Do widzenia",
  ]) assert.equal(isLiveFarewell(text), true, text);
  for (const text of ["안녕", "你好", "好", "감사합니다", "ありがとう", "Dạ", "That's all?", "I didn't say goodbye.",
    "How do I say bye bye in Japanese?", "再見後怎麼再打來", "バイバイってどういう意味", "Adiós, una cosa más", "Tạm biệt nghĩa là gì?"]) {
    assert.equal(isLiveFarewell(text), false, text);
  }
});

function harness(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10000 });
  const close = t.mock.fn();
  const gate = createLiveFarewellGate(close);
  return { gate, count: () => close.mock.callCount(), tick: ms => t.mock.timers.tick(ms) };
}

test("allow delegated languages only against the whole recent guest utterance", async t => {
  const { gate, count, tick } = harness(t);
  assert.equal(await gate.confirm("Viszontlátásra"), false);
  gate.input("Viszontlátásra!");
  assert.equal(await gate.confirm("látásra"), false);
  tick(400);
  const accepted = gate.confirm("viszontlátásra");
  tick(799);
  assert.equal(count(), 0);
  tick(1);
  assert.equal(await accepted, true);
  assert.equal(count(), 1);
  assert.equal(await gate.confirm("Viszontlátásra!"), false);
  gate.input("再見");
  tick(2000);
  assert.equal(count(), 1);
});

test("reject stale, quoted, questioning and cancelled tool results", async t => {
  const { gate, count, tick } = harness(t);
  for (const text of ["「再見」", "沒事了嗎", "How do I say goodbye", "Don't say goodbye", "All done?"]) {
    gate.input(text);
    tick(1300);
    assert.equal(await gate.confirm(text), false, text);
  }
  gate.input("Viszontlátásra!");
  tick(7200);
  assert.equal(await gate.confirm("Viszontlátásra"), false);
  gate.input("Viszontlátásra!");
  const pending = gate.confirm("Viszontlátásra!");
  tick(600);
  gate.input(" is that right?");
  assert.equal(await pending, false);
  tick(2000);
  gate.input("掰掰");
  const manual = gate.confirm("掰掰");
  gate.dispose();
  assert.equal(await manual, false);
  tick(1500);
  assert.equal(count(), 0);
});

test("late confirmation after silence closes once, and new speech cancels a local match", async t => {
  const { gate, count, tick } = harness(t);
  gate.input("さよう");
  gate.input("なら");
  tick(1100);
  gate.input("って何？");
  tick(1300);
  assert.equal(count(), 0);
  gate.input("Näkemiin!");
  tick(1600);
  assert.equal(await gate.confirm("Näkemiin!"), true);
  assert.equal(count(), 1);
});

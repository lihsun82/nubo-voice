import { test } from "node:test";
import assert from "node:assert/strict";
import { staffNeeds } from "../lib/nubo-staff-intent.ts";

test("bookings and in-person check-in are separate requests", () => {
  for (const text of [
    "我欲佇遮歇一暝",
    "我要訂房",
    "想訂個房間",
    "我想訂明天的房間",
    "我要預訂一間雙人房",
    "我 要 订 房",
    "我欲訂房",
    "I'd like to book a room",
    "Can I make a reservation?",
    "部屋を予約したい",
    "Tôi muốn đặt phòng",
  ]) {
    assert.deepEqual(staffNeeds(text), [{ kind: "booking" }], text);
  }
  for (const text of [
    "我要辦理入住",
    "我有訂房，現在要入住",
    "我要check in",
    "check-in",
    "我要辦理 Check In",
    "Checking in",
    "I'd like to check in",
    "チェックインお願いします",
    "체크인 부탁합니다",
    "Tôi muốn nhận phòng",
  ]) {
    assert.deepEqual(staffNeeds(text), [{ kind: "checkin" }], text);
  }
});
test("supply matching keeps quantities with their items and excludes personal information", () => {
  assert.deepEqual(staffNeeds("我是王小姐電話0900000000，請幫我送兩條浴巾、一條毛巾、三支牙刷到202房"), [
    {
      kind: "amenity",
      room: "202",
      items: [
        { name: "浴巾", amount: 2 },
        { name: "毛巾", amount: 1 },
        { name: "牙刷", amount: 3 },
      ],
    },
  ]);
  assert.deepEqual(staffNeeds("我要一瓶礦泉水，101號客房")[0], {
    kind: "amenity",
    room: "101",
    items: [{ name: "礦泉水", amount: 1 }],
  });
  assert.deepEqual(staffNeeds("Please bring two towels to room 202")[0], {
    kind: "amenity",
    room: "202",
    items: [{ name: "毛巾", amount: 2 }],
  });
  assert.deepEqual(
    staffNeeds("我要訂房，還需要一包衛生紙").map((n) => n.kind),
    ["booking", "amenity"],
  );
  for (const text of [
    "我想索取衣架",
    "申請備品",
    "我要備品",
    "請給我牙刷",
    "麻煩補衛生紙",
    "枕頭兩顆",
    "我需要兩瓶水",
    "歯ブラシをください",
    "수건 주세요",
    "cho tôi khăn tắm",
  ])
    assert.equal(staffNeeds(text)[0]?.kind, "amenity", text);
});
test("no alert on withdrawal, routine questions, reservation lookups or maintenance", () => {
  for (const text of [
    "我要知道入住須知",
    "辦理入住需要什麼證件",
    "不是要訂房",
    "我不要辦理入住",
    "幫我取消訂房",
    "我要訂房，不用了",
    "我不需要毛巾",
    "我有訂房",
    "我已經訂房",
    "我要查詢訂房",
    "我要改訂房資料",
    "我訂好了房",
    "我想知道幾點可以入住",
    "入住時間",
    "退房",
    "請問現在有空房嗎",
    "我想知道怎麼訂房",
    "我要問牙刷多少錢",
    "有提供毛巾嗎",
    "幫我處理一下吹風機壞掉了",
    "請幫我處理毛巾髒了",
    "What time can I check in?",
    "I don't need towels",
    "Cancel my booking",
    "My reservation is confirmed",
    "Do you provide toothbrushes?",
    "チェックインは何時ですか？",
    "我想看YouTube",
    "請幫我叫車",
  ]) {
    assert.deepEqual(staffNeeds(text), [], text);
  }
});

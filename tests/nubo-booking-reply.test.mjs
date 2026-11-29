import assert from "node:assert/strict";
import test from "node:test";
import { classifyNuboArrivalIntent, isPlainBookingRequest } from "../lib/nubo-arrival-intent.ts";

test("recognizes a direct Mandarin booking before any model tool call", () => {
  for (const words of ["我要訂房", "我 要 订 房 。", "我 要 定 房 。", "我想訂一間房", "請幫我預訂房間", "我要訂房，我要訂房"]) {
    assert.equal(isPlainBookingRequest(words), true, words);
    assert.equal(classifyNuboArrivalIntent(words), "booking", words);
  }
});

test("keeps cancellations, existing bookings, details and other languages on their normal reply paths", () => {
  for (const words of ["我 不 要 订 房", "我要取消訂房", "我要訂房，但不是今天", "我已經訂房了", "請打開訂房網頁",
    "我欲訂房", "I'd like to book a room", "部屋を予約したいです"]) {
    assert.equal(isPlainBookingRequest(words), false, words);
  }
  assert.equal(classifyNuboArrivalIntent("我 不 要 订 房"), null);
  assert.equal(classifyNuboArrivalIntent("I'd like to book a room"), "booking");
});

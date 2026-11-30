import assert from "node:assert/strict";
import test from "node:test";
import { classifyNuboGuestServiceTranscript } from "../lib/nubo-guest-service-alert.ts";
import { classifyNuboArrivalIntent, isPlainBookingRequest, isPlainFrontDeskRequest } from "../lib/nubo-arrival-intent.ts";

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

test("the local acknowledgement covers the tablet's first check-in request without guessing intent", () => {
  for (const phrase of ["我要入住", "我 要 入 住 。", "我要辦理入住", "我们想办理入住", "我要訂房"]) {
    assert.equal(isPlainFrontDeskRequest(phrase), true, phrase);
  }
  for (const phrase of ["我不要入住", "我要入住，請問有早餐嗎", "我要入住明天的雙人房", "幾點入住", "入住", "I want to check in"]) {
    assert.equal(isPlainFrontDeskRequest(phrase), false, phrase);
  }
});

test("bare check-in uses the arrival notice without starting a second staff service request", () => {
  assert.equal(classifyNuboGuestServiceTranscript("我 要 入 住 。").matched, false);
  assert.equal(classifyNuboGuestServiceTranscript("我要入住，但房間冷氣漏水").matched, true);
});

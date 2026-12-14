import test from "node:test";
import assert from "node:assert/strict";
import { readInventory } from "../lib/pms-read.ts";
import { stayAnswer, stayRequest } from "../lib/nubo-live-stay.ts";

const init = { method: "POST", body: '{"adults":2}', cache: "no-store" };
test("inventory retries one lost connection or gateway error with identical query and shared deadline", async () => {
  for (const failure of [502, 504, new TypeError("offline")]) {
    const calls = [];
    const response = await readInventory(async (_, opts) => {
      calls.push(opts);
      if (calls.length > 1) return Response.json({ ok: true });
      if (failure instanceof Error) throw failure;
      return new Response(null, { status: failure });
    }, "https://example.invalid/", init);
    assert.equal(response.status, 200);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].signal, calls[1].signal);
    assert.deepEqual(calls[1], { ...init, signal: calls[0].signal });
  }
});
test("do not replay invalid queries, authorization, throttling or unverified readiness", async () => {
  for (const status of [400,401,403,429,503]) {
    let attempts = 0;
    const reply = Response.json({error:"room_readiness_unverified"}, {status});
    assert.equal(await readInventory(async () => { attempts++; return reply; }, "", init),reply);
    assert.equal(attempts,1);
  }
  let attempts = 0;
  await assert.rejects(readInventory(async () => { attempts++; throw new TypeError("offline"); }, "", init));
  assert.equal(attempts,2);
});
test("unverified rooms and expired offers never become confirmed inventory", () => {
  const stay = stayRequest({checkIn:"2027-01-01",nights:1,adults:2});
  const unknown = stayAnswer(stay,{ok:false,code:"room_readiness_unverified"});
  assert.match(unknown.speechText,/無法確認即時房況/);
  assert.doesNotMatch(unknown.speechText,/客滿|有房|新台幣/);
  const expired = stayAnswer(stay,{covered:true,source:"live",asOf:new Date(Date.now()-310000).toISOString(),
    roomTypes:[{availableCount:1}],bookingOffers:[{roomCode:"CD",roomName:"雙人房"}]});
  for (const answer of [unknown,expired]) {
    assert.equal(answer.inventoryConfirmed,false);
    assert.deepEqual(answer.bookingOffers,[]);
    assert.equal(answer.handoff,"none");
  }
});

test("unknown amenity floor directs guests to the hotel without general inventory", () => {
  const stay = stayRequest({ checkIn:"2027-01-01", nights:1, adults:2, requiredAmenities:["bathtub"] });
  const answer = stayAnswer(stay, { ok:false, code:"floor_inventory_unavailable" });
  assert.equal(answer.inventoryConfirmed,false);
  assert.equal(answer.referenceOnly,null);
  assert.match(answer.speechText,/04-2223-1157/);
  assert.deepEqual(answer.bookingOffers,[]);
});

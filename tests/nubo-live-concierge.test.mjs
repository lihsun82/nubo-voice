import test from "node:test";
import assert from "node:assert/strict";
import { stayRequest, stayAnswer } from "../lib/nubo-live-stay.ts";
import { placeRequest } from "../lib/nubo-live-nearby.ts";
import { LIVE_CONCIERGE_INSTRUCTION, KIOSK_CONCIERGE_INSTRUCTION } from "../lib/nubo-kiosk-session.ts";
import { GuestBookingHandoff } from "../lib/nubo-booking-handoff.ts";
const dates = { checkIn:"2026-12-11", nights:3, adults:2 };
test("require a real stay range and compute across calendar boundaries", () => {
  for (const change of [{nights:undefined},{adults:0},{checkIn:"2026-02-31"},{nights:0},{nights:1.5},{checkOut:"2026-12-12"}])
    assert.equal(stayRequest({...dates,...change}),null);
  assert.equal(stayRequest({...dates,checkIn:"2026-12-31"}).args.checkOut,"2027-01-03");
  assert.equal(stayRequest({...dates,nights:undefined,checkOut:"2026-12-14"}).nights,3);
});
test("PMS results, empty rooms and unknown readiness remain separate", () => {
  const controller = new GuestBookingHandoff(()=>assert.fail("must not auto-book"),()=>{});
  const request = stayRequest({...dates,navigation:"information_only"});
  const result = {covered:true,source:"live",inventoryView:"guest-room-types-v1",asOf:new Date().toISOString()};
  const answer = count => stayAnswer(request,controller.inventory(controller.invalidate(),"stay",request.args,{
    ...result,roomTypes:[{code:"CD",name:"智享雙人房",availableCount:count}]}));
  const quote=answer(3);
  assert.deepEqual(quote.reference.nightly.map(n=>n.twd),[2280,2780,1980]);
  assert.equal(quote.reference.totalTwd,7040);
  assert.equal(quote.stay.adults,2);
  assert.equal(quote.roomTypes,undefined);
  assert.deepEqual(answer(0).bookingOffers,[]);
  assert.equal(answer(0).inventoryConfirmed,true);
  const unavailable = stayAnswer(request,controller.inventory(controller.invalidate(),"stay",request.args,{
    ok:false,code:"room_readiness_unverified"}));
  assert.equal(unavailable.referenceOnly.totalTwd,7040);
  assert.equal(unavailable.inventoryConfirmed,false);
  assert.deepEqual(unavailable.bookingOffers,[]);
  assert.equal(controller.request({purpose:"stay",roomCode:"CD"},null).ok,false);
  assert.equal(stayAnswer(stayRequest({...dates,requiredAmenities:["bidet"]}),{ok:false}).referenceOnly,null);
  assert.equal(stayAnswer(stayRequest({...dates,roomCode:"PS"}),{ok:false}).referenceOnly,null);
});
test("the hotel and its common aliases use Yizhong without changing dietary needs or explicit cities", () => {
  for (const location of [undefined,"台中一中","飯店附近","臺中市北區錦新街18號","一中商圈","AINUBO HOTEL"])
    assert.deepEqual(placeRequest("一中商圈週邊美食",location),{query:"美食餐廳",location:"台中市北區一中商圈",limit:10,radiusMeters:1800});
  assert.equal(placeRequest("素食餐廳").query,"素食餐廳");
  assert.equal(placeRequest("餐廳","台北車站").location,"台北車站");
  assert.match(LIVE_CONCIERGE_INSTRUCTION,/search_nearby/);
  assert.doesNotMatch(LIVE_CONCIERGE_INSTRUCTION,/20字內/);
  assert.match(KIOSK_CONCIERGE_INSTRUCTION,/20字內/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { stayAnswer, stayRequest } from "../lib/nubo-live-stay.ts";
import { GuestBookingHandoff } from "../lib/nubo-booking-handoff.ts";
const require = createRequire(import.meta.url);
const date = days => new Date(Date.now()+28800000+86400000*days).toISOString().slice(0,10);
for (const rest of [false,true]) {
  const route = rest ? "rest-availability" : "availability";
  test(route+" uses live sellable counts for booking even when readiness is absent", async t => {
    const url = "https://pms.example/"+route;
    process.env.NUBO_PMS_AVAILABILITY_URL = url;
    process.env.NUBO_PMS_REST_AVAILABILITY_URL = url;
    process.env.NUBO_PMS_AVAILABILITY_TOKEN = "dummy-local-pms-token-for-synthetic-reads";
    const {POST} = require("../.next/server/app/api/pms/v1/"+route+"/route.js").routeModule.userland;
    const query = rest ? {startAt:"now",durationMinutes:180} : {checkIn:date(0),checkOut:date(1),adults:2};
    const input = async () => {
      const req = new Request("https://nubo.ainubo.com/api/pms/v1/"+route, {
        method:"POST",body:JSON.stringify(query),headers:{Origin:"https://nubo.ainubo.com",
        "Content-Type":"application/json",Accept:"application/vnd.nubosci.room-types.v1+json"}});
      req.cookies = new Map();
      return POST(req);
    };
    const row = {code:"CD",name:"智享雙人",availableCount:2,roomNumber:"701"};
    let roomTypes = [row], offset=0;
    const upstream=t.mock.method(globalThis,"fetch",async (target,opts)=>{
      assert.equal(target,url);
      assert.equal(opts.cache,"no-store");
      assert.equal(opts.headers["X-Nubo-Readiness"],undefined);
      return Response.json({...query, ...(rest ? {startAt:new Date().toISOString()} : {}),
        propertyId:"ainubo-taichung-jinxin",inventoryView:"guest-room-types-v1",
        asOf:new Date(Date.now()+offset).toISOString(),roomTypes});
    });
    const sales=await (await input()).json();
    assert.deepEqual(sales.roomTypes,[{code:row.code,name:row.name,availableCount:2,photoFloor:"7F"}]);
    const c=new GuestBookingHandoff(()=>assert.fail(),()=>{});
    const output=c.inventory(c.invalidate(),rest?"rest":"stay",{...query,navigation:"information_only"},sales);
    assert.equal(output.bookingOffers[0].roomCode,"CD");
    assert.equal(output.handoff,"none");
    if(!rest) {
      const answer=stayAnswer(stayRequest(query),output);
      assert.equal(answer.inventoryConfirmed,true);
      assert.match(answer.speechText,/目前有智享雙人/);
      assert.doesNotMatch(answer.speechText,/清潔|整理|櫃檯/);
    }
    offset=-310000;
    assert.equal((await input()).status,503);
    offset=0;
    roomTypes=[{...row,availableCount:0,readyAvailableCount:1}];
    assert.equal((await (await input()).json()).roomTypes[0].availableCount,0);
    roomTypes=[{...row,readyAvailableCount:0}];
    assert.equal((await (await input()).json()).roomTypes[0].availableCount,2);
    roomTypes=[row,{...row,code:"CT",readyAvailableCount:1}];
    assert.deepEqual((await (await input()).json()).roomTypes.map(r=>r.availableCount),[2,2]);
    assert.equal(upstream.mock.callCount(),5);
  });
}

import test from "node:test";
import assert from "node:assert/strict";
import {makeQuery,verifiedAnswer} from "../app/desk-lookup/live/inventory/model.ts";
import {taipeiDate} from "../app/desk-lookup/live/dates.ts";
import {DeskLipClock} from "../lib/nubo-v5-timing.ts";

const now=Date.parse("2026-12-20T16:05:10Z");
const args={checkIn:taipeiDate(now),adults:2,nights:1};
const stay=(options={})=>makeQuery({name:"pms_check_availability",args:{...args,...options}},now);
const data={propertyId:"ainubo-taichung-jinxin",inventoryView:"guest-room-types-v1",asOf:new Date(now).toISOString(),source:"live",covered:true,ready:true,
  roomTypes:[{name:"雙人房",code:"CD",availableCount:3},{name:"雙床房",code:"CT",availableCount:0}]};

test("only a real active request can show the live desk headset",()=>{
 const c=new DeskLipClock(true,true);
 c.caption("我來幫您查詢",0,500,5);
 assert.equal(c.sample(6,0,false).mode,"listen");
 const done=c.beginLookup("pms_check_availability",50);
 assert.equal(c.sample(100,.09,true).mode,"check");
 assert.equal(c.sample(12000,0,false).mode,"check");
 done(12500);
 assert.equal(c.sample(12540,.09,true).mode,"speak");
 const stale=c.beginLookup("pms_check_availability",13000);
 c.guest();
 const next=c.beginLookup("pms_check_rest_availability",13100);
 stale(13500);
 assert.equal(c.sample(14100,0,false).mode,"check");
 c.reset();next(14200);assert.equal(c.sample(14300,0,false).mode,"listen");
});
test("Taiwan midnight and a single room, all extra input is dropped",()=>{
 assert.deepEqual(stay({url:"ignore",transcript:"ignore",guestId:1}).body,
 {checkIn:"2026-12-21",checkOut:"2026-12-22",adults:2});
 assert.equal(makeQuery({name:"pms_lookup_reservation",args},now),null);
 for(const invalid of [{adults:5},{adults:0},{adults:1.5},{checkIn:"2026-12-20"},{checkOut:"2026-12-25"},{nights:null},{requiredAmenities:["test"]}])assert.equal(stay(invalid),null);
});
test("verified real room types only, no counts, no prices or private fields",()=>{
 const answer=verifiedAnswer(stay(),{...data,guestName:"private"},now);
 assert.equal(answer.inventoryConfirmed,true);
 assert.deepEqual(answer.availableRooms,[{name:"雙人房",code:"CD"}]);
 assert.doesNotMatch(JSON.stringify(answer),/availableCount|private|price|雙床/);
 assert.match(verifiedAnswer(stay({roomCode:"CT"}),data,now).speechText,/另有/);
 assert.match(verifiedAnswer(stay(),{...data,roomTypes:[data.roomTypes[1]]},now).speechText,/沒有符合/);
});
test("stale or malformed PMS data never becomes sold out",()=>{
 for (const invalid of [{propertyId:"other"},{source:"snapshot"},{asOf:"bad"},{ready:false},{covered:false},
    {asOf:new Date(now-300001).toISOString()},{roomTypes:[]},{roomTypes:[{...data.roomTypes[1],availableCount:-1}]},
    {roomTypes:[data.roomTypes[0],data.roomTypes[0]]}]){
   const answer=verifiedAnswer(stay(),{...data,...invalid},now);
   assert.equal(answer.inventoryConfirmed,false);
   assert.match(answer.speechText,/無法確認/);
 }
});
test("facility-scoped and short-stay results need matching scope and time",()=>{
 const floor=stay({requiredAmenities:["bathtub"]});
 assert.equal(verifiedAnswer(floor,data,now).inventoryConfirmed,false);
 assert.equal(verifiedAnswer(floor,{...data,inventoryView:"guest-room-types-by-floor-v1",floors:[8]},now).inventoryConfirmed,true);
 const q=makeQuery({name:"pms_check_rest_availability",args:{startAt:"now",durationMinutes:120}},now);
 const result={...data,startAt:data.asOf,durationMinutes:120};
 assert.equal(verifiedAnswer(q,result,now).inventoryConfirmed,true);
 assert.equal(verifiedAnswer(q,{...result,durationMinutes:180},now).inventoryConfirmed,false);
 assert.equal(verifiedAnswer(q,{...result,startAt:new Date(now-3600000).toISOString()},now).inventoryConfirmed,false);
});

import {InventoryTurn} from "../app/desk-lookup/live/turn.ts";
test("a trailing guest fragment received after the tool cannot cancel the request",()=>{
 const turn=new InventoryTurn();
 assert.equal(turn.guest("今天兩位一晚",100,2400,true,2500),true);
 turn.level(.2,2500);
 turn.lookup(2520);
 turn.level(.12,2630);
 assert.equal(turn.guest("還有雙人房嗎",2400,2740,true,2904),false);
 assert.equal(turn.guest("嗎",2740,2940,true,3500),false);
 turn.level(.1,3830);turn.level(.14,3940);
 assert.equal(turn.guest("我想另外問",3800,3950,true,4050),true);
});
test("a new guest instruction, even split, or a later turn supersedes a lookup",()=>{
 const turn=new InventoryTurn();
 turn.lookup(300);
 assert.equal(turn.guest("改",undefined,undefined,true,560),false);
 assert.equal(turn.guest("成明天",undefined,undefined,false,680),true);
 turn.lookup(1500);
 assert.equal(turn.guest("what about tomorrow",undefined,undefined,true,5400),true);
});

test("generic double room is not a PMS code, twin and exact room names stay distinct",()=>{
 const both={...data,roomTypes:[{name:"智享雙人房",code:"CD",availableCount:2},{name:"智享雙床房",code:"CT",availableCount:1}]};
 for(const roomCode of ["double","DBL","雙人房","智享雙人房","CD"]){
   const s=verifiedAnswer(stay({roomCode}),both,now).speechText;
   assert.match(s,/目前有智享雙人房/);
   assert.doesNotMatch(s,/未查到|雙床房/);
 }
 assert.match(verifiedAnswer(stay({roomCode:"TWIN"}),both,now).speechText,/目前有智享雙床房/);
 assert.match(verifiedAnswer(stay({roomCode:"PD"}),both,now).speechText,/未查到指定房型/);
 assert.doesNotMatch(verifiedAnswer(stay({roomCode:"unspecified"}),both,now).speechText,/未查到/);
});

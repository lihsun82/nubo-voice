import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {deskFields,orderMessage,deskOrderInstructions,deskOrderTool} from "./desk-order.ts";
import {liveOrderQuery,hotel,arrivalDate,orderBudget} from "./desk-order-live.ts";
import {submitDeskOrder} from "./desk-order-client.ts";

const fields={sourceOrderNo:"00123456",surname:"林"};
const dummy={NUBO_DESK_ORDER_READ_URL:"https://pms.ainubohub.com/api/voice/v1/mock-source-order",
  NUBO_DESK_ORDER_READ_TOKEN:"mock-only-credential-for-unit-tests".repeat(2)};
const row=()=>({checkIn:arrivalDate(Date.now()),checkOut:arrivalDate(Date.now()+86400000),status:"confirmed",stayStatus:"not_checked_in"});
const data=id=>({propertyId:hotel,requestId:id,asOf:new Date().toISOString(),matchedBy:"sourceOrderNo+surname",
  source:"live",matched:true,matchCount:1,reservation:row()});
const signal=()=>new AbortController().signal;
const live=(alter=v=>v,query=fields)=>liveOrderQuery(query,signal(),dummy,async(_u,i)=>Response.json(alter(data(JSON.parse(i.body).requestId))));
const src=p=>readFileSync(new URL(p,import.meta.url),"utf8");
test("exact platform reference, leading zeroes, Chinese dictated digits and compound names",()=>{
  for(const sourceOrderNo of ["００１２３４５６","零零一二三四五六","0 0 1 2 3 4 5 6","00123456"])assert.deepEqual(deskFields({sourceOrderNo,surname:" 林 "}),fields);
  for(const surname of ["歐陽","O’Neill","de la Cruz","Nguyễn","山田","林"])
    assert.deepEqual(deskFields({sourceOrderNo:"AB-02.17/9",surname}),{sourceOrderNo:"AB-02.17/9",surname});
});
test("reject numeric input, missing details, ambiguous letters and unrelated private fields",async()=>{
  for(const q of [{},null,{...fields,sourceOrderNo:123456},{...fields,surname:""},{...fields,surname:"林123"},
    {...fields,sourceOrderNo:"X AB333"},{...fields,bookingReference:"xx"},{...fields,phone:"0912345678"},{...fields,sourceOrderNo:"1234\n"}]){
    assert.equal(deskFields(q),null);
    assert.equal((await liveOrderQuery(q,signal(),dummy,async()=>{throw Error("should not send");})).outcome,"invalid");
  }
});
test("practice sends only non-identifying case codes to the isolated test handler",async()=>{
  const {trialRoundTrip}=await import("./desk-order-probe.ts");
  let calls=0;
  for(const [q,status] of [[fields,"verified"],[{...fields,surname:"陳"},"review"],[{...fields,sourceOrderNo:"123456"},"review"],[{...fields,sourceOrderNo:"XX-123456"},"review"]]){
    const a=await submitDeskOrder(q,"practice",signal(),async(path,req)=>{
      calls++;
      assert.equal(path,"/api/desk-live/source-order");
      const body=JSON.parse(req.body);
      assert.deepEqual(Object.keys(body),["fixture"]);
      assert.doesNotMatch(req.body,/123456|林|陳/);
      return Response.json(await trialRoundTrip(body.fixture,req.signal));
    });
    assert.equal(a.outcome,status);assert.equal(a.via,"practice");
    assert.match(orderMessage(a),/演練/);
  }
  assert.equal(calls,4);
});
test("live mode cannot match synthetic test input on an outage or a spoofed practice response",async()=>{
  let n=0;
  for(const reply of [Response.json({via:"practice",outcome:"verified",asOf:new Date().toISOString()}),Response.json({outcome:"verified",via:"pms"},{status:503}),new Response("bad")]){
    const r=await submitDeskOrder(fields,"live",signal(),async (url,init)=>{
      n++;assert.equal(url,"/api/desk-live/source-order");assert.equal(init.method,"POST");assert.equal(init.redirect,"error");
      assert.equal(init.cache,"no-store");assert.deepEqual(JSON.parse(init.body),fields);return reply;
    });
    assert.equal(r.outcome,"unavailable");
  }assert.equal(n,3);
});
test("each call goes to PMS with only the two inputs, property and fresh request ID; answer has no PII",async()=>{
  const ids=new Set();let count=0;
  const send=async (url,opts)=>{
    assert.equal(url,dummy.NUBO_DESK_ORDER_READ_URL);assert.equal(opts.method,"POST");assert.equal(opts.redirect,"error");
    assert.equal(opts.cache,"no-store");assert.equal(opts.credentials,"omit");assert.equal(opts.headers.Authorization,"Bearer "+dummy.NUBO_DESK_ORDER_READ_TOKEN);
    const body=JSON.parse(opts.body);
    assert.deepEqual(body,{propertyId:hotel,requestId:body.requestId,...fields});ids.add(body.requestId);
    const result=data(body.requestId);count++;
    Object.assign(result.reservation,{surname:fields.surname,roomNo:"999",sourceOrderNo:fields.sourceOrderNo,email:"test@example.org"});
    if(count===2)result.reservation.status="cancelled";
    return Response.json(result);
  };
  const first=await liveOrderQuery(fields,signal(),dummy,send),second=await liveOrderQuery(fields,signal(),dummy,send);
  assert.equal(first.outcome,"verified");assert.equal(first.via,"pms");assert.equal(second.outcome,"review");assert.equal(ids.size,2);
  assert.deepEqual(Object.keys(first).sort(),["asOf","outcome","via"]);
});
test("mismatched surname, another order, ambiguous order, inactive or wrong date all get the same limited answer",async()=>{
  const updates=[{matched:false,matchCount:0},{matched:true,matchCount:2},{matched:false,matchCount:2},
    ...[{status:"cancelled"},{status:"no_show"},{stayStatus:"checked_in"},{stayStatus:"checked_out"},
      {stayStatus:"cancelled"},{stayStatus:"no_show"},{checkIn:arrivalDate(Date.now()+86400000),checkOut:arrivalDate(Date.now()+172800000)}].map(x=>({reservation:{...row(),...x}}))];
  for(const changes of updates){
    const result=await live(x=>({...x,...changes}));assert.equal(result.outcome,"review");
    assert.equal(orderMessage(result),orderMessage({outcome:"review",via:"pms"}));
  }
});
test("late, future, old snapshot, wrong property, mismatched request and internal ID responses never verify",async()=>{
  for(const changes of [{source:"snapshot"},{propertyId:"other-property"},{requestId:"old"},{matchedBy:"bookingReference+surname"},
    {matchCount:undefined},{asOf:new Date(Date.now()-10000).toISOString()},{asOf:new Date(Date.now()+10000).toISOString()},
    {reservation:{...row(),checkOut:row().checkIn}},{reservation:{...row(),checkIn:"2027-02-30"}}]){
    assert.equal((await live(x=>({...x,...changes}))).outcome,"unavailable");
  }
});
test("no endpoint or dedicated key, abort, unsafe origins and redirects cannot send",async()=>{
  let count=0;
  for(const config of [{},{...dummy,NUBO_DESK_ORDER_READ_TOKEN:""},{...dummy,NUBO_DESK_ORDER_READ_URL:"https://other.invalid/api/reservation"},
    {...dummy,NUBO_DESK_ORDER_READ_URL:"https://pms.ainubohub.com/api/voice/v1/availability"},
    {...dummy,NUBO_DESK_ORDER_READ_URL:"https://pms.ainubohub.com/api/reservation?test=1"}]){
    assert.equal((await liveOrderQuery(fields,signal(),config,async()=>{count++})).outcome,"unavailable");
  }
  await liveOrderQuery(fields,AbortSignal.abort(),dummy,async()=>{count++});assert.equal(count,0);
});
test("upstream failure, oversized message, invalid data or cancellation never yields a booking",async()=>{
  for(const fn of [async()=>{throw Error("offline")},async()=>new Response("malformed"),async()=>Response.json("x".repeat(18000)),async()=>Response.json({},{status:404}),
    async()=>Response.json({},{status:403}),async()=>Response.json({},{status:502})]){
      const answer=await liveOrderQuery(fields,signal(),dummy,fn);assert.deepEqual(answer,{outcome:"unavailable",via:"none"});
  }
  const ac=new AbortController();const res=await liveOrderQuery(fields,ac.signal,dummy,async(_url,i)=>{ac.abort();return Response.json(data(JSON.parse(i.body).requestId))});
  assert.equal(res.outcome,"unavailable");
});
test("four-second timeout fail-closed",async()=>{
  const start=Date.now();
  const answer=await liveOrderQuery(fields,signal(),dummy,async (_url,init)=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error("did not abort")),6200);
    init.signal.addEventListener("abort",()=>{clearTimeout(timer);reject(Error("deadline"))},{once:true});
  }));
  assert.equal(answer.outcome,"unavailable");assert.ok(Date.now()-start<6000);
});
test("Taipei midnight and single sandbox rate cap",()=>{
  assert.equal(arrivalDate(Date.parse("2026-12-31T16:00:00Z")),"2027-01-01");
  const allow=orderBudget();
  for(let i=0;i<10;i++)assert.equal(allow(i),true);
  assert.equal(allow(59_999),false);assert.equal(allow(60_000),true);
});
test("trial voice tool has no room, payment or other identifiers",()=>{
  assert.deepEqual(deskOrderTool.parameters.required,["sourceOrderNo","surname"]);
  assert.match(deskOrderInstructions(false),/虛構/);assert.match(deskOrderInstructions(true),/via=pms/);
  const api=src("../app/api/desk-live/source-order/route.ts");
  assert.match(api,/!sandbox\(\)/);assert.match(api,/!trialPass\(req\)/);assert.match(api,/await getGuestDeviceSession\(req\)/);
  assert.doesNotMatch(api+src("./desk-order-live.ts"),/snapshot|console\.|findPmsReservation|NUBO_PMS_AVAILABILITY_TOKEN|NUBO_PMS_PUSH_TOKEN/);
  const client=src("../components/NuboLiveVoiceConsole.tsx");
  assert.match(client,/orderMode=isDesk\?trial\?\.orderMode:undefined/);
  assert.match(client,/if\(!orderMode\)\{trackStaffTurn/);
  assert.match(src("../app/api/web-voice/route.ts"),/tools: trial \? \[deskOrderTool/);
});

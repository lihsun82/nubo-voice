import {test} from "node:test";
import assert from "node:assert/strict";
import {randomBytes, randomUUID, createHash} from "node:crypto";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {createSourceOrderReader,readFromView} from "../integrations/jinxin-pms/source-order.mjs";
import {hotel,liveOrderQuery,arrivalDate,orderConfiguration} from "./desk-order-live.ts";
import {trialRoundTrip,testOrderConnection} from "./desk-order-probe.ts";
import {orderMessage} from "./desk-order.ts";
import {submitDeskOrder} from "./desk-order-client.ts";
import {trialPass,valid,origin} from "./desk-live-pass.ts";

const secret=randomBytes(32).toString("hex");
const config={NUBO_DESK_ORDER_READ_TOKEN:secret,NUBO_DESK_ORDER_READ_URL:"https://pms.ainubohub.com/api/voice/v1/source-order"};
const signal=()=>new AbortController().signal;
const now=Date.now();
const fields={sourceOrderNo:"00007-ABC",surname:"歐陽"};
const validRow={...fields,propertyId:hotel,checkIn:arrivalDate(now),checkOut:arrivalDate(now+86400000),
  stayStatus:"not_checked_in",status:"confirmed"};
const fetchHandler=handle=>async(url,opts)=>handle(new Request(url,opts));
const testRow=async(row,fieldsToTest=fields)=>liveOrderQuery(fieldsToTest,signal(),config,
  fetchHandler(createSourceOrderReader({readCurrent:()=>Array.isArray(row)?row:[row],token:secret})));
test("current DB connection: two reads see a cancellation without a sync and the reader issues SELECT only",async(t)=>{
  const dir=mkdtempSync(join(tmpdir(),"jj1-order-"));
  const filename=join(dir,"trial.sqlite");
  const writer=new DatabaseSync(filename);
  writer.exec("CREATE TABLE orders (property_id TEXT, internal_id TEXT, source_order_no TEXT, surname TEXT, status TEXT, stay_status TEXT, check_in TEXT, check_out TEXT)");
  writer.exec("CREATE VIEW nubo_jinxin_voice_orders AS SELECT property_id, source_order_no, surname, status, stay_status, check_in, check_out FROM orders");
  const add=writer.prepare("INSERT INTO orders VALUES (?,?,?,?,?,?,?,?)");
  add.run(hotel,"JX-5432",fields.sourceOrderNo,fields.surname,"confirmed","not_checked_in",validRow.checkIn,validRow.checkOut);
  add.run("another-site","JX-2222",fields.sourceOrderNo,fields.surname,"confirmed","not_checked_in",validRow.checkIn,validRow.checkOut);
  const reader=new DatabaseSync(filename,{readOnly:true});
  t.after(()=>{reader.close();writer.close();rmSync(dir,{recursive:true,force:true});});
  let reads=0;
  const read=readFromView(reader);
  const handle=createSourceOrderReader({readCurrent:q=>{reads++;return read(q)},token:secret});
  const check=async f=>liveOrderQuery(f,signal(),config,fetchHandler(handle));
  assert.equal((await check(fields)).outcome,"verified");
  for(const variant of [{surname:"歐"},{surname:"歐陽一"},{sourceOrderNo:"JX-5432"},{sourceOrderNo:"7-ABC"}])
    assert.equal((await check({...fields,...variant})).outcome,"review");
  writer.exec("UPDATE orders SET status='cancelled'");
  assert.equal((await check(fields)).outcome,"review");
  assert.equal(reads,6);
  assert.equal(reader.prepare("SELECT total_changes() AS n").get().n,0);
});
test("only the channel reference participates, including leading zeros, case and separators",async()=>{
  for(const key of ["來源單號","通路單號","sourceOrderNo"]){
    const row={...validRow,sourceOrderNo:undefined,[key]:fields.sourceOrderNo};
    assert.equal((await testRow(row)).outcome,"verified");
  }
  for(const variant of [{sourceOrderNo:undefined,bookingReference:fields.sourceOrderNo},{sourceOrderNo:5},
    {來源單號:"not-a-match"},{sourceOrderNo:"00007-abc"},{sourceOrderNo:"00007ABC"},{propertyId:"other"}])
    assert.equal((await testRow({...validRow,...variant})).outcome,"unavailable");
});
test("zero, duplicate even with another surname, split or absent verified surname do not qualify",async()=>{
  for(const row of [[],[validRow,{...validRow,surname:"陳"}],{...validRow,ambiguous:true},
    {...validRow,surname:undefined,fullName:"歐陽測試"},{...validRow,stayStatus:"checked_in"},{...validRow,status:"cancelled"}]){
    const a=await testRow(row);
    assert.equal(a.outcome,"review");
    assert.equal(orderMessage(a),orderMessage({outcome:"review",via:"pms"}));
  }
});
test("surname comparison is exact after Unicode normalization and casing",async()=>{
  const row={...validRow,surname:"Mu\u0308ller"};
  assert.equal((await testRow(row,{...fields,surname:"MÜLLER"})).outcome,"verified");
  assert.equal((await testRow(row,{...fields,surname:"Muller"})).outcome,"review");
});
const validBody=()=>({...fields,requestId:randomUUID(),propertyId:hotel});
function req(body,opts={}){
  return new Request("https://local.invalid/lookup",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+secret,...opts},body:JSON.stringify(body)});
}
test("missing authority, browser/foreign property, extra field or representation error cannot read",async()=>{
  let n=0;
  const handle=createSourceOrderReader({token:secret,readCurrent:()=>{n++;return []}});
  for(const request of [req(validBody(),{authorization:""}),req(validBody(),{origin:"https://local.invalid"}),
    req({...validBody(),propertyId:"other"}),req({...validBody(),reservationId:"JX-5432"}),req({...validBody(),surname:"".padStart(1200,"0")}),
    req({...validBody(),sourceOrderNo:456}),req({...validBody(),surname:""}),req({...validBody(),requestId:"invalid"})]){
    const r=await handle(request);
    assert.ok([400,401,403].includes(r.status));assert.match(r.headers.get("cache-control"),/no-store/);
  }
  assert.equal(n,0);
});
test("reader responds without order number, full name, device or contact info and rejects bad upstream",async()=>{
  const handle=createSourceOrderReader({token:secret,readCurrent:()=>[{...validRow,room:"405",phone:"missing",note:"private",bookingReference:"internal"}]});
  const res=await handle(req(validBody()));
  const v=await res.json();
  assert.equal(v.matched,true);
  assert.deepEqual(Object.keys(v.reservation).sort(),["checkIn","checkOut","status","stayStatus"]);
  assert.doesNotMatch(JSON.stringify(v),/歐陽|00007-ABC|405|internal|private/);
  const failed=createSourceOrderReader({token:secret,readCurrent:()=>{throw Error("private")}});
  const r=await failed(req(validBody()));
  assert.equal(r.status,503);assert.doesNotMatch(await r.text(),/private/);
});
test("connection state and canary distinguish missing settings, refused access, and a current reply",async t=>{
  assert.equal(orderConfiguration({}),"missing");
  assert.equal(orderConfiguration({...config,NUBO_DESK_ORDER_READ_TOKEN:""}),"incomplete");
  assert.equal(orderConfiguration({...config,NUBO_DESK_ORDER_READ_URL:"https://pms.ainubohub.com/api/reservation/cancel"}),"incomplete");
  assert.equal(orderConfiguration(config),"ready");
  assert.deepEqual(await testOrderConnection(signal()),{connection:"missing"});
  Object.assign(process.env,config);
  t.after(()=>{for(const k of Object.keys(config))delete process.env[k];});
  const send=t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:403}));
  assert.equal((await testOrderConnection(signal())).connection,"unavailable");
  assert.equal((await trialRoundTrip("valid",signal())).outcome,"unavailable");
  send.mock.mockImplementation(fetchHandler(createSourceOrderReader({token:secret,readCurrent:q=>{
    assert.match(q.sourceOrderNo,/^JJ1-/);return [];
  }})));
  assert.equal((await testOrderConnection(signal())).connection,"responded");
});
test("JJ1 all seven scenarios run the read adapter in-process with no access to the hotel",async t=>{
  const send=t.mock.method(globalThis,"fetch",()=>{throw Error("external call");});
  for(const [key,outcome] of Object.entries({valid:"verified",surname:"review",internal:"review",duplicate:"review",
    cancelled:"review",checked:"review",tomorrow:"review",unmatched:"review"})){
    const r=await trialRoundTrip(key,signal());assert.equal(r.outcome,outcome);assert.equal(r.via,"practice");assert.match(orderMessage(r),/演練/);
  }
  assert.equal((await trialRoundTrip("unknown",signal())).outcome,"invalid");
  assert.equal(send.mock.callCount(),0);
});
test("practice cannot masquerade as PMS, nor vice versa, and aborts never pass",async()=>{
  const fake=async()=>Response.json({via:"pms",outcome:"verified",asOf:new Date().toISOString()});
  assert.equal((await submitDeskOrder(fields,"practice",signal(),fake)).outcome,"unavailable");
  assert.equal((await submitDeskOrder(fields,"live",AbortSignal.abort(),fake)).outcome,"unavailable");
});
test("JJ1 only: reject wrong service, expired invitation, cross-origin and guest device",t=>{
  const pass=randomBytes(24).toString("base64url");
  const expires=Date.parse("2027-01-04T00:00:00+08:00");
  t.mock.method(Date,"now",()=>expires-60000);
  process.env.NUBO_JINXIN_T2_INVITE_SHA256=createHash("sha256").update(pass).digest("hex");
  process.env.RAILWAY_ENVIRONMENT_ID="270ec68e-c228-4998-b520-9afc1bfea2ed";
  process.env.RAILWAY_SERVICE_ID="other";
  assert.equal(valid(pass),false);
  process.env.RAILWAY_SERVICE_ID="a4c92987-dcf5-4bf8-9bf7-4fd26e90f768";
  assert.equal(valid(pass),true);
  assert.equal(trialPass({cookies:{get:()=>({value:pass})},method:"POST",headers:new Headers({origin:"https://other.invalid"})}),null);
  assert.ok(trialPass({cookies:{get:()=>({value:pass})},method:"POST",headers:new Headers({origin})}));
  Date.now.mock.mockImplementation(()=>expires);
  assert.equal(valid(pass),false);
  const api=readFileSync(new URL("../app/api/desk-live/source-order/route.ts",import.meta.url),"utf8");
  assert.match(api,/getGuestDeviceSession\(req\)/);
  assert.match(api,/x-nubo-voice-room/);
  assert.doesNotMatch(api,/console\.|writeFile|NUBO_PMS_PUSH_TOKEN/);
});

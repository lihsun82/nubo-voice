import {test} from "node:test";
import assert from "node:assert/strict";
import {randomBytes,generateKeyPairSync,privateDecrypt,createHash,sign} from "node:crypto";
import {workstationPost,workstationReady} from "./desk-pms-link.ts";
import {liveOrderQuery,orderConfiguration,arrivalDate} from "./desk-order-live.ts";
import {testOrderConnection,trialRoundTrip} from "./desk-order-probe.ts";
import {isT2Desk,origin,pairExpiry} from "./desk-live-pass.ts";
const key=k=>k.export({format:"der",type:"spki"}).toString("base64url");
const sig=generateKeyPairSync("ed25519"),box=generateKeyPairSync("rsa",{modulusLength:3072});
const sender=key(sig.publicKey),recipient=key(box.publicKey);
const sha=s=>createHash("sha256").update(s).digest("hex");
const device=sha("JJ1-T2\n"+sender+"\n"+recipient).slice(0,32);
const reader=randomBytes(32).toString("base64url");
const env={RAILWAY_SERVICE_ID:"a4c92987-dcf5-4bf8-9bf7-4fd26e90f768",RAILWAY_ENVIRONMENT_ID:"270ec68e-c228-4998-b520-9afc1bfea2ed",
  NUBO_JJ1_T2_PC_ID:device,NUBO_JJ1_T2_PC_READER:reader};
const fields={sourceOrderNo:"00000007-A",surname:"林"};
const signal=()=>new AbortController().signal;
function request(message,extra={}){
  const time=String(Date.now()),nonce=randomBytes(16).toString("base64url"),body=JSON.stringify(message);
  const proof=sign(null,Buffer.from("JJ1-T2\n"+time+"\n"+nonce+"\n"+body),sig.privateKey).toString("base64url");
  return new Request(origin+"/api/desk-live/pms-link",{method:"POST",body,headers:{
    host:new URL(origin).host,"content-length":String(Buffer.byteLength(body)),"content-type":"application/json",
    "x-jj1-time":time,"x-jj1-nonce":nonce,"x-jj1-proof":proof,"x-jj1-signing":sender,"x-jj1-recipient":recipient,...extra}});
}
const call=(m,h)=>workstationPost(request(m,h));
const result=(q,found=false)=>({requestId:q.requestId,propertyId:q.propertyId,source:"live",matchedBy:"sourceOrderNo+surname",
  matched:found,matchCount:found?1:0,asOf:new Date(Date.now()).toISOString(),...(found?{reservation:{status:"confirmed",stayStatus:"not_checked_in",
  checkIn:arrivalDate(Date.now()),checkOut:arrivalDate(Date.now()+86400000)}}:{})});
const finish=(q,data)=>call({op:"finish",requestId:q.requestId,data});
async function connect(){
  const r=await call({op:"begin"});assert.equal(r.status,200);
  const {query,sealed}=await r.json();assert.equal(workstationReady(),false);
  assert.equal(privateDecrypt({key:box.privateKey,oaepHash:"sha256"},Buffer.from(sealed,"base64url")).toString(),reader);
  assert.match(query.sourceOrderNo,/^JJ1-/);assert.equal(query.surname,"測試");
  assert.equal((await finish(query,result(query))).status,200);assert.equal(workstationReady(),true);
}
test("paired desk PC is test-only and requires fresh proof, exact host and a negative canary",async t=>{
  t.mock.method(Date,"now",()=>pairExpiry-86400000);
  Object.assign(process.env,env);
  t.after(()=>Object.keys(env).forEach(k=>delete process.env[k]));
  const op={op:"begin"};
  for(const h of [{origin},{cookie:"test"},{host:"other.invalid"},{"x-jj1-proof":"A".repeat(86)},{"x-jj1-time":"1000000000000"}])
    assert.equal((await call(op,h)).status,403);
  for(const k of Object.keys(env)){
    process.env[k]="wrong";assert.equal((await call(op)).status,403);process.env[k]=env[k];
  }
  process.env.NUBO_DESK_ORDER_READ_URL="https://pms.ainubohub.com/api/source-order";
  assert.equal((await call(op)).status,403);delete process.env.NUBO_DESK_ORDER_READ_URL;
  const first=request(op),copy=first.clone();
  const response=await workstationPost(first);assert.doesNotMatch(await response.clone().text(),new RegExp(reader));
  assert.equal((await workstationPost(copy)).status,403);
  const {query}=await response.json();assert.equal((await finish(query,result(query,true))).status,422);
  assert.equal(orderConfiguration(),"missing");
  await connect();
  Date.now.mock.mockImplementation(()=>pairExpiry);
  assert.equal(workstationReady(),false);assert.equal((await call({op:"next"})).status,403);
});
test("live, probe, duplicate response, wrong property, offline, abort and late reply stay separated",async t=>{
  const start=pairExpiry-400000;
  t.mock.method(Date,"now",()=>start);
  Object.assign(process.env,env);
  t.after(()=>Object.keys(env).forEach(k=>delete process.env[k]));
  await connect();assert.equal(orderConfiguration(),"ready");
  assert.equal((await trialRoundTrip("valid",signal())).outcome,"unavailable");
  const waiting=call({op:"next"});
  await new Promise(resolve=>setImmediate(resolve));
  const read=liveOrderQuery(fields,signal());
  const q=(await (await waiting).json()).query;
  assert.equal(q.sourceOrderNo,fields.sourceOrderNo);
  assert.equal((await liveOrderQuery(fields,signal())).outcome,"unavailable");
  assert.equal((await call({op:"next"})).status,409);
  assert.equal((await finish(q,result(q,true))).status,200);assert.equal((await read).outcome,"verified");
  assert.equal((await finish(q,result(q,true))).status,409);
  const probe=testOrderConnection(signal());
  const pc=(await (await call({op:"next"})).json()).query;
  assert.match(pc.sourceOrderNo,/^JJ1-/);
  await finish(pc,result(pc));assert.equal((await probe).connection,"responded");
  const bad=liveOrderQuery(fields,signal()),wrong=(await (await call({op:"next"})).json()).query;
  await finish(wrong,{...result(wrong,true),propertyId:"different"});
  assert.equal((await bad).outcome,"unavailable");
  const control=new AbortController(),aborted=liveOrderQuery(fields,control.signal);
  const late=(await (await call({op:"next"})).json()).query;control.abort();
  assert.equal((await aborted).outcome,"unavailable");assert.equal((await finish(late,result(late,true))).status,409);
  const pending=liveOrderQuery(fields,signal());await call({op:"stop"});
  assert.equal((await pending).outcome,"unavailable");assert.equal(orderConfiguration(),"missing");
  await connect();Date.now.mock.mockImplementation(()=>start+16000);
  assert.equal(orderConfiguration(),"missing");assert.equal((await liveOrderQuery(fields,signal())).outcome,"unavailable");
});
test("a previous trial invitation cannot read via the paired PC",t=>{
  t.mock.method(Date,"now",()=>pairExpiry-50000);
  const pass=randomBytes(24).toString("base64url"),older=randomBytes(24).toString("base64url");
  Object.assign(process.env,env,{NUBO_JINXIN_T2_INVITE_SHA256:sha(pass),NUBO_DESK_ORDER_INVITE_SHA256:sha(older)});
  const req=value=>({cookies:{get:()=>({value})}});
  assert.equal(isT2Desk(req(pass)),true);assert.equal(isT2Desk(req(older)),false);
  for(const k of [...Object.keys(env),"NUBO_JINXIN_T2_INVITE_SHA256","NUBO_DESK_ORDER_INVITE_SHA256"])delete process.env[k];
});

import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes,createHash} from "node:crypto";
import {confirmation,promptedForChoice} from "./jj1-sci.ts";
import {simpleIntent,JJ1Call} from "./jj1-client.ts";
import {quoteOrder,exchange} from "./jj1-server.ts";
import {issueDemo,jj1Pass,flowKey,stopAt} from "./jj1-access.ts";
import {origin} from "./desk-live-pass.ts";
const signal=new AbortController().signal;
const at=Date.parse("2027-01-02T20:20:00+08:00");
const good={kind:"new",guests:2,nights:1,arrival:"today"};
test("only an independent affirmative turn can accept, a bare yes requires the quote prompt",()=>{
 for(const t of ["先不確認訂房","確認訂房嗎？","好，但先等一下","有人說確認訂房","好，改成三位","取消","不用了","好","好嗎","昨天確認訂房了","先問問"])assert.equal(confirmation(t,"new"),false,t);
 assert.ok(confirmation("好。","new",promptedForChoice("請說確認訂房")));
 assert.ok(confirmation("確認訂房！","new"));assert.ok(confirmation("確認入住","booked"));
 assert.equal(confirmation("確認訂房","booked"),false);
});
test("the deterministic fallback cannot infer missing dates or count, recognizes the JJ1 fixture",()=>{
 assert.deepEqual(simpleIntent("今晚兩個人住一晚，有房嗎？"),good);
 assert.equal(simpleIntent("訂單編號零零一二三四五六，我姓林。").fixture,"valid");
 assert.equal(simpleIntent("訂單編號零零一二三四五七，我姓林。").fixture,"cancelled");
 for(const t of ["今晚有房嗎","幫我訂","明晚兩個人住一晚","假如今晚兩位住一晚","訂單編號一二三四五六，我姓林"])assert.equal(simpleIntent(t),null);
});
test("the server derives the rate, capacity and check-out in Taipei instead of asking the client",async()=>{
 const o=await quoteOrder(good,signal,at);
 assert.deepEqual([o.total,o.paid,o.checkIn,o.checkOut],[278000,0,"2027-01-02","2027-01-03"]);
 for(const edit of [{guests:9},{guests:3,roomCode:"CT"},{nights:-1},{nights:1.5},{paid:100},{amount:0},{arrival:"tomorrow"},{roomCode:"??"},{guests:0}])
  assert.equal(await quoteOrder({...good,...edit},signal,at),null);
});
test("only the confirmed match in the synthetic T2 reader may carry the prepaid fixture",async()=>{
 const match=await quoteOrder({kind:"booked",fixture:"valid"},signal,at);assert.ok(match&&match.total===match.paid);
 for(const fixture of ["cancelled","checked","duplicate","tomorrow","internal","surname","unmatched"])
  assert.equal(await quoteOrder({kind:"booked",fixture},signal,at),null);
});
test("expired, foreign, copied device and room requests denied, no trial key outside testing",t=>{
 t.mock.method(Date,"now",()=>at);
 process.env.RAILWAY_ENVIRONMENT_ID="270ec68e-c228-4998-b520-9afc1bfea2ed";
 process.env.RAILWAY_SERVICE_ID="a4c92987-dcf5-4bf8-9bf7-4fd26e90f768";
 process.env.JJ1_SCI_TEST_KEY=randomBytes(36).toString("base64url");
 const code=randomBytes(24).toString("base64url");
 process.env.JJ1_SCI_INVITE_SHA256=createHash("sha256").update(code).digest("hex");
 assert.equal(issueDemo("x"),null);
 const a=issueDemo(code);assert.ok(a&&a.voice);
 const verify=(headers={},value=a.value)=>jj1Pass({cookies:{get:()=>({value})},method:"POST",headers:new Headers({origin,...headers})});
 assert.ok(verify());assert.equal(verify({origin:"https://other.invalid"}),null);
 assert.equal(verify({"x-nubo-voice-room":"1"}),null);
 assert.equal(verify({},a.value.slice(0,-1)+(a.value.endsWith("a")?"b":"a")),null);
 assert.notEqual(flowKey("a","x"),flowKey("b","x"));
 process.env.RAILWAY_SERVICE_ID="other";assert.equal(verify(),null);assert.equal(issueDemo(code),null);
 process.env.RAILWAY_SERVICE_ID="a4c92987-dcf5-4bf8-9bf7-4fd26e90f768";
 Date.now.mock.mockImplementation(()=>stopAt);assert.equal(verify(),null);assert.equal(issueDemo(code),null);
});
test("no arbitrary kiosk operation or browser-selected receipt is forwarded",async()=>{
 for(const op of ["upload","claim","redirect","payment","pay_pass"])
  assert.equal((await exchange({op,flow:crypto.randomUUID(),revision:3,paid:100},"owner",signal)).status,400);
});
test("foreground guest change discards a late quote, cancellation and correction cannot navigate",async t=>{
 let resolve;const notices=[],opened=[];
 const v={sandbox:"SCI-JJ1-T3",step:"quote",revision:0,ref:"test",flow:"id",order:{kind:"new",total:10000,checkIn:"2027-01-02"}};
 t.mock.method(globalThis,"fetch",()=>new Promise(r=>{resolve=()=>r(Response.json(v))}));
 const c=new JJ1Call(n=>notices.push(n),x=>opened.push(x));
 const pending=c.propose(good);c.reset();resolve();await pending;assert.equal(notices.at(-1).offer,undefined);
 const next=c.propose(good);resolve();await next;c.reply("請說確認訂房。");c.begin();await c.finish("好，但改成三位。");
 c.begin();await c.finish("確認訂房");assert.deepEqual(opened,[]);c.reset();
});

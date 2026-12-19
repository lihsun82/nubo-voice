import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lookupPolicy, publicOffice, officeQuery, datedOfficeEvidence} from '../lib/nubo-public-facts.ts';
import {hasCurrentAffairsIntent, runVoiceResearchWithTimeout, shouldBlockVoiceResearch} from '../lib/nubo-voice-tool-guard.ts';
import {isTaichungIncumbent} from '../lib/nubo-current-office.ts';
import {createPublicCheck} from '../lib/nubo-live-public-check.ts';
import {webVoiceTools} from '../lib/nubo-live-tools.ts';
import {setTimeout as wait} from 'node:timers/promises';

const prompt="2027年1月的台中市長";
const office=publicOffice(prompt);
const result={ok:true,verifiedSourceCount:1,sources:[{title:"測試",url:"https://example.org"}],result:"甲預計於2026年12月25日就職。\n\n查證來源\nhttps://example.org"};

test("Taiwan date at midnight, both voice roles expose the same search tool",()=>{
  assert.match(lookupPolicy(new Date('2026-12-31T16:00Z')), /2027-01-01/);
  assert.match(lookupPolicy(new Date('2026-12-31T15:59Z')), /2026-12-31/);
  for (const room of [null,{roomNumber:"201",lightEnabled:true,musicEnabled:false}]) {
    assert.match(webVoiceTools(room).find(t=>t.name==="research_now").description,/指定年月/);
  }
});
test("short public phrases reach current information regardless of explicit question mark",async t=>{
  globalThis.window=globalThis;
  const sent=[];
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    sent.push([url,JSON.parse(opts.body).question]);
    return Response.json(result);
  });
  for (const text of [prompt, "台中市長","台中市長是啥人","2027年1月台中市長是誰","選舉已經選完了","縣長","2027年1月の台中市長","Mayor of Taichung", "営業時間","高鐵末班車","末班車","開放時間","台幣匯率","선거"]) {
    assert.equal(hasCurrentAffairsIntent(text),true,text);
    assert.equal(shouldBlockVoiceResearch(text).blocked,false,text);
    assert.equal((await runVoiceResearchWithTimeout(text)).ok,true,text);
    assert.deepEqual(sent.at(-1),["/api/current-info",text]);
  }
  for (const text of ["","嗯","a"]) assert.equal(shouldBlockVoiceResearch(text).blocked,true);
});
test("keep intended date distinct from incumbent and other places",()=>{
  assert.equal(office.query,prompt+"是誰？");
  assert.equal(publicOffice("2027一月份的臺中市長").when,"2027年一月份");
  for (const text of ["台中市長","台中市的市長是誰","台中的市長","臺中市長是啥人","台中市長是啥物人","這馬台中市長是誰"]) {
    assert.equal(publicOffice(text).role,"台中市長",text);
    assert.equal(officeQuery(text,office),office.query,text);
  }
  assert.equal(publicOffice("Who will be the mayor of Taichung in January 2027?").query,office.query);
  assert.equal(publicOffice("2027年1月の台中市長は誰ですか？").query,office.query);
  assert.equal(officeQuery("現任台北市長",office),"現任台北市長");
  assert.equal(officeQuery("2024年台中市長是誰",office),"2024年台中市長是誰");
  assert.equal(isTaichungIncumbent(office.query),false);
  assert.equal(isTaichungIncumbent(publicOffice("台中市長").query),true);
  assert.equal(publicOffice("那明年一月呢",office).query,"明年一月的台中市長是誰？");
  assert.equal(publicOffice("選舉已經選完了",office).query,office.query);
  assert.equal(publicOffice("那明年一月呢"),undefined);
});
test("no raw guest data or non-identity questions in automatic searches",()=>{
  for(const text of ["取消","不用查台中市長","代訂房","台中市長演講時間","入住台中市長","台中市長 0912345678","201房台中市長","台中市長信箱","開燈","台中市長和台北市長","如何翻譯台中市長","2027年房價","台中市長的姓名和電話","請幫我叫車","台中市長是誰？再見"]) assert.equal(publicOffice(text,office),undefined,text);
});
test("reject office profiles and undated assertions when an effective date is necessary",()=>{
  for(const text of ["目前現任市長是乙","投票尚未發生","2027年選舉還沒發生，無法得知就職人選","目前無法核實2026年當選人","目前市長是乙。\n\n來源 2026年就職"]) assert.equal(datedOfficeEvidence(office,text),false,text);
  assert.equal(datedOfficeEvidence(office,result.result),true);
  assert.equal(datedOfficeEvidence(publicOffice("台中市長"),"現任是乙"),true);
});
test("a missing delegation is caught once across fragmented speech and punctuation",async()=>{
  const queries=[], reports=[];
  const check=createPublicCheck(async q=>{queries.push(q);return result},v=>reports.push(v),2);
  check.input("2027年",0,100);check.input("1月的",100,220);check.input("臺中市長",220,300);check.input("？",300,350);
  check.output();await wait(15);
  assert.deepEqual(queries,[office.query]);assert.equal(reports.length,1);assert.match(reports[0],/甲預計/);assert.doesNotMatch(reports[0],/example/);
  assert.equal((await check.request("現任台中市長",async()=>assert.fail())).alreadyReported,true);
  check.input("那明年一月呢",2000,2400);
  await wait(15);assert.equal(queries[1],"明年一月的台中市長是誰？");
  check.close();
});
test("normal or late tool calls share one search, never two spoken results",async()=>{
  for(const late of [false,true]){
    const seen=[], reports=[];
    let finish;
    const lookup=async q=>{seen.push(q);return new Promise(resolve=>{finish=resolve})};
    const check=createPublicCheck(lookup,m=>reports.push(m),2);
    check.input(prompt);
    if(late)await wait(15);
    const work=check.request("目前台中市長是誰",lookup);
    finish(result);
    assert.deepEqual(await work,result);
    await wait(12);assert.deepEqual(seen,[office.query]);assert.deepEqual(reports,[]);
    check.close();
  }
});
test("cancellation, topic change, hangup and partial data never announce a stale result",async()=>{
  for (const action of ["cancel","close","change","stop","partial"]) {
    const reports=[];
    let finish;
    const c=createPublicCheck(async()=>new Promise(resolve=>{finish=resolve}),m=>reports.push(m),1);
    c.input(prompt,0,100);await wait(12);
    if(action==="change"){c.output();c.input("請送毛巾",1800,1900)}
    if(action==="stop")c.input("不用了",105,250);
    if(action==="close"||action==="cancel")c[action]();
    finish({...result,partial:action==="partial"});await wait(10);
    if(action==="partial"){assert.match(reports[0],/無法核實/);assert.doesNotMatch(reports[0],/甲預計/)}
    else assert.deepEqual(reports,[],action);
    c.close();
  }
});

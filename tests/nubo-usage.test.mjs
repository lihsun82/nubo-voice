import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {classifyQuestion,totals,taipeiTime} from "../lib/nubo-usage.ts";
import {deviceInfo} from "../lib/nubo-device-info.ts";

test("guest requests have one primary category and greetings are excluded",()=>{
  for(const [txt,want] of [
    ["附近有素食餐廳嗎","food"],["Where can I get breakfast?","food"],["洗衣機在哪","clothing"],
    ["我要退房","stay"],["附近可以停車嗎","travel"],["タクシー","travel"],
    ["這句話怎麼翻譯","learning"],["繼續播放音樂","fun"],["請送浴巾到房間","service"],
    ["請幫我關燈","control"],["房間沒熱水","issue"],["冷氣故障","issue"],
    ["房間電燈壞掉","issue"],["別的事情","other"],["HA NUBO!",null],["bye bye",null],["謝謝！",null],
  ])assert.equal(classifyQuestion(txt),want,txt);
});
test("reduced UA stays unknown, actual Android UA and model hint take precedence",()=>{
  const reduced="Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/158.0.0.0";
  assert.deepEqual(deviceInfo(reduced,new Headers()),{brand:"",model:"",os:"Android",client:"Chrome 158"});
  assert.equal(deviceInfo(reduced,new Headers({"x-nubo-model":"D01"})).brand,"OFD(Display)");
  assert.equal(deviceInfo(reduced,new Headers({"x-nubo-model":"SH-D01"})).brand,"");
  assert.equal(deviceInfo(reduced,new Headers({"x-nubo-model":"SM-X210"})).brand,"Samsung");
  assert.equal(deviceInfo(reduced,new Headers({"x-nubo-model":"%3Cscript%3E"})).model,"");
  assert.equal(deviceInfo(reduced,new Headers({"x-nubo-model":"Lenovo%20TB-123"})).brand,"Lenovo");
  const native=deviceInfo("Mozilla/5.0 (Linux; Android 17; CPH2765 Build/BP; wv) NUBO-V25/22.2.3",new Headers());
  assert.deepEqual(native,{brand:"OPPO",model:"Find N6 (CPH2765)",os:"Android 17",client:"NUBO-V25/22.2.3"});
});
test("Taipei day boundary, independent pairings, concurrent retries, whitelist, 30 day retention",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"nubo-metrics-"));
  const before=process.env.NUBO_DATA_DIR;
  try{
    process.env.NUBO_DATA_DIR=dir;
    const {parseReport,recordMetric,readDays}=await import("../lib/nubo-usage-store.ts");
    const a={id:"device-private-a",role:"room",roomNumber:"202"},b={...a,id:"device-private-b"};
    const t=Date.parse("2026-12-13T15:59:59Z");
    assert.deepEqual(taipeiTime(t+1000),{date:"2026-12-14",hour:0});
    const event="a".repeat(32), input={event,metric:"food"};
    for(const bad of [{...input,text:"x"},{...input,room:"100"},{...input,metric:"constructor"},{...input,event:"text"},null,{}])
      assert.equal(parseReport(bad),null);
    assert.deepEqual(parseReport(input),input);
    const results=await Promise.all(Array.from({length:10},()=>recordMetric(a,event,"food",t)));
    assert.equal(results.filter(v=>v==="saved").length,1);
    await recordMetric(b,event,"service",t);
    await recordMetric(a,"b".repeat(32),"call",t);
    await recordMetric(a,"c".repeat(32),"stay",t+1000);
    const rows=await readDays(t+1000);
    assert.equal(rows.length,3);
    assert.equal(totals(rows).questions,3);
    assert.equal(totals(rows).calls,1);
    assert.equal(totals(rows).hourly[23],2);
    assert.equal(totals(rows).hourly[0],1);
    const later=t+30*86400000;
    assert.equal((await readDays(later)).length,1);
    await recordMetric(b,event,"travel",later);
    const file=await readFile(join(dir,"nubo-usage-days.json"),"utf8");
    assert.doesNotMatch(file,/device-private|2026-12-13|aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/);
  }finally{
    if(before===undefined)delete process.env.NUBO_DATA_DIR;else process.env.NUBO_DATA_DIR=before;
    await rm(dir,{recursive:true,force:true});
  }
});

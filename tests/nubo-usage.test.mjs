import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,rm,writeFile,readdir} from "node:fs/promises";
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
    const {parseReport,recordMetric,readDays,readMonths}=await import("../lib/nubo-usage-store.ts");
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
    const months=readMonths(await readDays(later),later);
    assert.deepEqual(months,[{month:"2026-12",counts:{food:1,call:1,service:1,stay:1}}]);
    assert.deepEqual(readMonths(await readDays(later),later),months);
    await recordMetric(b,event,"travel",later);
    const files=await Promise.all((await readdir(dir)).map(name=>readFile(join(dir,name))));
    assert.doesNotMatch(Buffer.concat(files).toString(),/device-private|aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/);
    assert.equal((await readDays(later)).some(r=>r.date==="2026-12-13"),false);
    await assert.rejects(recordMetric({...b,roomNumber:"203"},"d".repeat(32),"food",later));
    assert.equal(await recordMetric(b,"d".repeat(32),"heard",later),"saved");
    assert.deepEqual(readMonths([],t+402*86400000),[]);
  }finally{
    if(before===undefined)delete process.env.NUBO_DATA_DIR;else process.env.NUBO_DATA_DIR=before;
    await rm(dir,{recursive:true,force:true});
  }
});

test("upgrade preserves 1.93 counters, receipt, device and corrections exactly once",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"nubo-old-"));
  const before=process.env.NUBO_DATA_DIR;
  try{
    process.env.NUBO_DATA_DIR=dir;
    const store=await import("../lib/nubo-usage-store.ts?migration");
    const now=Date.now(),date=taipeiTime(now).date;
    const src={id:"private-machine",role:"room",roomNumber:"202"};
    const key=store.sourceKey(src.id),event="2".repeat(32),hash=store.sourceKey(key+event);
    const write=(file,data)=>writeFile(join(dir,file+".json"),JSON.stringify(data));
    await write("nubo-usage-days",{days:[{date,key,room:"202",role:"room",counts:{call:3,food:2},hourly:[2,...Array(23).fill(0)]}],recent:[{hash,until:now+90000}]});
    await write("nubo-room-devices",[{...src,lastSeenAt:new Date(now).toISOString()}]);
    await write("nubo-equipment",{[key]:{brand:"Test",model:"X1"}});
    assert.equal(await store.recordMetric(src,event,"call"),"duplicate");
    await store.recordMetric(src,"3".repeat(32),"call");
    const reloaded=await import("../lib/nubo-usage-store.ts?restart");
    assert.equal(totals(await reloaded.readDays()).calls,4);
    assert.equal(totals(await reloaded.readDays()).questions,2);
    assert.equal((await reloaded.readLabels())[key].model,"X1");
    assert.equal(reloaded.hardwareList()[0].deviceKey,key);
    assert.equal(reloaded.hardwareList()[0].id,undefined);
    assert.equal(reloaded.usageHealth().limitMB,192);
  }finally{
    if(before===undefined)delete process.env.NUBO_DATA_DIR;else process.env.NUBO_DATA_DIR=before;
    await rm(dir,{recursive:true,force:true});
  }
});

test("recover pre-migration and daily encrypted backups to new directories and detect damaged bytes",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"nubo-dr-"));
  const before=process.env.NUBO_DATA_DIR;
  const oldKey=process.env.NUBO_USAGE_BACKUP_KEY;
  try{
    process.env.NUBO_DATA_DIR=dir;
    process.env.NUBO_USAGE_BACKUP_KEY="a1".repeat(32);
    const {default:{snapshot,restore}}=await import("../scripts/usage-checkpoints.cjs");
    const legacy="nubo-usage-days.json",root=join(dir,"usage-checkpoints");
    await writeFile(join(dir,legacy),JSON.stringify({days:[],recent:[]}));
    await writeFile(join(dir,"nubo-room-devices.json"),JSON.stringify([{id:"keep-this-private",role:"desk",lastSeenAt:new Date().toISOString()}]));
    snapshot();
    const pre=join(root,"before-194.nubo");
    assert.equal((await readFile(pre)).includes("keep-this-private"),false);
    restore(pre,join(dir,"pre"));
    assert.equal(await readFile(join(dir,"pre",legacy),"utf8"),await readFile(join(dir,legacy),"utf8"));
    const store=await import("../lib/nubo-usage-store.ts?backup");
    await store.recordMetric({id:"test123",role:"room",roomNumber:"202"},"5".repeat(32),"food");
    snapshot();
    const now=Date.now();
    const saved=join(root,taipeiTime(now).date+".nubo");
    const recovered=join(dir,"recovered");
    restore(saved,recovered);
    assert.throws(()=>restore(saved,recovered));
    const damaged=await readFile(saved);
    damaged[damaged.length-1]^=1;
    await writeFile(join(dir,"corrupted"),damaged);
    assert.throws(()=>restore(join(dir,"corrupted"),join(dir,"unsafe")));
    for(let i=1;i<=8;i++)snapshot(now+i*86400000);
    assert.equal((await readdir(root)).length,7);
    process.env.NUBO_DATA_DIR=recovered;
    const restored=await import("../lib/nubo-usage-store.ts?restored");
    assert.equal(totals(await restored.readDays()).counts.food,1);
  }finally{
    if(before===undefined)delete process.env.NUBO_DATA_DIR;else process.env.NUBO_DATA_DIR=before;
    if(oldKey===undefined)delete process.env.NUBO_USAGE_BACKUP_KEY;else process.env.NUBO_USAGE_BACKUP_KEY=oldKey;
    await rm(dir,{recursive:true,force:true});
  }
});

test("confirmed trigger is atomic with call, desk guard events never count as connections or needs",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"desk-trigger-"));
  const before=process.env.NUBO_DATA_DIR;
  try{
    process.env.NUBO_DATA_DIR=dir;
    const db=await import("../lib/nubo-usage-store.ts?deskguard");
    const a={id:"a",role:"desk",roomNumber:""},b={id:"b",role:"room",roomNumber:"201"};
    const t=Date.now(), call=(src,n,trigger)=>db.recordMetric(src,n.repeat(32),"call",t,null,trigger);
    await call(a,"1","face");
    assert.equal(await call(a,"1","button"),"duplicate");
    await call(a,"2","button");await call(a,"3","voice");
    await call(b,"1","face");await call(b,"2","voice");await call(b,"3","button");
    await call(b,"4",undefined);
    for(const [i,metric] of ["deskBlocked","deskQuiet"].entries()){
      const event=String(i+5).repeat(32);
      assert.deepEqual(db.parseReport({metric,event}),{metric,event});
      assert.equal(await db.recordMetric(a,event,metric,t),"saved");
      assert.equal(await db.recordMetric(a,event,metric,t),"duplicate");
      await assert.rejects(db.recordMetric(b,event,metric,t));
    }
    assert.equal(db.parseReport({metric:"deskFace",event:"a".repeat(32)}),null);
    const sum=totals(await db.readDays(t));
    assert.equal(sum.questions,0);
    assert.equal(sum.calls,7);
    assert.deepEqual(sum.counts,{call:7,deskFace:1,deskButton:1,roomVoice:1,roomButton:1,deskQuiet:1,deskBlocked:1});
  }finally{
    if(before===undefined)delete process.env.NUBO_DATA_DIR;else process.env.NUBO_DATA_DIR=before;
    await rm(dir,{recursive:true,force:true});
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,readdirSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {gzipSync} from "node:zlib";
import {EventEmitter} from "node:events";
import {channel} from "node:diagnostics_channel";
import {combine,hourMs,dayMs,localDate,localMidnight} from "../lib/nubo-service-report.ts";

test("Taipei day and cross-midnight report use exclusive end, excluding canceled checks",()=>{
  const midnight=Date.parse("2026-12-14T00:00:00+08:00");
  assert.equal(localMidnight(midnight+2000),midnight);
  assert.equal(localDate(midnight-1),"2026-12-13");
  const h=midnight/hourMs;
  const rows=[[h-24,0,0,13],[h-1,0,0,3],[h,0,0,4],[h+1,0,0,17],[h,5,1,9],[h,5,3,4],[h,5,2,1],[h,5,0,2]];
  const selected=combine(rows,midnight-23*hourMs,midnight+hourMs);
  assert.equal(selected.stats[0][0],7);
  assert.equal(selected.checks,3);
  assert.equal(selected.failed,1);
  assert.equal(selected.hourly[0],4);
  assert.deepEqual(selected.days.map(d=>d.calls),[3,4]);
  assert.equal(combine(rows,midnight-dayMs,midnight).days.length,1);
  assert.equal(combine([],midnight,midnight+dayMs).total,0);
});

test("hourly history survives restart once, POST responses and disconnects counted exactly once, no identity stored",async()=>{
  const previous=process.env.NUBO_DATA_DIR,prior=process.env.NUBO_SERVICE_HISTORY_V1;
  const folder=mkdtempSync(join(tmpdir(),"nubo-report-"));
  try{
    process.env.NUBO_DATA_DIR=folder;
    const now=Date.now(),h=Math.floor(now/hourMs);
    const seed={version:1,from:(h-1)*hourMs,to:h*hourMs,rows:[[h-1,0,0,6],[h-1,5,2,1]]};
    process.env.NUBO_SERVICE_HISTORY_V1=gzipSync(JSON.stringify(seed)).toString("base64");
    const {serviceSnapshot}=await import("../lib/nubo-service-store.ts");
    const {registerObserver}=await import("../lib/nubo-service-observer.ts");
    registerObserver();registerObserver();
    const send=(method,url,status,early=false)=>{
      const response=Object.assign(new EventEmitter(),{statusCode:status,writableFinished:!early});
      channel("http.server.request.start").publish({request:{method,url},response});
      if(!early)response.emit("finish");
      response.emit("close");
    };
    send("GET","/api/weather",200);
    send("POST","/api/admin/usage",200);
    send("POST","/api/weather?private-message",200);
    send("POST","/api/web-voice",200,true);
    send("POST","/api/pms/v1/availability",503);
    send("POST","/api/room-youtube",403);
    await new Promise(resolve=>setImmediate(resolve));
    const snap=serviceSnapshot(null);
    const report=combine(snap.rows,seed.from,now+hourMs);
    assert.deepEqual(report.stats[0],[6,1,0,0]);
    assert.deepEqual(report.stats[4],[1,0,0,0]);
    assert.deepEqual(report.stats[5],[0,0,2,0]);
    assert.deepEqual(report.stats[2],[0,0,0,1]);
    assert.equal(report.total,11);
    assert.ok(serviceSnapshot(snap.revision).unchanged);
    const reloaded=await import("../lib/nubo-service-store.ts?restart");
    assert.deepEqual(reloaded.serviceSnapshot(null).rows,snap.rows);
    for(const name of readdirSync(folder))assert.equal(readFileSync(join(folder,name)).includes("private-message"),false);
    assert.equal(reloaded.serviceSnapshot(null,now+31*dayMs).rows.length,0);
  }finally{
    if(previous===undefined)delete process.env.NUBO_DATA_DIR;else process.env.NUBO_DATA_DIR=previous;
    if(prior===undefined)delete process.env.NUBO_SERVICE_HISTORY_V1;else process.env.NUBO_SERVICE_HISTORY_V1=prior;
    rmSync(folder,{recursive:true,force:true});
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { roomLightBridge, executeRoomLight } from "../lib/nubo-live-light.ts";

test("X1 only sends a valid, permitted command to the local binding and validates the receipt",async t=>{
  const page = new EventTarget(), calls = [];
  let binding = "", response = {ok:true,controlled:1,matched:1};
  page.setTimeout=setTimeout; page.clearTimeout=clearTimeout;
  page.localStorage={getItem:()=>binding};
  page.NuboNative={googleHomeControl(id,...args) {
    calls.push(args);
    queueMicrotask(()=>page.dispatchEvent(new CustomEvent("nubo:google-home-result",{detail:{requestId:id,...response}})));
    return true;
  }};
  globalThis.window=page;
  t.after(()=>delete globalThis.window);
  t.mock.method(globalThis,"fetch",async()=>{throw Error("native must not send to the web bridge")});
  assert.equal(roomLightBridge(),"unbound");
  assert.equal((await executeRoomLight(true,{action:"on"})).error,"unbound");
  binding="本機已選的房間";
  assert.equal(roomLightBridge(),"bound");
  assert.equal((await executeRoomLight(false,{action:"on"})).ok,false);
  for(const args of [{action:"toggle"},{action:"on",room:"202"},{action:"off",device:"其他燈"}])
    assert.equal((await executeRoomLight(true,args)).ok,false);
  assert.equal(calls.length,0);
  for(const action of ["on","off"]) assert.equal((await executeRoomLight(true,{action})).ok,true);
  assert.deepEqual(calls,[["on",binding,""],["off",binding,""]]);
  for(response of [{ok:true,controlled:0},{ok:true,matched:2,controlled:1},{ok:true,controlled:1,failures:[{}]},{ok:false,error:"PERMISSION_DENIED"}])
    assert.equal((await executeRoomLight(true,{action:"on"})).ok,false);
  assert.equal(calls.length,6);
  page.NuboNative={};
  assert.equal((await executeRoomLight(true,{action:"on"})).error,"bridge");
  assert.equal(fetch.mock.callCount(),0);
});

test("browser requests never choose a target or infer success from an empty reply", async t=>{
  globalThis.window={localStorage:{getItem:()=>""}};
  t.after(()=>delete globalThis.window);
  const requests=[];
  t.mock.method(globalThis,"fetch",async (url,opts)=>{
    requests.push([url,JSON.parse(opts.body)]);
    return Response.json(requests.length===1 ? {ok:true,controlled:1,matched:1} : {});
  });
  assert.equal((await executeRoomLight(true,{action:"off"})).ok,true);
  assert.equal((await executeRoomLight(true,{action:"on"})).ok,false);
  assert.deepEqual(requests,[["/api/smart-home/light",{action:"off"}],["/api/smart-home/light",{action:"on"}]]);
});

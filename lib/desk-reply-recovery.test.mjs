import {test} from "node:test";
import assert from "node:assert/strict";
import {replyRecovery} from "./desk-reply-recovery.ts";
import {deskFloor} from "./nubo-desk-turn.ts";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
test("repeat late player pauses, single play per recovery, no playback after close",async()=>{
 let tries=0,ok=0,allowed=false;
 const p={paused:true,async play(){tries++;await sleep(1);p.paused=false;}};
 const r=replyRecovery(p,()=>allowed,assert.fail,()=>ok++);
 r.check();assert.equal(tries,0);
 allowed=true;r.check();r.check();await sleep(15);assert.equal(ok,1);
 p.paused=true;r.check();await sleep(15);assert.equal(ok,2);
 r.close();p.paused=true;r.check();assert.equal(tries,2);
});
test("browser denial shows manual control once, no retry storm",async()=>{
 let blocked=0;
 const p={paused:true,async play(){throw {name:"NotAllowedError"}}};
 const r=replyRecovery(p,()=>true,()=>blocked++,assert.fail);
 r.check();await sleep(5);r.check();assert.equal(blocked,1);r.close();
});
test("transient route failure retries once",async()=>{
 let tries=0;
 const p={paused:true,async play(){if(++tries===1)throw Error();p.paused=false;}};
 const r=replyRecovery(p,()=>true,assert.fail,()=>{});
 r.check();await sleep(230);assert.equal(tries,2);assert.equal(p.paused,false);r.close();
});
test("verified continuation after incomplete question releases the desk's mute",async()=>{
 let t=0;const player={muted:false};const signals=[];
 const f=deskFloor({vision:true,player,now:()=>t,interrupt(){},signal:s=>signals.push(s)});
 f.press(true);f.sample(false,true);f.input("我想問一下");f.press(false);
 t=1100;await sleep(1050);assert.equal(signals.at(-1),"wait");assert.ok(player.muted);
 f.sample(true,true);t+=30;f.sample(true,true);f.input("退房時間是幾點");
 t+=1100;await sleep(1050);assert.equal(signals.at(-1),"latest");assert.equal(player.muted,false);f.close();
});

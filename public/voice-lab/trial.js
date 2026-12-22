"use strict";
const $=id=>document.getElementById(id), SR=16000;
const action=$("action"),reset=$("reset"),bar=$("progress"),msg=$("message");
let rev=0,worker,ctx,stream,node,cam,source,playback,expire,tick,watch,stage="start",raw,clean,ref,startAt;
function show(name,text,label=""){
 $("phase").textContent=name;msg.textContent=text;action.hidden=!label;action.textContent=label;
}
function timeout(ms){clearTimeout(watch);watch=setTimeout(()=>stop("等候過久。請關閉其他耗用資源的程式後重試。"),ms)}
function meter(a){let s=0;for(const x of a)s+=x*x;return Math.sqrt(s/a.length)}
function stopMedia(){
 clearInterval(tick);cam?.terminate();cam=null;
 stream?.getTracks().forEach(t=>{t.onended=null;t.stop()});stream=null;
 if(node){node.port.onmessage=null;node.port.close();node.disconnect();node=null;}
 source?.disconnect();source=null;
 $("preview").srcObject=null;$("camrow").hidden=true;
}
function endPlay(){
 if(playback){playback.onended=null;playback.stop();playback.disconnect();playback=null;}
 $("raw").textContent="A　原始收音";$("clean").textContent="B　分離後";
}
function stop(note){
 rev++;stage="start";clearTimeout(expire);clearTimeout(watch);stopMedia();endPlay();
 worker?.terminate();worker=null;ctx?.close().catch(()=>{});ctx=null;
 raw?.fill(0);clean?.fill(0);ref?.fill(0);raw=clean=ref=null;
 bar.value=0;$("clock").textContent="";$("compare").hidden=reset.hidden=true;$("option").hidden=false;
 reset.textContent="停止並清除";show("準備測試",note,"重新載入模型");
}
reset.onclick=()=>stop("已清除聲線和錄音，下一位可以開始測試。");
window.addEventListener("pagehide",()=>stop("測試已清除。"));
document.addEventListener("visibilitychange",()=>{if(document.hidden&&stage!=="start")stop("頁面已離開，錄音和聲線已清除。")});
function load(){
 const id=++rev;stage="loading";reset.hidden=false;show("載入中","下載模型並在本機啟動，請稍候。");bar.removeAttribute("value");timeout(150000);
 worker=new Worker("filter.js");
 worker.onerror=()=>{if(id===rev)stop("聲線模型啟動失敗，請使用新版 Chrome 重試。")};
 worker.onmessage=({data:d})=>{
  if(id!==rev)return;
  if(d.type==="error")return stop("模型運算失敗，請重新測試。");
  if(d.type==="loading")show("載入中","正在啟動語音分離模型…");
  if(d.type==="loaded"){
   clearTimeout(watch);stage="loaded";bar.value=1;
   show("模型已就緒","請主講者單獨說 4 秒，例如「您好，我想問一下明天早上幾點可以寄放行李？」","開始建立聲線");
  }
  if(d.type==="ready"){
   clearTimeout(watch);stage="ready";bar.value=1;ref.fill(0);ref=null;
   show("聲線樣本已建立","準備好再按開始。請先自己講，再遮嘴說話，最後讓旁人接話。","開始 10 秒測試");
   timeout(90000);
  }
  if(d.type==="part"){
   clean.set(d.out,d.sent-d.out.length);
   if(stage==="processing"){bar.value=d.sent/raw.length;$("clock").textContent=Math.floor(bar.value*100)+"%";}
  }
  if(d.type==="done"){
   clearTimeout(watch);worker.terminate();worker=null;stage="done";
   bar.value=1;$("clock").textContent="10 秒";$("compare").hidden=false;
   reset.textContent="清除聲線，換人重測";
   const seconds=(performance.now()-startAt)/1000;
   show("完成 · 請比較兩段聲音","兩段使用相同播放設定，請先調低音量。留意主講者有沒有漏字、旁人是否變小。");
   $("result").textContent="10 秒音訊運算耗時 "+(d.elapsed/1000).toFixed(1)+" 秒，停止收音後另等 "+Math.max(0,seconds-10).toFixed(1)+" 秒。"+(d.elapsed>10000?"這台裝置目前跟不上即時通話。":"仍需另測通話延遲。");
   expire=setTimeout(()=>stop("已自動清除。"),180000);
  }
 };
 worker.postMessage({type:"load"});
}
function preview(media,id){
 const v=$("preview"),label=$("face");$("camrow").hidden=false;label.textContent="追蹤載入中";
 v.srcObject=new MediaStream(media.getVideoTracks());v.play().catch(()=>{});
 let pending=false;
 const w=cam=new Worker("/desk-face/engine/wake-worker.js?v=desk-fast2");
 w.onmessage=({data:d})=>{
  if(rev!==id||cam!==w)return;
  if(d.kind==="ready")tick=setInterval(async()=>{
   if(pending||v.readyState<2)return;
   pending=true;
   try{
    const bitmap=await createImageBitmap(v);
    if(cam!==w){bitmap.close();return;}
    w.postMessage({kind:"frame",bitmap,t:performance.now(),lamp:true,mouth:true,vision:true},[bitmap]);
   }catch{pending=false}
  },155);
  if(d.kind==="frame"){
   pending=false;label.textContent=d.faces.length!==1?(d.faces.length?"多人入鏡":"尚未入鏡"):
    "眼球 "+(d.eyeLocks?.[0]?"✓":"—")+"　嘴型 "+(d.faces[0].profile?"✓":"—");
  }
  if(d.kind==="error")label.textContent="影像追蹤無法使用";
 };
 w.onerror=()=>{label.textContent="影像追蹤無法使用"};
 w.postMessage({kind:"init",prepareMouth:true});
}
async function capture(enroll){
 const id=rev;stage="permission";$("option").hidden=true;bar.value=0;timeout(45000);
 show("等待授權","請允許麥克風。勾選影像追蹤時也需要相機。");
 const video=$("camera").checked;
 ctx??=new AudioContext({latencyHint:"interactive"});
 const ac=ctx;await ac.resume();
 if(id!==rev)return;
 if(enroll)await ac.audioWorklet.addModule("capture.js");
 if(id!==rev)return;
 const media=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,channelCount:1},video:video?{facingMode:"user",width:{ideal:320},height:{ideal:240}}:false});
 if(id!==rev){media.getTracks().forEach(t=>t.stop());return;}
 stream=media;media.getTracks().forEach(t=>t.onended=()=>stop("裝置中斷，已清除。"));
 if(video)preview(media,id);
 source=ac.createMediaStreamSource(media);
 node=new AudioWorkletNode(ac,"desk-capture",{numberOfOutputs:1,outputChannelCount:[1]});
 const total=SR*(enroll?4:10);
 let pos=0,offset=0;
 if(enroll)ref=new Float32Array(total);else{raw=new Float32Array(total);clean=new Float32Array(total)}
 stage="capture";show(enroll?"建立聲線":"分離測試",enroll?"現在請主講者單獨說話。":"請主講者先說話。");
 startAt=performance.now();timeout(18000);
 node.port.onmessage=({data:a})=>{
  if(id!==rev||stage!=="capture")return;
  if(pos===0)startAt=performance.now()-80;
  (enroll?ref:raw).set(a,pos);pos+=a.length;
  bar.value=pos/total;$("clock").textContent=((total-pos)/SR).toFixed(1)+" 秒";
  if(!enroll){
   if(pos>=7*SR)msg.textContent="主講者請停下，讓旁人單獨說話。";
   else if(pos>=3*SR)msg.textContent="請遮嘴繼續說，讓旁人同時插話。";
   if(pos-offset>=5120||pos===total){
    const samples=raw.slice(offset,pos);offset=pos;
    worker.postMessage({type:"audio",samples},[samples.buffer]);
   }
  }
  if(pos<total)return;
  stopMedia();stage="processing";timeout(120000);
  if(enroll){
   let best=0,level=0;
   for(let i=0;i<=SR;i+=1600){
    const amp=meter(ref.subarray(i,i+3*SR));
    if(amp>level){level=amp;best=i}
   }
   const samples=ref.slice(best,best+3*SR);
   let heard=0;
   for(let i=0;i<samples.length;i+=800)if(meter(samples.subarray(i,i+800))>.005)heard++;
   if(heard<22||level<.007)return stop("聲音不足，請靠近麥克風，完整說完一句再試。");
   show("分析聲線","正在本機計算聲音特徵。");bar.removeAttribute("value");
   worker.postMessage({type:"enroll",samples},[samples.buffer]);
  }else{
   if(meter(raw)<.002)return stop("測試段沒有收到清楚聲音，請重新測試。");
   show("收音已停止","正在完成分離，請留在此頁。部分裝置需要 30 秒以上。");
   worker.postMessage({type:"end",samples:new Float32Array(0)});
  }
 };
 source.connect(node).connect(ac.destination);
}
action.onclick=async()=>{
 const id=rev;
 try{if(stage==="start")load();else if(stage==="loaded"||stage==="ready")await capture(stage==="loaded")}
 catch{if(id===rev||stage==="loading")stop("無法啟動。請確認瀏覽器支援、相機與麥克風權限。")}
};
for(const key of ["raw","clean"])$(key).onclick=async()=>{
 const again=playback&&$(key).textContent.includes("停止");endPlay();if(again)return;
 const id=rev;await ctx.resume();if(id!==rev)return;
 const buf=ctx.createBuffer(1,raw.length,SR);buf.copyToChannel(key==="raw"?raw:clean,0);
 playback=ctx.createBufferSource();playback.buffer=buf;playback.connect(ctx.destination);
 playback.onended=endPlay;playback.start();$(key).textContent="停止播放";
};

"use client";
import {useEffect,useState,useRef} from "react";
import {VisionSpeech,defaults,type Tracked} from "@/lib/nubo-desk-vision";
import {DeskMicrophone} from "@/lib/nubo-desk-microphone";

function wav(x:Float32Array){
 const bytes=new ArrayBuffer(44+x.length*2),d=new DataView(bytes);
 for(const [at,s] of [[0,"RIFF"],[8,"WAVEfmt "],[36,"data"]] as const)
  for(let i=0;i<s.length;i++)d.setUint8(at+i,s.charCodeAt(i));
 for(const [i,n] of [[4,bytes.byteLength-8],[16,16],[24,16000],[28,32000],[40,x.length*2]])d.setUint32(i,n,true);
 for(const [i,n] of [[20,1],[22,1],[32,2],[34,16]])d.setUint16(i,n,true);
 x.forEach((v,i)=>d.setInt16(44+i*2,Math.max(-32768,Math.min(32767,v*32767)),true));
 return URL.createObjectURL(new Blob([bytes],{type:"audio/wav"}));
}
export default function Trial(){
 const video=useRef<HTMLVideoElement>(null),stop=useRef<null|(()=>void)>(null);
 const [active,setActive]=useState(false),[strict,setStrict]=useState(false);
 const [note,msg]=useState("請找一位同意測試的同事站在鏡頭外。"),[camera,cam]=useState("");
 const [rows,log]=useState<string[]>([]),[clips,play]=useState<string[]>([]);
 useEffect(()=>()=>{stop.current?.()},[]);
 async function start(){
  if(stop.current)return;
  const v=video.current!,speech=new VisionSpeech([],defaults),mic=new DeskMicrophone(speech,()=>{});
  let media:MediaStream|undefined,face:Worker|undefined,net:Worker|undefined,tap:AudioWorkletNode|undefined;
  let ctx:AudioContext|undefined,clock=0,limit=0,expire=0,done=false,dead=false,urls:string[]=[];
  const N=20480,total=N*10,raw=new Float32Array(total),base=new Float32Array(total),out=new Float32Array(total);
  const sample=new Float32Array(51200);
  function release(){
   done=true;clearInterval(clock);clearTimeout(limit);mic.stop();face?.terminate();net?.terminate();
   if(tap){tap.port.onmessage=null;tap.disconnect()}void ctx?.close().catch(()=>{});
   media?.getTracks().forEach(t=>{t.onended=null;t.stop()});v.srcObject=null;v.onclick=null;
   sample.fill(0);raw.fill(0);base.fill(0);out.fill(0);setActive(false);cam("");
  }
  function clear(){
   if(dead)return;dead=true;
   document.removeEventListener("visibilitychange",hide);window.removeEventListener("pagehide",clear);
   if(!done)release();clearTimeout(expire);
   urls.forEach(u=>URL.revokeObjectURL(u));urls=[];play([]);log([]);stop.current=null;msg("已清除，可重新測試。");
  }
  function hide(){if(document.hidden)clear()}
  function fail(reason:string){if(!done){clear();msg(reason)}}
  function finish(){
   urls=[raw,base,out].map(wav);release();play(urls);
   msg("已關閉鏡頭與麥克風。比較同一段錄音，兩分鐘後清除。");
   expire=window.setTimeout(clear,120000);
  }
  stop.current=clear;setActive(true);msg("載入 WeSpeaker 和鏡頭模型，初次下載約 30 MB 聲線模型。");
  document.addEventListener("visibilitychange",hide);window.addEventListener("pagehide",clear);
  limit=window.setTimeout(()=>fail("等待逾時，請確認光線、網路與收音後重試。"),120000);
  try{
   ctx=new AudioContext();void ctx.resume();
   const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:{facingMode:"user",width:{ideal:320},height:{ideal:240},frameRate:{ideal:12,max:12}}});
   if(done){stream.getTracks().forEach(t=>t.stop());return}
   media=stream;media.getTracks().forEach(t=>t.onended=clear);
   v.srcObject=new MediaStream(media.getVideoTracks());await v.play();if(done)return;
   await ctx.audioWorklet.addModule("/ws/capture.js");if(done)return;
   tap=new AudioWorkletNode(ctx,"desk-capture");ctx.createMediaStreamSource(media).connect(tap);
   const mute=ctx.createGain();mute.gain.value=0;tap.connect(mute).connect(ctx.destination);
   v.onclick=()=>{void ctx?.resume();mic.resume()};
   let visible=false,eye=-Infinity,seen=-Infinity,lip=-Infinity,open=false,ready=false;
   let count=0,voiced=0,stage=0,pos=0,next=0,waiting=false,prior=-1,busy=false;
   const good=new Uint8Array(10),sound=new Uint8Array(10);
   const threshold=strict?.55:.46;
   mic.onMeter=(_,rms,pass,status)=>{
    open=pass;
    if(status==="passing"&&rms>.006&&speech.evidence!=="低")lip=performance.now();
    if(status==="suspended")msg("請點一下鏡頭預覽恢復收音。");
   };
   mic.attach(media);
   face=new Worker("/desk-face/engine/wake-worker.js?v=desk-fast2");
   net=new Worker("/ws/voice.js");
   face.onerror=()=>fail("鏡頭模型無法啟動。");net.onerror=()=>fail("聲線模型無法啟動，請使用新版 Chrome。");
   face.onmessage=({data})=>{
    if(done)return;
    if(data.kind==="error")return fail("眼球與嘴型模型載入失敗。");
    if(data.kind==="ready"){
     clock=window.setInterval(async()=>{
      if(done||busy||v.readyState<2||prior===v.currentTime)return;
      busy=true;prior=v.currentTime;const t=performance.now();
      try{const bitmap=await createImageBitmap(v);if(done){bitmap.close();return}
       face?.postMessage({kind:"frame",bitmap,t,vision:true,lamp:true,mouth:true},[bitmap])
      }catch{fail("無法讀取畫面。")}
     },90);return;
    }
    if(data.kind!=="frame")return;
    busy=false;
    const faces:Tracked[]=data.faces,guest=speech.observe(faces,data.t,performance.now());
    visible=!!guest&&faces.length===1;
    if(faces.length>1&&(stage||count))return fail("多人入鏡，已清除。請同事站在鏡頭外。");
    if(visible){seen=data.t;if(data.eyeLocks?.[faces.indexOf(guest!)]===true)eye=data.t}
    cam(!visible?"請單人正對鏡頭":(performance.now()-eye<400?"眼球 ✓":"眼球 —")+"　嘴型同步 "+(speech.sync??"—")+"　原收音 "+(open?"🟢":"🔴"));
   };
   function pump(){
    if(done||waiting||stage!==2)return;
    while((next+1)*N<=pos){
     if(good[next]>=12&&sound[next]>=3){
      waiting=true;net?.postMessage({kind:"verify",pcm:raw.slice(next*N,(next+1)*N)});return;
     }
     const i=next++;log(a=>[...a,(i+1)+"　🔴 "+(good[i]<12?"追蹤不足":"音量不足")]);
    }
    if(next===10)finish();
   }
   net.onmessage=({data})=>{
    if(done)return;
    if(data.kind==="error")return fail("WeSpeaker 推論失敗。請檢查網路、關閉其他分頁後重試。");
    if(data.kind==="ready"){ready=true;msg("單人看鏡頭，清楚說「你好，我想請問今天還有沒有雙人房」，持續說到提示改變。");return}
    if(data.kind==="enroll"){
     sample.fill(0);stage=2;msg("① 正常說話，接著用手遮嘴，繼續說。");return;
    }
    const i=next++,ok=Number.isFinite(data.score)&&data.score>=threshold;
    if(ok)out.set(raw.subarray(i*N,(i+1)*N),i*N);
    const line=(i+1)+"　"+(ok?"🟢 通過":"🔴 擋下")+"　"+data.score.toFixed(2)+"　"+data.ms+" ms";
    log(a=>[...a,line]);waiting=false;pump();
   };
   tap.port.onmessage=({data:x}:{data:Float32Array})=>{
    if(done||!ready)return;
    const now=performance.now(),tracked=visible&&now-seen<480&&now-eye<480;
    if((stage||count)&&now-seen>950)return fail("主講者離鏡或追蹤中斷，已清除。請只遮嘴，保留眼睛與鼻子。");
    const loud=x.reduce((s,v)=>s+v*v,0)>x.length*.006**2;
    if(stage===0){
     if(!tracked||now-lip>850){if(count){count=voiced=0;sample.fill(0);msg("請看鏡頭並連續說話，先不要遮嘴。")}return}
     sample.set(x,count);count+=x.length;if(loud)voiced++;
     if(count%6400===0)msg("建立聲線中，繼續說話　"+Math.round(count/512)+"%");
     if(count===sample.length){
      if(voiced<16){count=voiced=0;msg("聲音太小，請靠近後再說一次。");return}
      stage=1;msg("正在比對聲線，請稍候。");net?.postMessage({kind:"enroll",pcm:sample});
     }
     return;
    }
    if(stage!==2||pos>=total)return;
    const i=Math.floor(pos/N);
    if(tracked)good[i]++;if(loud)sound[i]++;
    raw.set(x,pos);if(open&&pos>=3840)base.set(raw.subarray(pos-3840,pos-2560),pos-3840);
    pos+=x.length;
    if(pos===2*N)msg("② 遮住嘴巴繼續講，眼睛看著鏡頭。");
    if(pos===5*N)msg("③ 你保持安靜，請鏡頭外同事單獨說話。");
    if(pos===8*N)msg("④ 兩人一起說話，檢查混音。");
    if(pos===total)msg("收音完成，正在整理回放。");
    pump();
   };
   face.postMessage({kind:"init",prepareMouth:true});net.postMessage({kind:"init"});
  }catch{fail("啟動失敗，請用 Chrome 允許相機、麥克風後重試。")}
 }
 return <main style={{background:"#091522",color:"#f2f6ff",minHeight:"100dvh",padding:"22px 16px",lineHeight:1.6}}>
 <section style={{maxWidth:480,margin:"auto"}}>
 <small style={{color:"#9de9d6"}}>NUBO　／　櫃檯測試　·　JJ1</small>
 <h1 style={{fontSize:23}}>WeSpeaker 聲線收音比較</h1>
 <video autoPlay muted playsInline ref={video} style={{display:active?"block":"none",width:"100%",maxHeight:"26dvh",transform:"scaleX(-1)",borderRadius:16}}/>
 <div>{camera}</div>
 <p role="status" style={{padding:14,background:"#16334a",borderRadius:14,fontSize:18,color:"#aeffeb"}}>{note}</p>
 {!clips.length&&<label><input type="checkbox" disabled={active} checked={strict} onChange={e=>setStrict(e.target.checked)}/> 嚴格模式　門檻 {strict?"0.55":"0.46"}</label>}
 <button style={{display:"block",width:"100%",padding:14,margin:"14px 0",borderRadius:30,background:"#ffe1a7",color:"#12293c",fontWeight:700,fontSize:17}} onClick={()=>stop.current?stop.current():void start()}>{active?"停止並清除":clips.length?"清除錄音，準備再測":"已取得同意，開始測試"}</button>
 {clips.map((src,i)=><div key={src}>{["原始收音","原嘴型收音估算","WeSpeaker ＋ 眼球追蹤"][i]}<audio controls src={src} style={{width:"100%"}}/></div>)}
 {rows.length>0&&<div style={{background:"#132739",padding:12,borderRadius:12}}>每段 1.28 秒　／　相似度　／　運算時間
 {rows.map(r=><div key={r}>{r}</div>)}</div>}
 <p>先單人讀一句話建立聲線，再跟著提示測 12.8 秒。第 1–2 段正常，3–5 遮嘴，6–8 旁人單講，9–10 同時講。綠燈會保留整段，重疊人聲仍可能混入。</p>
 <small>僅供同意測試者使用。音訊與聲線只在本機記憶體，不上傳、不撥號。切到背景、停止或逾時即清除。原收音以 80 毫秒取樣估算，末尾 0.24 秒可能截短。</small>
 </section></main>;
}

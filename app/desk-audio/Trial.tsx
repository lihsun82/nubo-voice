"use client";
import {useRef,useState,useEffect} from "react";
import {DeskMicrophone} from "@/lib/nubo-desk-microphone";
import {VisionSpeech,defaults,type Tracked} from "@/lib/nubo-desk-vision";

export default function Trial(){
  const video=useRef<HTMLVideoElement>(null);
  const dispose=useRef<(()=>void)|null>(null);
  const [active,setActive]=useState(false);
  const [noisy,setNoisy]=useState(false);
  const [note,setNote]=useState("請先在安靜處測一次，再加入旁人交談。");
  const [camera,setCamera]=useState("等待鏡頭");
  const [meters,setMeters]=useState({base:false,extra:false,ms:0,power:0});
  useEffect(()=>()=>{dispose.current?.()},[]);
  async function start(){
    if(dispose.current)return;
    const v=video.current!;
    let done=false,stream:MediaStream|undefined,w:Worker|undefined,interval=0,timer=0;
    const speech=new VisionSpeech([],{...defaults,sensitivity:noisy?"noisy":"normal"});
    const mic=new DeskMicrophone(speech,()=>{},true);
    function close(){
      if(done)return;
      done=true;window.clearTimeout(timer);window.clearInterval(interval);
      document.removeEventListener("visibilitychange",hide);window.removeEventListener("pagehide",hide);
      mic.stop();w?.terminate();stream?.getTracks().forEach(t=>t.stop());v.srcObject=null;v.onclick=null;
      dispose.current=null;setActive(false);setCamera("已停止");setNote("已停止。可切換模式再測一次。");
      setMeters(m=>({...m,base:false,extra:false,power:0}));
    }
    function hide(){if(document.hidden)close()}
    function fail(){if(!done){close();setNote("無法啟動相機、麥克風或模型。請確認瀏覽器權限。")}}
    dispose.current=close;setActive(true);setMeters({base:false,extra:false,ms:0,power:0});
    setCamera("載入模型中");setNote("請允許相機及麥克風。");
    document.addEventListener("visibilitychange",hide);window.addEventListener("pagehide",hide);
    timer=window.setTimeout(close,90000);
    try{
      const media=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:{facingMode:"user",width:{ideal:320},height:{ideal:240},frameRate:{ideal:12,max:12}}});
      if(done){media.getTracks().forEach(t=>t.stop());return;}
      stream=media;stream.getTracks().forEach(t=>t.onended=close);
      v.srcObject=new MediaStream(media.getVideoTracks());
      let ms=0,last=0,lastDraw=0;
      mic.onMeter=(_wave,rms,open,status)=>{
        if(done)return;
        const now=performance.now(),extra=open&&mic.onlyContinuation;
        if(extra&&last)ms+=Math.min(50,now-last);
        last=now;
        if(now-lastDraw>65){lastDraw=now;setMeters({base:open&&!extra,extra,ms:Math.round(ms),power:Math.min(100,Math.round(rms*1500))});}
        if(status==="suspended")setNote("收音暫停，請點一下畫面啟用。");
      };
      mic.attach(media);v.onclick=()=>{if(!done)mic.resume()};
      await v.play();if(done)return;
      w=new Worker("/desk-face/engine/wake-worker.js?v=desk-fast2");w.onerror=fail;
      let busy=false,prev=-1;
      w.onmessage=({data})=>{
        if(done)return;
        if(data.kind==="error")return fail();
        if(data.kind==="ready"){
          setNote("先說「我想請問」，接著短暫遮嘴繼續說，再試自己安靜、旁人說話。");
          interval=window.setInterval(async()=>{
            if(done||busy||v.readyState<2||prev===v.currentTime)return;
            busy=true;prev=v.currentTime;const t=performance.now();
            try{
              const bitmap=await createImageBitmap(v);
              if(done){bitmap.close();return;}
              w?.postMessage({kind:"frame",bitmap,t,vision:true,lamp:true,mouth:true},[bitmap]);
            }catch{fail()}
          },80);
        }
        if(data.kind==="frame"){
          busy=false;
          const faces:Tracked[]=data.faces,now=performance.now();
          const guest=speech.observe(faces,data.t,now);
          const eyes=!!guest&&data.eyeLocks?.[faces.indexOf(guest)]===true;
          mic.continuity?.frame(guest,eyes,faces.length,data.t);
          setCamera(faces.length>1?"多人入鏡，停用額外銜接":!guest?"等待主講者":
            "眼球 "+(eyes?"✓":"—")+"　嘴型特徵 "+(guest.profile?"✓":"—")+"　同步 "+(speech.sync==null?"—":speech.sync+"%"));
        }
      };
      w.postMessage({kind:"init",prepareMouth:true});
    }catch{fail()}
  }
  return <main style={{background:"#0a1322",color:"#f6f3e9",minHeight:"100dvh",padding:"28px 18px",lineHeight:1.6}}>
    <section style={{maxWidth:450,margin:"auto"}}>
      <small style={{color:"#94e7d6"}}>NUBO　／　櫃檯本機測試</small>
      <h1 style={{fontSize:24}}>遮嘴時，收音有接上嗎？</h1>
      <video muted autoPlay playsInline ref={video} style={{display:active?"block":"none",width:"100%",maxHeight:"34dvh",borderRadius:16,transform:"scaleX(-1)"}}/>
      <p>{camera}</p>
      <div style={{padding:15,background:"#16283e",borderRadius:14}}>
        <div>原本收音　{meters.base?"🟢 通過":"⚪ 等待"}</div>
        <div>新版收音　{meters.extra?"🟠 遮擋銜接":meters.base?"🟢 通過":"⚪ 等待"}</div>
        <div style={{marginTop:8,color:"#96efdc"}}>額外銜接累計　{meters.ms} 毫秒</div>
        <div style={{background:"#34486a",marginTop:10,height:6}}><div style={{background:"#87d6c5",width:meters.power+"%",height:6}}/></div>
      </div>
      <p role="status">{note}</p>
      <label><input type="checkbox" checked={noisy} disabled={active} onChange={e=>setNoisy(e.target.checked)}/> 吵雜模式（更嚴格）</label>
      <button onClick={()=>active?dispose.current?.():void start()} style={{margin:"16px 0",display:"block",padding:15,borderRadius:28,width:"100%",background:"#f6deab",color:"#162839",fontWeight:700,fontSize:17}}>{active?"停止測試":"開啟前鏡頭與麥克風"}</button>
      <small>同一段聲音比較兩種判定。只在本機測試，不錄存、不上傳影音、不撥號。離開頁面或 90 秒後關閉。橘色僅表示增加了收音時間，無法確認說話者身分。</small>
    </section>
  </main>;
}

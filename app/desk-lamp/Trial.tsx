"use client";
import {useEffect,useRef,useState} from "react";
import {DeskTrackingLamp,updateLamp} from "@/components/DeskTrackingLamp";
import {DeskMicrophone} from "@/lib/nubo-desk-microphone";
import {VisionSpeech,defaults,type Tracked} from "@/lib/nubo-desk-vision";

export default function Trial(){
  const video=useRef<HTMLVideoElement>(null);
  const [input,setInput]=useState<DeskMicrophone|null>(null);
  const [note,setNote]=useState("按下開啟後，請允許使用前鏡頭。");
  useEffect(()=>{
    if(!input)return;
    let closed=false,busy=false,stream:MediaStream|undefined,w:Worker|undefined;
    let tick=0,deadline=0,last=-1;
    const v=video.current!;
    const close=()=>{
      closed=true;window.clearInterval(tick);window.clearTimeout(deadline);
      w?.terminate();stream?.getTracks().forEach(t=>t.stop());v.srcObject=null;
    };
    function stop(message:string){
      if(closed)return;
      close();setInput(null);setNote(message);
    }
    const hide=()=>{if(document.hidden)stop("已關閉鏡頭。")};
    const fail=()=>stop("無法啟動鏡頭或追蹤模型。請用 Chrome 開啟並允許相機權限，再試一次。");
    document.addEventListener("visibilitychange",hide);
    async function begin(){
      const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user",width:{ideal:640},height:{ideal:480}},audio:false});
      if(closed){media.getTracks().forEach(t=>t.stop());return}
      stream=media;media.getVideoTracks()[0].onended=fail;v.srcObject=media;
      await v.play();if(closed)return;
      setNote("正在載入本機追蹤模型…");
      w=new Worker("/desk-face/engine/wake-worker.js?v=lamp1");w.onerror=fail;
      w.onmessage=({data})=>{
        if(closed)return;
        if(data.kind==="error")return fail();
        if(data.kind==="ready"){
          setNote("請一人正對鏡頭，再移出畫面觀察燈色。");
          tick=window.setInterval(async()=>{
            if(busy||v.readyState<2||last===v.currentTime)return;
            busy=true;last=v.currentTime;
            const t=performance.now();
            try{
              const bitmap=await createImageBitmap(v);
              if(closed){bitmap.close();return}
              w?.postMessage({kind:"frame",t,bitmap,lamp:true,vision:true,mouth:true},[bitmap]);
            }catch{fail()}
          },90);
        }
        if(data.kind==="frame"){
          busy=false;
          const now=performance.now(),faces:Tracked[]=data.faces;
          const guest=input!.speech.observe(faces,data.t,now);
          updateLamp(input!,guest?.gap,!!guest && data.eyeLocks?.[faces.indexOf(guest)]===true,data.t,now);
        }
      };
      w.postMessage({kind:"init",prepareMouth:true});
    }
    deadline=window.setTimeout(()=>stop("測試已結束，鏡頭已關閉。"),90000);
    void begin().catch(fail);
    return ()=>{document.removeEventListener("visibilitychange",hide);close()};
  },[input]);
  return <main style={{background:"#090e1a",color:"#f8f4e9",minHeight:"100dvh",padding:"38px 22px",lineHeight:1.6}}>
    <section style={{maxWidth:440,margin:"auto"}}>
      <small style={{color:"#8ddfc8"}}>NUBO　／　櫃檯本機測試</small>
      <h1 style={{fontSize:24}}>眼球與嘴型追蹤燈號</h1>
      <video ref={video} muted playsInline autoPlay style={{display:input?"block":"none",width:"100%",maxHeight:"42dvh",transform:"scaleX(-1)",borderRadius:18}}/>
      {input&&<div style={{textAlign:"center",padding:16,background:"#142335",borderRadius:14,marginTop:12}}>追蹤燈號　<DeskTrackingLamp input={input} language="zh" reserve="　　" hint=""/></div>}
      <p role="status">{note}</p>
      <button type="button" style={{padding:14,width:"100%",fontWeight:700,fontSize:18,color:"#082332",borderRadius:30,background:"#f1ddb0"}} onClick={()=>{
        if(input){setInput(null);setNote("鏡頭已關閉。");return}
        setNote("請允許相機權限。");setInput(new DeskMicrophone(new VisionSpeech([],defaults),()=>{}));
      }}>{input?"關閉鏡頭":"開啟前鏡頭"}</button>
      <p>綠燈表示追蹤到眼球或嘴型，紅燈表示尚未追蹤到，或已失去追蹤。</p>
      <small style={{color:"#bac7d7"}}>影像只在本機分析，不錄影、不上傳、不開麥克風。90 秒後或離開頁面即關閉鏡頭。</small>
    </section>
  </main>;
}

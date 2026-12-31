"use client";
import DeskOrderTest from "./DeskOrderTest";
import type {DeskOrderMode} from "@/lib/desk-order";
import {useEffect,useState,useRef} from "react";
import {NuboLiveVoiceConsole} from "@/components/NuboLiveVoiceConsole";
import {NuboDeskText} from "@/components/NuboDeskText";
import {NuboMultilingualRuntime} from "@/components/NuboMultilingualRuntime";
import {NuboAudioPrimeGuard} from "@/components/NuboAudioPrimeGuard";
import {prepareInstantAudio,type InstantAudio} from "@/lib/nubo-instant-opening";

export default function DeskTrial(){
  const [orderMode,setOrderMode]=useState<DeskOrderMode|null>(null);
  const [incomplete,setIncomplete]=useState(false);
  const [state,setState]=useState("checking");
  const [note,setNote]=useState("正在確認測試資格…");
  const [version,setVersion]=useState("B");
  const [lock22,setLock22]=useState(false);
  const [independent,setIndependent]=useState(false);
  const [assist,setAssist]=useState(false);
  const [replyFix,setReplyFix]=useState(false);
  const [mask,setMask]=useState(false);
  const [relay,setRelay]=useState(false);
  const [cam,setCam]=useState(false);
  const [diagnostic,setDiagnostic]=useState("");
  const fast=version!=="B";
  const [attempt,retry]=useState<{value:string}|null>(null);
  const audio=useRef<InstantAudio|undefined>(undefined);
  useEffect(()=>{
    const v=new URLSearchParams(location.search).get("v");
    const requested=new URLSearchParams(location.search).get("vision");
    setIndependent(v==="D" && requested==="226");
    setAssist(v==="D" && (requested==="225" || requested==="226"));
    const mode=requested==="225" || requested==="226"?"224":requested;
    setReplyFix(v==="D" && mode==="224");
    setMask(v==="D" && (mode==="223" || mode==="224"));
    setRelay(v==="D" && (mode==="222" || (mode==="223" || mode==="224")));
    setLock22(v==="D" && (mode==="22" || mode==="221" || (mode==="222" || (mode==="223" || mode==="224"))));
    setCam(v==="D" && (mode==="221" || (mode==="222" || (mode==="223" || mode==="224"))));
    setVersion(v==="C"||v==="D"?v:"B");
    let active=true;
    const token=(attempt?.value??location.hash).split("#").pop()!.trim();
    const controller=new AbortController();
    const timer=window.setTimeout(()=>controller.abort(),15000);
    const submit=(body:string)=>fetch("/api/desk-live",{method:"POST",headers:{"X-Nubo-Trial":"1"},body,credentials:"same-origin",signal:controller.signal,cache:"no-store",redirect:"error"});
    const fail=(message:string)=>{
      if(!active)return;
      setNote(message);setState("invite");
    };
    const check=async()=>{
      let response=await submit(token);
      if(response.status===401 && token && attempt===null){
        const existing=await submit("");
        if(existing.ok)response=existing;
      }
      if(!active)return;
      if(response.status===409){setNote("本機已有配對。請用 Chrome 無痕分頁開啟測試連結，保留原配對。");setState("paired");return;}
      if(!response.ok){
        fail(response.status===401?(token?"邀請碼不正確或已到期，請重新貼上。":"未收到邀請碼，請貼上邀請碼或完整測試連結。"):
          "測試站無法驗證（"+response.status+"），請在 Chrome 開啟原始連結。");return;
      }
      if(token && !(await submit("")).ok){
        fail("無法保留測試資格，請用 Chrome 並允許本站 Cookie。");return;
      }
      if(!active)return;
      const info=await response.json();
      if(!active)return;
      if(info.orderMode!=="practice"&&info.orderMode!=="live"){fail("請重新整理測試頁。");return;}
      if(info.release!=="T2"||!["missing","incomplete","ready"].includes(info.orderConfig)){
        fail("測試站版本已變更，請重新整理。");return;
      }
      setIncomplete(info.orderConfig==="incomplete");
      setOrderMode(info.orderMode);
      if(location.hash)history.replaceState(null,"",location.pathname+location.search);
      setNote("");setState("ready");
    };
    void check().catch(()=>fail("驗證連線中斷，請重新貼上邀請碼或重新整理。")).finally(()=>window.clearTimeout(timer));
    return ()=>{active=false;window.clearTimeout(timer);controller.abort();void audio.current?.ctx.close().catch(()=>{});};
  },[attempt]);
  useEffect(()=>{
    if(!cam || state!=="ready" || new URLSearchParams(location.search).get("check")!=="cam")return;
    let alive=true;
    setDiagnostic("正在進行 CAM++ 空白輸入自測…");
    const worker=new Worker("/ws/voice.js");
    const end=(s:string)=>{if(alive)setDiagnostic(s);worker.terminate();clearTimeout(timer);};
    const timer=setTimeout(()=>end("自測逾時"),60000);
    worker.onerror=()=>end("自測載入失敗");
    worker.onmessage=({data})=>{
      if(data.kind==="ready")worker.postMessage({kind:"enroll",pcm:new Float32Array(30720)});
      else if(data.kind==="enroll")worker.postMessage({kind:"verify",pcm:new Float32Array(15360)});
      else end(data.kind==="verify" && Number.isFinite(data.score) ?
        "CAM++ 自測完成 · 空白輸入推論 "+data.ms+" ms（未測真人）":"自測失敗");
    };
    worker.postMessage({kind:"init"});
    return ()=>{alive=false;clearTimeout(timer);worker.terminate();};
  },[cam,state]);
  async function start(){
    setState("request");setNote("請允許使用前鏡頭與麥克風。");
    const a=audio.current=prepareInstantAudio();
    void a?.ctx.resume().catch(()=>{});
    try{
      const permission=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user"},audio:true});
      permission.getTracks().forEach(track=>track.stop());
      setState("live");
    }catch{
      void a?.ctx.close().catch(()=>{});
      setNote("無法啟用鏡頭或麥克風。請用 Chrome 開啟並允許這兩項權限。");setState("ready");
    }
  }
  if(state==="live")return <main className="shell nubo-guest-shell nubo-concierge-shell">
    <NuboAudioPrimeGuard/><NuboMultilingualRuntime/>
    <NuboDeskText><NuboLiveVoiceConsole trial={{orderMode:orderMode??undefined,independent,assist,replyFix,mask,relay,cam,lock22,audio:audio.current,fast,shortCue:version==="D"}} room={null} deskFaceAutoWakeEnabled onBackup={()=>location.reload()} /></NuboDeskText>
  </main>;
  return <main style={{minHeight:"100dvh",display:"grid",placeItems:"center",background:"radial-gradient(ellipse at top,#183549,#070d19 68%)",color:"#f3f6fa",padding:24}}>
    <section style={{width:"100%",maxWidth:475,lineHeight:1.75}}>
      <strong style={{color:"#85e3cf",letterSpacing:3}}>NUBO　／　錦新館櫃檯測試 · T2</strong>
      <h1 style={{fontSize:29,margin:"18px 0 10px"}}>{independent?"AinuboX1 Vision 2.2.6 · 獨立追蹤燈號":assist?"AinuboX1 Vision 2.2.5 · 智慧收音":replyFix?"AinuboX1 Vision 2.2.4 · 遮嘴語音回覆":mask?"AinuboX1 Vision 2.2.3 · 遮嘴續談":relay?"AinuboX1 Vision 2.2.2 · 雙人接話":cam?"AinuboX1 Vision 2.2.1 · WeSpeaker CAM++":lock22?"AinuboX1 Vision 2.2 · 主講者鎖定":"AI 直連迎賓 · 12/24 "+version}</h1>
      {state==="ready"&&orderMode&&<DeskOrderTest mode={orderMode} incomplete={incomplete}/>}
      {state==="ready"&&!incomplete&&<p style={{fontSize:15}}>語音測試請說「我在 Booking 訂好了，要辦理入住」。{orderMode==="practice"?"等 NUBO 詢問後，說「訂單編號零零一二三四五六，我姓林」。":"請使用館方核准的測試資料。"}語音會送往雲端辨識。</p>}
      {diagnostic&&<p>{diagnostic}</p>}
      {independent&&<p>三燈由左至右為臉部、雙眼、嘴型。綠燈表示追蹤到特徵，收音另行判斷。</p>}
      {assist&&<p><strong>戴口罩，請先點「按住說話」</strong>，說完再放開。未戴口罩可直接說話。請僅與同意測試的同事使用，聲紋在本機比對，掛斷清除。</p>}
      {!assist&&replyFix&&<p><strong>戴口罩，請先點「按住說話」</strong>，持續按住說話約 3 秒後放開。</p>}
      {!assist&&mask&&<p>單人先正常說話，從一開始就戴口罩請按住說話約 3 秒。等「聲紋已建立」後再遮嘴提問。按住說話會直接送出語音，不經聲紋比對。</p>}
      {!assist&&relay&&<p>請兩位同意測試的同事一起試。第一位先問，第二位再入鏡。第一位離開後，第二位留在鏡頭前直接發問。兩人共用同一段 AI 對話，請勿說出個資或訂房資料。</p>}
      {!assist&&cam&&<p>僅供本人或已同意的同事測試。迎賓後載入模型，等「待建立」再單人正對鏡頭說話約 3 秒，戴口罩可按住說話。聲紋只在本機比對，掛斷清除。按住說話會直接送出語音。</p>}
      {lock22&&!cam&&<p>單人遮嘴時，請正對鏡頭說話。多人同時說話或戴口罩且旁人入鏡時，請按住說話。</p>}
      {fast&&<p>啟動及每次掛斷後，最多預連線 40 秒，可能產生語音費用。待機不傳送麥克風聲音。</p>}
      <p>請面向鏡頭，聽到問候後直接提問。待機時在本機偵測人臉，啟動通話後會將通過篩選的語音送至雲端 AI。</p>
      <p style={{color:"#b6c9dc"}}>離開鏡頭 15 秒後自動掛斷。關閉此頁即可結束測試。請勿輸入旅客個資。</p>
      <p role="status" style={{color:"#ffe2aa"}}>{note}</p>
      {state==="invite"&&<form onSubmit={e=>{
        e.preventDefault();
        const field=e.currentTarget.elements.namedItem("invite") as HTMLInputElement;
        const value=field.value.trim();
        if(!value)return;
        setNote("正在驗證邀請碼…");setState("checking");retry({value});
      }}>
        <label>測試邀請碼<input name="invite" type="password" required autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="貼上邀請碼或完整測試連結" style={{display:"block",width:"100%",boxSizing:"border-box",padding:12,borderRadius:12,color:"#102b37",background:"#fff",fontSize:16}}/></label>
        <button type="submit" style={{width:"100%",marginTop:12,padding:14,border:0,borderRadius:15,background:"#8ae6d1",color:"#08283a",fontSize:18}}>驗證邀請碼</button>
      </form>}
      {state==="ready"&&!incomplete&&<button onClick={start} style={{width:"100%",padding:17,border:0,borderRadius:18,background:"#8ae6d1",color:"#08283a",fontSize:19,fontWeight:700}}>{orderMode==="practice"?"啟動語音演練":"啟動櫃檯實測"}</button>}
    </section>
  </main>;
}

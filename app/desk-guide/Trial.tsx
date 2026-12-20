"use client";
import {useEffect, useRef, useState} from "react";
import {startLiveCall} from "@/lib/nubo-live-connection";
import {CounterGuide, visitRequest, type Visit} from "@/lib/jinxin-counter";
import {createLiveFarewellGate} from "@/lib/nubo-live-farewell";
import {JinxinCounter} from "@/components/JinxinCounter";
import css from "./Trial.module.css";

type Pilot = {
  postMessage: (data:string) => void;
  onmessage: null | ((e:MessageEvent) => void);
};
const pilot = () => (window as Window & {NuboPageSyncPilot?:Pilot}).NuboPageSyncPilot;
async function linkMobile(native:Pilot,target:string,profile?:string){
  if(!profile)throw Error("setup");
  return new Promise<void>((resolve,reject)=>{
    const id=setTimeout(()=>{native.onmessage=null;reject(Error("setup"));},4000);
    native.onmessage=e=>{
      clearTimeout(id);native.onmessage=null;
      if(e.data==="ready")resolve();else reject(Error("setup"));
    };
    native.postMessage(JSON.stringify({target,profile}));
  });
}
export default function Trial(){
  const [guide] = useState(() => new CounterGuide());
  const [state,setState] = useState<"idle"|"connecting"|"live"|"closing">("idle");
  const [error,setError] = useState("");
  const [access,setAccess] = useState(false);
  const [demo,setDemo] = useState(true);
  const [target,setTarget] = useState("");
  const [checking,setChecking] = useState(false);
  async function selectCounter(){
    if(checking || state!=="idle" || !secret.current)return;
    setChecking(true);setError("");
    const native=pilot();
    try {
      const res=await fetch("/desk-guide/session",{method:"POST",redirect:"error",cache:"no-store",
        credentials:"omit",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(6000),
        headers:{"Content-Type":"application/json","X-Nubo-Web-App":"1","X-Nubo-Desk-Trial":secret.current},
        body:JSON.stringify({type:"target",android:!!native})});
      if(!res.ok)throw Error();
      const config=await res.json();
      if(typeof config.target!=="string" || new URL(config.target).protocol!=="https:") throw Error();
      if(native)await linkMobile(native,config.target,config.profile);
      if(!call.current && !guide.read()){ setTarget(config.target);setDemo(false); }
    } catch (e) {setError(e instanceof Error && e.message==="setup" ? "同步元件未就緒。請檢查測試 App 版本與日期。" : "暫時無法取得機台網址，請確認測試連結。");}
    finally{setChecking(false);}
  }
  const [silent,setSilent] = useState(false);
  const [blocked,setBlocked] = useState(false);
  const [notice,setNotice] = useState("");
  const player = useRef<HTMLAudioElement>(null);
  const call = useRef<ReturnType<typeof startLiveCall>|null>(null);
  const secret = useRef("");
  const clearTurn=useRef<(() => void)|null>(null);
  function stop(){
    clearTurn.current?.();
    guide.silence();
    if(call.current){setState("closing"); call.current();}
  }
  useEffect(()=>{
    const token=location.hash.slice(1);
    if(/^[a-f0-9]{48}$/.test(token)){
      secret.current=token;
      setAccess(true);
    }
    const hide=()=>{if(document.hidden)stop();};
    guide.onTimeout = stop;
    window.addEventListener("pagehide",stop);
    document.addEventListener("visibilitychange",hide);
    return ()=>{
      window.removeEventListener("pagehide",stop);
      document.removeEventListener("visibilitychange",hide);
      guide.onTimeout=undefined;stop();guide.close();
    };
  },[guide]);

  function start(visit?:Visit) {
    if(document.hidden || !secret.current || !player.current || state==="closing")return;
    if(call.current){if(visit && state==="live")guide.start(visit);return;}
    if(visit)guide.start(visit);
    setSilent(false);setBlocked(false);setError("");setNotice("");setState("connecting");
    let phrase="", ended=false;
    let flush: number | undefined;
    const farewell=createLiveFarewellGate(stop);
    clearTurn.current=()=>{ended=true;clearTimeout(flush);phrase="";};
    function finishTurn(){
      clearTimeout(flush);
      if(ended||!phrase)return;
      const kind=visitRequest(phrase);
      if(kind)guide.start(kind);
      else if(!guide.active())setNotice("等待訂房或入住需求");
      phrase="";
    }
    const current=startLiveCall({
      player:player.current,room:null,language:"zh",autoWake:true,selectedLanguage:true,
      guideTrial:secret.current,counter:guide,browsing:()=>false,
      connecting(){},connected(){setState("live");},playback(){},blocked(){setBlocked(true);},
      async execute(){return {ok:false,reason:"test_only"};},
      caption(who,delta){
        if(ended)return;
        if(who==="assistant")return finishTurn();
        farewell.input(delta);
        if(ended)return;
        phrase=(phrase+delta).slice(-600);
        clearTimeout(flush);
        flush=window.setTimeout(finishTurn,1200);
      },
      finished(message){
        clearTurn.current?.();clearTurn.current=null;farewell.dispose();
        guide.silence();call.current=null;setState("idle");setBlocked(false);
        setError(message || "");setNotice("收音已關閉");
      }
    });
    call.current=current;
  }
  function play(){void player.current?.play().then(()=>setBlocked(false)).catch(()=>setBlocked(true));}
  function walkthrough(){
    if(call.current || (!demo && (!target || !secret.current)) || checking)return;
    setSilent(true);setError("");guide.start("choose");
  }
  const busy=state==="connecting"||state==="closing";
  return <main className={css.wrap}>
    <section className={css.sheet}>
      <header><span>AINUBO　 /　錦新館</span><span>逐頁同步測試　1.1</span></header>
      <h1>自助櫃檯語音引導</h1>
      <p>啟動後試說「我要辦理入住」或「我要訂房」。每次操作或說話後，閒置時間會重新計算。</p>
      <div className={css.tabs} role="group" aria-label="選擇測試畫面">
        <button disabled={state!=="idle"||checking} aria-pressed={demo} onClick={()=>setDemo(true)}>模擬自助機</button>
        <button disabled={state!=="idle" || !access || checking} aria-pressed={!demo} onClick={selectCounter}>錦新館原網址</button>
      </div>
      {demo ? <p className={css.note}>使用示範資料，無實際訂單、付款、製卡或客務通知。</p>
        : <><p className={css.note}>請使用測試 App 或已安裝同步元件的電腦。可先按「只測畫面同步」，換頁時確認下方顯示「已同步」和正確步驟。</p>
          <p className={css.warn}>連到真實機台。只測導引，不輸入個資、不送單、不付款、不領卡。</p></>}
      <div className={css.actions}>
        {state==="live" ? <button className={css.primary} onClick={stop}>結束語音</button>
          : <button className={css.primary} disabled={!access||busy||checking} onClick={()=>start()}>
            {state==="connecting"?"連線中…":state==="closing"?"正在關閉…":"啟動 NUBO 語音"}</button>}
        {state==="connecting" && <button onClick={stop}>取消</button>}
        {blocked && <button onClick={play}>開啟聲音</button>}
        {state==="idle" && <button disabled={checking} onClick={walkthrough}>{demo?"只看操作畫面":"只測畫面同步"}</button>}
      </div>
      {access && <div className={css.links}>
        <button disabled={busy||checking} onClick={()=>start("checkin")}>我要辦理入住</button>
        <button disabled={busy||checking} onClick={()=>start("booking")}>我要訂房</button>
      </div>}
      <p className={css.status} role="status">{error || (!access?"語音測試請使用專屬連結，可先查看模擬畫面。":state==="live"?"收音中　"+(notice||"請直接說出需求"):notice||"尚未啟用麥克風")}</p>
      <footer>閒置 3 分鐘關閉收音 · 可隨時手動結束 · 請勿口述個資</footer>
    </section>
    <audio ref={player} hidden autoPlay/>
    <JinxinCounter guide={guide} target={target} demo={demo} silent={silent} trial connected={state==="live"} error={error}
      play={blocked?play:undefined} hangup={stop} cue={v=>call.current?.guideStep(v)}
      enableVoice={access && silent && !busy ? ()=>start(guide.read()?.visit ?? "choose") : undefined}
      restart={()=>silent ? walkthrough() : start(guide.read()?.visit ?? "choose")}/>
  </main>;
}

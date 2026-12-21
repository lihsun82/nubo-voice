"use client";
import {useEffect,useRef,useState} from "react";
import {InventoryTurn} from "./turn";
import {NuboDeskAvatar} from "@/components/NuboDeskAvatar";
import {deskAvatarDefaults} from "@/lib/nubo-desk-avatar";
import {startLiveCall} from "@/lib/nubo-live-connection";
import {createLiveFarewellGate} from "@/lib/nubo-live-farewell";
import type {DeskAvatarFeed} from "@/lib/nubo-v5-timing";
import {taipeiDate,taipeiClock,unavailable,superseded} from "./dates";
import s from "../Preview.module.css";
import css from "./Live.module.css";

type Link="idle"|"calling"|"connected";
type Speaker="guest"|"assistant";
type Notice={tag:string;text:string;confirmed?:boolean};
const hint={tag:"試著說",text:"今晚兩位大人住一晚，還有雙人房嗎？"};
const stay="pms_check_availability",rest="pms_check_rest_availability";

export default function Live({serverNow}:{serverNow:number}){
  const [ticket,setTicket]=useState("");
  const [visual,ready]=useState<"loading"|"failed"|"ready">("loading");
  const [link,setLink]=useState<Link>("idle");
  const [speaking,speak]=useState(false);
  const [checking,check]=useState(false);
  const [busy,setBusy]=useState(false);
  const [blocked,setBlocked]=useState(false);
  const [notice,show]=useState<Notice>(hint);
  const [words,setWords]=useState("");
  const offset=useRef<number>(0);
  const player=useRef<HTMLAudioElement|null>(null);
  const feed=useRef<DeskAvatarFeed|null>(null);
  const prefs=useRef(deskAvatarDefaults);
  const end=useRef<(()=>void)|null>(null);
  const current=useRef<AbortController|null>(null);

  function cancelQuery(){
    if(current.current)current.current.abort();
    current.current=null;
    setBusy(false);
    feed.current?.guest();
  }
  useEffect(()=>{
    offset.current=serverNow-Date.now();
    const key=location.hash.slice(1);
    if(/^[a-f0-9]{48}$/.test(key))setTicket(key);else ready("failed");
    const clean=()=>{
      end.current?.();
      cancelQuery();
      feed.current?.reset();
      setWords("");
      show(hint);
    };
    const visibility=()=>{if(document.hidden)clean();};
    const erase=()=>{clean();location.reload();};
    window.addEventListener("pagehide",clean);
    window.addEventListener("hashchange",erase);
    document.addEventListener("visibilitychange",visibility);
    return ()=>{
      window.removeEventListener("pagehide",clean);
      window.removeEventListener("hashchange",erase);
      document.removeEventListener("visibilitychange",visibility);
      clean();
    };
  },[serverNow]);

  async function query(name:string,args:Record<string,unknown>){
    if (name==="get_current_time"){
      const now=Date.now()+offset.current;
      return {date:taipeiDate(now),time:taipeiClock(now),timezone:"Asia/Taipei"};
    }
    if(name!==stay && name!==rest)return unavailable;
    cancelQuery();
    const ctl=new AbortController();
    current.current=ctl;
    const finish=feed.current?.beginLookup(name);
    setBusy(true);
    show({tag:name===stay?"住宿查詢":"休息查詢",text:"正在向錦新館確認可售房型…"});
    try{
      const res=await fetch("/desk-lookup/live/inventory",{
        method:"POST",cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",
        signal:AbortSignal.any([ctl.signal,AbortSignal.timeout(21000)]),
        headers:{"Content-Type":"application/json","X-Nubo-Web-App":"1","X-Nubo-Desk-Trial":ticket},
        body:JSON.stringify({name,args}),
      });
      if(current.current!==ctl)return superseded;
      if(res.status===400){
        const text=name===stay?"請確認入住日期、晚數和每房成人數，本次可查一至四位。":"請確認休息的開始時間和時長。";
        show({tag:"需要補充",text});
        return {...unavailable,speechText:text};
      }
      if(!res.ok)throw Error();
      const data=await res.json();
      if(current.current!==ctl)return superseded;
      const asOf=Date.parse(data?.asOf);
      if(!data?.ok || data.inventoryConfirmed!==true || !Number.isFinite(asOf) || typeof data.speechText!=="string")throw Error();
      show({tag:"即時房況 · "+taipeiClock(asOf),text:data.speechText,confirmed:true});
      return data;
    }catch{
      if(current.current!==ctl)return superseded;
      show({tag:"尚未確認",text:unavailable.speechText});
      return unavailable;
    }finally{
      finish?.();
      if(current.current===ctl){
        current.current=null;
        setBusy(false);
      }
    }
  }

  function start(){
    if(!player.current || !ticket || end.current || current.current || visual!=="ready")return;
    feed.current?.reset();
    setBlocked(false);setWords("");show(hint);setLink("calling");
    let done=false;
    let last:Speaker|undefined;
    let lastSpoke=0,line="";
    const turn=new InventoryTurn();
    const gate=createLiveFarewellGate(()=>stop());
    const finish=(error?:string)=>{
      if(done)return;
      done=true;gate.dispose();end.current=null;
      cancelQuery();feed.current?.reset();
      setLink("idle");setWords("");speak(false);setBlocked(false);
      show(error?{tag:"語音提示",text:error}:{tag:"麥克風已關閉",text:"已結束語音，可以再試一次。"});
    };
    const call=startLiveCall({
      inventoryTrial:ticket,player:player.current,room:null,autoWake:true,language:"zh",selectedLanguage:false,
      connecting:()=>{},connected:()=>{if(!done)setLink("connected");},
      finished:finish,playback:active=>{if(!done)speak(active);},
      remoteLevel:(value,active)=>{if(!done)feed.current?.level(value,active);},
      browsing:()=>false,blocked:()=>{if(!done)setBlocked(true);},
      inputLevel:(level,now)=>turn.level(level,now),
      caption(speaker,delta,from,to){
        if(done)return;
        const now=performance.now();
        const fresh=speaker!==last || now-lastSpoke>1600;
        if(speaker==="guest"){
          gate.input(delta);
          if(!/[\p{L}\p{N}]/u.test(delta))return;
          if(turn.guest(delta,from,to,fresh,now)){
            cancelQuery();
            show({tag:"正在聆聽",text:"請說出日期、入住人數和晚數。"});
          }
        }else feed.current?.segment(delta,from,to);
        if(fresh)line="";
        line=(line+delta).slice(-64);
        last=speaker;lastSpoke=now;
        setWords((speaker==="guest"?"您　":"NUBO　")+line);
      },
      execute:(name,args)=>{
        if(done)return Promise.resolve(superseded);
        if(name===stay || name===rest)turn.lookup(performance.now());
        return query(name,args);
      },
    });
    function stop(){if(!done){call();finish();}}
    end.current=stop;
  }

  const active=link!=="idle";
  const ok=visual==="ready";
  const failed=visual==="failed";
  const state=failed?"無法啟動測試":!ok?"正在載入人形":busy?"查詢房況中":checking?"查詢結束":
    link==="calling"?"正在連接語音":link==="connected"?(speaking?"NUBO 正在回覆":"麥克風已開啟"):"麥克風未開啟";
  return <main className={s.page+" "+css.live}>
    <audio ref={player} playsInline autoPlay/>
    <section className={s.content}>
      <header><div>AINUBO <b>HOTEL</b></div><span>錦新館　／　測試版</span></header>
      <h1>NUBO 語音查房</h1>
      <div className={s.badge} role="status" data-check={busy} data-on={active||busy}><i/>{state}</div>
      <div className={s.actor+" "+css.actor}>
        {ticket && <NuboDeskAvatar visualTrial={ticket} toolOnly player={player} feed={feed}
          preferences={prefs} onChecking={check} onVisualReady={ready}>
          <span>{failed?"請檢查測試連結":"NUBO"}</span>
        </NuboDeskAvatar>}
      </div>
      {active && <div className={css.caption}>{words || "語音接通後，請直接說出查房條件。"}</div>}
      <div className={s.line+" "+css.result} data-confirmed={!!notice.confirmed} aria-live="polite">
        <span>{failed?"測試提示":notice.tag}</span>
        <p>{failed?"請確認網路連線，並使用完整的語音測試連結重新開啟。":notice.text}</p>
      </div>
      {blocked && <button className={css.manual} onClick={()=>void player.current?.play().then(()=>setBlocked(false)).catch(()=>setBlocked(true))}>開啟 NUBO 聲音</button>}
      <button className={s.start+" "+css.start} data-hang={active} disabled={!active&&(!ok||busy)}
        onClick={()=>{if(active)end.current?.();else start();}}>
        {active?(link==="calling"?"取消連線":"結束語音"):"開始語音查房"}
      </button>
      {!active && <button className={css.manual} disabled={!ok} onClick={()=>{
        if(current.current){cancelQuery();show(hint);}
        else if(!end.current)void query(stay,{checkIn:taipeiDate(Date.now()+offset.current),adults:2,nights:1});
      }}>{busy?"取消查詢":"免開麥克風，查今晚 2 位住 1 晚"}</button>}
      <footer>只查房況，不會訂房或扣款<br/>切到背景即停止收音，請勿提供個人資料</footer>
    </section>
  </main>;
}

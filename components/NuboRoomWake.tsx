"use client";
import { useLayoutEffect, useRef, useState } from "react";
import type { NuboTextLanguage } from "@/lib/nubo-kiosk-language";
import { startRoomWake, type WakeState } from "@/lib/nubo-room-wake-client";
import styles from "./NuboRoomWake.module.css";

const text={
  zh:["本機麥克風待命，請說","正在準備語音喚醒","語音喚醒暫停，請點我說話","喚醒後接通雲端語音"],
  en:["Local mic on. Say","Preparing voice wake","Wake unavailable. Tap to talk.","Cloud voice starts after wake"],
  ja:["マイク待機中","音声起動の準備中","タップして話してください","起動後にクラウド通話を開始"],
  ko:["기기 마이크 대기 중","음성 호출 준비 중","눌러서 말하세요","호출 후 클라우드 통화 시작"],
  vi:["Mic đang chờ, hãy nói","Đang chuẩn bị","Chạm để nói","Sau khi gọi sẽ kết nối đám mây"],
};
const localCopy={
  zh:["點此授權本機麥克風","未偵測到聲音，請檢查麥克風","點此恢復語音喚醒","請允許 X1 或瀏覽器使用麥克風"],
  en:["Allow this microphone","No audio. Check microphone","Tap to resume","Allow microphone access for X1 or your browser"],
  ja:["マイクを許可","マイクを確認してください","タップして再開","X1 またはブラウザのマイクを許可してください"],
  ko:["마이크 허용","마이크를 확인하세요","눌러서 재개","X1 또는 브라우저에서 마이크를 허용하세요"],
  vi:["Cho phép micrô","Kiểm tra micrô","Chạm để tiếp tục","Cho phép X1 hoặc trình duyệt dùng micrô"],
};
type Props={level?:number;room:string;phrase:string;busy:boolean;language:NuboTextLanguage;onWake:(takeMic:()=>MediaStream|undefined)=>void;status:string};

export function NuboRoomWake({room,phrase,busy,language,onWake,status,level}:Props) {
  const pilot=room==="201" && level!==undefined;
  const allow=useRef(()=>{});
  const [blocked,setBlocked]=useState(false);
  const localGrant=useRef(false);
  const [state,update]=useState<WakeState>("off");
  const latest=useRef({onWake,busy});
  const session=useRef<ReturnType<typeof startRoomWake>|null>(null);
  const refresh=useRef(()=>{});
  useLayoutEffect(()=>{
    const changed=latest.current.busy!==busy;
    latest.current={busy,onWake};
    if(changed) refresh.current();
  },[busy,onWake]);
  useLayoutEffect(()=>{
    let active=true, foreground=!document.hidden, checking=false;
    let permission:PermissionStatus|undefined;
    let retry=0, requesting=false, attempts=0;
    const mayStart=()=>active && foreground && !document.hidden && !latest.current.busy;
    const retryDelay=()=>pilot ? Math.min(30000,3000*2**Math.min(attempts++,4)) : 15000;
    const stop=()=>{ clearTimeout(retry);session.current?.stop();session.current=null; };
    const reconcile=()=>{
      if(!active) return;
      if(!foreground || document.hidden) {stop();update("off");return;}
      const inCall=latest.current.busy;
      if(session.current) {
        session.current.setBusy(inCall);
        return;
      }
      if(inCall) {update("busy");return;}
      if(checking || requesting) return;
      checking=true;
      void (async()=>{
        try {
          // An unattended room may only use an already-granted microphone.
          if(!permission) {
            try { permission=await navigator.permissions.query({name:"microphone" as PermissionName}); }
            catch {
              if(!pilot) throw Error("permissions");
            }
            if(!active) return;
            if(permission) permission.onchange=()=>{
              if(!active) return;
              localGrant.current=false;
              if(!requesting) {stop();reconcile();}
            };
          }
          if(!active || !foreground || document.hidden || latest.current.busy) return;
          if(permission?.state==="denied" || (permission?.state!=="granted" && !(pilot && localGrant.current))) {
            setBlocked(permission?.state==="denied");
            update("denied");
            return;
          }
          clearTimeout(retry);
          let ended=false;
          const next=startRoomWake({room,phrase,level,localGrant:localGrant.current,hit:takeMic=>{
            if(mayStart()) latest.current.onWake(takeMic);
          },update:value=>{
            if(!active) return;
            update(value);
            if(value==="ready") attempts=0;
            if(value==="denied") {localGrant.current=false;setBlocked(true);}
            if(!["loading","ready","busy","silent","suspended"].includes(value)) {
              ended=true;
              session.current=null;
              if(value==="failed") retry=window.setTimeout(reconcile,retryDelay());
            }
          }});
          if(!ended) session.current=next;
        } catch {if(active) update("unsupported");}
        finally {checking=false;}
      })();
    };
    allow.current=()=>{
      if(!pilot || !mayStart() || checking || requesting || session.current) return;
      requesting=true;
      void (async()=>{
        try {
          const test=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
          test.getTracks().forEach(track=>track.stop());
          if(!mayStart()) return;
          localGrant.current=true;
          setBlocked(false);
        } catch { if(active) {setBlocked(true);update("denied");} }
        finally {
          requesting=false;
          if(mayStart() && localGrant.current) reconcile();
        }
      })();
    };
    const hide=()=>{foreground=false;reconcile();};
    const show=()=>{foreground=true;reconcile();};
    const visibility=()=>{if(document.hidden) hide();else show();};
    const phase=(e:Event)=>{
      if((e as CustomEvent).detail?.phase==="connecting") session.current?.setBusy(true);
    };
    refresh.current=reconcile;
    document.addEventListener("visibilitychange",visibility);
    window.addEventListener("pageshow",show);
    window.addEventListener("pagehide",hide);
    window.addEventListener("nubo:native-background",hide);
    window.addEventListener("nubo:native-foreground",show);
    window.addEventListener("nubo:runtime-update-applying",hide);
    window.addEventListener("nubo-voice-phase",phase);
    reconcile();
    return ()=>{
      active=false;
      allow.current=()=>{};
      refresh.current=()=>{};
      if(permission) permission.onchange=null;
      stop();
      window.removeEventListener("nubo-voice-phase",phase);
      window.removeEventListener("nubo:runtime-update-applying",hide);
      window.removeEventListener("nubo:native-foreground",show);
      window.removeEventListener("nubo:native-background",hide);
      window.removeEventListener("pagehide",hide);
      window.removeEventListener("pageshow",show);
      document.removeEventListener("visibilitychange",visibility);
    };
  },[room,phrase,level,pilot]);
  const copy=text[language], local=localCopy[language];
  const word=phrase.replace(/\s*nubo/ig," NUBO").trim();
  return <div className={styles.note} data-room-wake-panel data-room-wake={state} data-wake-201={pilot ? level : undefined}>
    {busy || state==="busy" || state==="off" ? status :
      state==="ready" ? <>{copy[0]}「{word}」<small>{copy[3]}</small></> :
      pilot && state==="denied" ? <><button className={styles.grant} type="button" onClick={()=>allow.current()}>{local[0]}</button>{blocked && <small>{local[3]}</small>}</> :
      pilot && state==="suspended" ? <button type="button" className={styles.grant} onClick={()=>refresh.current()}>{local[2]}</button> :
      pilot && state==="silent" ? local[1] : state==="loading" ? copy[1] : copy[2]}
  </div>;
}

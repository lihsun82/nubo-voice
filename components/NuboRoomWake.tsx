"use client";
import { useLayoutEffect, useRef, useState } from "react";
import type { NuboTextLanguage } from "@/lib/nubo-kiosk-language";
import { roomMediaActive } from "@/lib/nubo-room-youtube";
import { startRoomWake, type WakeState } from "@/lib/nubo-room-wake-client";
import styles from "./NuboRoomWake.module.css";

const text={
  zh:["本機麥克風待命，請說","正在準備語音喚醒","播放中，語音喚醒暫停","語音喚醒暫停，請點我說話","喚醒後接通雲端語音"],
  en:["Local mic on. Say","Preparing voice wake","Wake paused during playback","Wake unavailable. Tap to talk.","Cloud voice starts after wake"],
  ja:["マイク待機中","音声起動の準備中","再生中は音声起動を停止","タップして話してください","起動後にクラウド通話を開始"],
  ko:["기기 마이크 대기 중","음성 호출 준비 중","재생 중 호출 일시 중지","눌러서 말하세요","호출 후 클라우드 통화 시작"],
  vi:["Mic đang chờ, hãy nói","Đang chuẩn bị","Tạm dừng gọi khi phát","Chạm để nói","Sau khi gọi sẽ kết nối đám mây"],
};
type Props={room:string;phrase:string;busy:boolean;language:NuboTextLanguage;onWake:()=>void;status:string};

export function NuboRoomWake({room,phrase,busy,language,onWake,status}:Props) {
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
    let retry=0;
    const stop=()=>{ clearTimeout(retry);session.current?.stop();session.current=null; };
    const reconcile=()=>{
      if(!active) return;
      if(!foreground || document.hidden) {stop();update("off");return;}
      const inCall=latest.current.busy;
      const media=roomMediaActive();
      if(session.current) {
        session.current.setMedia(media);
        session.current.setBusy(inCall);
        return;
      }
      if(inCall || media) {update(media?"media":"busy");return;}
      if(checking) return;
      checking=true;
      void (async()=>{
        try {
          // An unattended room may only use an already-granted microphone.
          if(!permission) {
            permission=await navigator.permissions.query({name:"microphone" as PermissionName});
            if(!active) return;
            permission.onchange=()=>{stop();reconcile();};
          }
          if(!active || !foreground || document.hidden || latest.current.busy || roomMediaActive()) return;
          if(permission.state!=="granted") {update("denied");return;}
          clearTimeout(retry);
          session.current=startRoomWake({room,phrase,hit:()=>latest.current.onWake(),update:value=>{
            if(!active) return;
            update(value);
            if(!["loading","ready","busy","media"].includes(value)) {
              session.current=null;
              if(value==="failed") retry=window.setTimeout(reconcile,15000);
            }
          }});
        } catch {if(active) update("unsupported");}
        finally {checking=false;}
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
    window.addEventListener("nubo:room-media",reconcile);
    window.addEventListener("nubo-voice-phase",phase);
    reconcile();
    return ()=>{
      active=false;
      refresh.current=()=>{};
      if(permission) permission.onchange=null;
      stop();
      window.removeEventListener("nubo:room-media",reconcile);
      window.removeEventListener("nubo-voice-phase",phase);
      window.removeEventListener("nubo:runtime-update-applying",hide);
      window.removeEventListener("nubo:native-foreground",show);
      window.removeEventListener("nubo:native-background",hide);
      window.removeEventListener("pagehide",hide);
      window.removeEventListener("pageshow",show);
      document.removeEventListener("visibilitychange",visibility);
    };
  },[room,phrase]);
  const copy=text[language];
  const word=phrase.replace(/\s*nubo/ig," NUBO").trim();
  return <div className={styles.note} data-room-wake-panel data-room-wake={state}>
    {busy || state==="busy" || state==="off" ? status :
      state==="ready" ? <>{copy[0]}「{word}」<small>{copy[4]}</small></> :
      state==="loading" ? copy[1] : state==="media" ? copy[2] : copy[3]}
  </div>;
}

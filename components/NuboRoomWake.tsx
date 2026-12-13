"use client";
import { useLayoutEffect, useRef, useState } from "react";
import type { NuboTextLanguage } from "@/lib/nubo-kiosk-language";
import { roomMediaActive } from "@/lib/nubo-room-youtube";
import { startRoomWake, type WakeState } from "@/lib/nubo-room-wake-client";
import styles from "./NuboRoomWake.module.css";

const text={
  zh:["開啟語音喚醒","關閉喚醒","喚醒詞","開啟後，麥克風只在本機比對喚醒詞，接通後使用雲端語音。離開畫面即關閉。","準備中，請允許麥克風","麥克風待命，請說","通話或瀏覽中，喚醒暫停","YouTube 使用中，喚醒暫停","請允許 NUBO 使用麥克風後再試","不支援本機喚醒，請點我說話","未能開啟，請重試或點我說話","無法辨識此詞，請換一個"],
  en:["Enable voice wake","Turn off","Wake phrase","The mic checks the phrase on this device. Calls use cloud voice. Leaving turns wake off.","Starting. Allow microphone access.","Mic ready. Say","Paused while busy","Paused for YouTube","Allow microphone access and retry.","Unavailable. Tap to talk.","Retry or tap to talk.","Choose another phrase."],
  ja:["音声起動をオン","オフ","起動ワード","端末内で待機し、通話時のみクラウド接続。画面を離れるとオフになります。","準備中。マイクを許可してください。","マイク待機中","通話・閲覧中は一時停止","YouTube 利用中は一時停止","マイクの使用を許可してください","タップして話してください","再試行またはタップしてください","別の語句を選んでください"],
  ko:["음성 호출 켜기","끄기","호출어","기기에서 감지하고 통화 시 클라우드를 사용합니다. 화면을 떠나면 꺼집니다.","마이크 사용을 허용하세요","마이크 대기 중","통화 중 일시 중지","YouTube 사용 중 일시 중지","마이크 사용을 허용하세요","눌러서 말하세요","다시 시도하세요","다른 호출어를 선택하세요"],
  vi:["Bật gọi bằng giọng nói","Tắt","Từ gọi","Mic nhận từ gọi trên thiết bị. Cuộc gọi dùng đám mây. Rời màn hình sẽ tắt.","Cho phép dùng mic","Mic sẵn sàng. Hãy nói","Tạm dừng khi bận","Tạm dừng khi dùng YouTube","Vui lòng cho phép dùng mic","Nhấn để nói","Hãy thử lại","Chọn từ khác"],
};
const statusIndex={off:3,loading:4,ready:5,busy:6,media:7,denied:8,unsupported:9,failed:10,invalid:11};
type Props={room:string; words:string[]; busy:boolean; language:NuboTextLanguage; onWake:()=>void};
export function NuboRoomWake({room,words,busy,language,onWake}:Props) {
  const [state,update]=useState<WakeState>("off");
  const [index,select]=useState(()=>Math.max(0,words.findIndex(w=>/^嗨\s*nubo$/i.test(w.trim()))));
  const [media,setMedia]=useState(roomMediaActive);
  const listener=useRef<ReturnType<typeof startRoomWake>|null>(null);
  const hit=useRef(onWake);
  const enabled=["loading","ready","busy","media"].includes(state);
  useLayoutEffect(()=>{hit.current=onWake;listener.current?.setBusy(busy);},[onWake,busy]);
  useLayoutEffect(()=>{
    const changed=()=>{setMedia(roomMediaActive());listener.current?.setMedia(roomMediaActive());};
    const phase=(e:Event)=>{
      if((e as CustomEvent).detail?.phase==="connecting") listener.current?.setBusy(true);
    };
    changed();
    window.addEventListener("nubo:room-media",changed);
    window.addEventListener("nubo-voice-phase",phase);
    return ()=>{
      window.removeEventListener("nubo:room-media",changed);
      window.removeEventListener("nubo-voice-phase",phase);
      listener.current?.stop();
    };
  },[]);
  const toggle=()=>{
    if(enabled) return listener.current?.stop();
    if(document.hidden || busy || roomMediaActive()) return;
    listener.current=startRoomWake({room,phrase:words[index],index,update,hit:()=>hit.current()});
  };
  const copy=text[language];
  const label=(value:string)=>value.replace(/\s*nubo/ig," NUBO").trim();
  const options=words.map((w,i)=>({name:label(w),i})).filter(({name},i,a)=>a.findIndex(v=>v.name.toLowerCase()===name.toLowerCase())===i);
  if(!enabled && (busy || media)) return <span data-room-wake-panel hidden />;
  return <section className={styles.bar} data-room-wake-panel data-room-wake={state} aria-label={copy[2]}>
    <div className={styles.row}>
      <button type="button" aria-pressed={enabled} onClick={toggle}>
        <span aria-hidden="true" />{copy[enabled?1:0]}
      </button>
      {!enabled && options.length>1 ? <select aria-label={copy[2]} value={index} onChange={e=>{select(Number(e.target.value));update("off");}}>
        {options.map(({name,i})=><option key={i} value={i}>{name}</option>)}
      </select> : <strong>{label(words[index])}</strong>}
    </div>
    <small role="status">{copy[statusIndex[state]]}{state==="ready"?"「"+label(words[index])+"」":""}</small>
  </section>;
}

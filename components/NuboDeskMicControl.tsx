"use client";
import { useEffect, useState } from "react";
import { useNuboKioskLanguage } from "@/lib/nubo-kiosk-language";
import type { DeskMicrophone } from "@/lib/nubo-desk-microphone";
import type { GateStatus } from "@/lib/nubo-desk-speech";

import { LockedVision } from "@/lib/desk-vision22";
import { DeskTrackingLamp } from "./DeskTrackingLamp";

const labels = {
  zh: ["請靠近鏡頭", "請面向鏡頭說話", "收音中", "請露出嘴部", "請輪流說話", "點一下啟用收音", "按住說話"],
  en: ["Move closer", "Face the camera to speak", "Listening", "Keep your mouth visible", "Speak one at a time", "Tap to enable audio", "Hold to talk"],
  ja: ["近づいてください", "正面を向いてお話しください", "聞いています", "口元を見せてください", "お一人ずつお話しください", "タップして音声を有効にする", "押して話す"],
  ko: ["가까이 와 주세요", "정면을 보고 말해 주세요", "듣고 있어요", "입이 보이도록 해 주세요", "한 분씩 말씀해 주세요", "눌러서 마이크 켜기", "누르고 말하기"],
  vi: ["Hãy đến gần", "Nhìn vào camera khi nói", "Đang nghe", "Hãy để lộ miệng", "Xin nói lần lượt", "Chạm để bật mic", "Giữ để nói"],
};
const position = {waiting:0,ready:1,passing:2,held:2,unavailable:3,ambiguous:4,suspended:5};
export function NuboDeskMicControl({input,status,showLamp=false,camNote}:{camNote?:string;showLamp?:boolean;input:DeskMicrophone;status:GateStatus}) {
  const {language}=useNuboKioskLanguage();
  const copy=labels[language];
  const open=status==="passing" || status==="held";
  useEffect(()=>{
    const release=()=>input.hold(false);
    window.addEventListener("blur",release);
    window.addEventListener("pointerup",release);
    window.addEventListener("pointercancel",release);
    document.addEventListener("visibilitychange",release);
    return ()=>{
      window.removeEventListener("blur",release);
      window.removeEventListener("pointerup",release);
      window.removeEventListener("pointercancel",release);
      document.removeEventListener("visibilitychange",release);
      release();
    };
  },[input]);
  const style:React.CSSProperties={touchAction:"none",userSelect:"none",WebkitTouchCallout:"none",
    color:"#102b37",background:open?"#76e4c9":"#f1ddb0",border:"none",borderRadius:24,
    fontSize:15,fontWeight:700,minHeight:44,padding:"8px 18px",cursor:"pointer"};
  const locked=input.speech instanceof LockedVision;
  const cam=!!camNote && !!input.camReport;
  const controls=<div data-desk-vision={input.independent?"2.2.6":input.assist?"2.2.5":input.replyFix?"2.2.4":input.mask?"2.2.3":input.relay?"2.2.2":camNote?"2.2.1":locked ? "2.2" : input.speech.vision ? "2.0" : undefined} data-desk-mic={input.speech.mode} data-desk-status={status}
    style={{display:"flex",flexWrap:input.assist?"nowrap":"wrap",gap:10,alignItems:"center",justifyContent:"center",fontSize:15,color:open?"#76e4c9":"#f3eddc"}}>
    {!input.assist && locked && <small>{cam?(input.replyFix?"2.2.4 · CAM++ ":input.mask?"2.2.3 · CAM++ ":input.relay?"Vision 2.2.2 · ":"Vision 2.2.1 · CAM++ ")+camNote:"Vision 2.2"}</small>}
    {input.assist ? <Lamps input={input}/> : cam && input.mask && <Signals input={input}/>}
    {status==="suspended" ? <button type="button" style={style} onClick={()=>input.resume()}>{copy[5]}</button> :
      <>
        {input.assist ? null : showLamp ? <DeskTrackingLamp input={input} language={language} reserve={copy[1]}
          hint={locked && status==="ambiguous" ? copy[6] : open || status==="ambiguous" ? copy[position[status]] : ""}/> :
          <span>{copy[position[status]]}</span>}
        {!input.assist && input.replyFix && input.speech.mode==="smart" && <strong style={{fontSize:16,color:"#fff",textShadow:"0 1px 4px #000"}}>{language==="zh"?"戴口罩，請先點「按住說話」":({en:"Wearing a mask? Hold to talk",ja:"マスク着用時は「押して話す」",ko:"마스크 착용 시 눌러서 말하기",vi:"Đeo khẩu trang? Giữ để nói"})[language]}</strong>}
        {input.speech.mode==="smart" && <button type="button" style={input.assist?{...style,width:210,minWidth:0,height:44,minHeight:44,padding:"4px 12px",boxSizing:"border-box",fontSize:16}:style}
          onPointerDown={e=>{
            if(!e.isPrimary||e.button!==0) return;
            input.hold(true);
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* WebView: window also releases */ }
          }}
          onPointerUp={()=>input.hold(false)} onPointerCancel={()=>input.hold(false)}
          onLostPointerCapture={()=>input.hold(false)} onBlur={()=>input.hold(false)}
          onContextMenu={e=>e.preventDefault()}
          onKeyDown={e=>{if(e.key===" "||e.key==="Enter"){ e.preventDefault(); if(!e.repeat) input.hold(true); }}}
          onKeyUp={e=>{if(e.key===" "||e.key==="Enter") input.hold(false);}}>
          {copy[6]}
        </button>}
      </>}
  </div>;
  if(!input.assist)return controls;
  return <div style={{justifySelf:"center",maxWidth:"100%",width:300,minWidth:0,background:"#102b37f5",borderRadius:28,padding:"4px 6px 4px 14px",boxShadow:"0 3px 12px #0004",boxSizing:"border-box"}}>
    {controls}
  </div>;
}
function Lamps({input}:{input:DeskMicrophone}){
  const [lights,setLights]=useState(()=>input.lamps(performance.now()));
  useEffect(()=>{
    const refresh=()=>{
      const next=input.independent && document.hidden?[false,false,false]:input.lamps(performance.now());
      setLights(prev=>prev.every((v,i)=>v===next[i])?prev:next);
    };
    const id=window.setInterval(refresh,120);
    return ()=>window.clearInterval(id);
  },[input]);
  return <span style={{display:"flex",gap:7}}>{lights.map((on,i)=><span key={i} role="img" aria-label={["臉部","雙眼",input.independent?"嘴型":"嘴型同步"][i]+(on?"已追蹤":"未追蹤")} style={{width:14,height:14,borderRadius:"50%",background:on?"#49ef91":"#ff5454"}}/>)}</span>;
}

function Signals({input}:{input:DeskMicrophone}){
  const [info,setInfo]=useState("");
  useEffect(()=>{
    const refresh=()=>setInfo(input.signals(performance.now()));
    refresh();const id=window.setInterval(refresh,200);
    return ()=>window.clearInterval(id);
  },[input]);
  return <small style={{flexBasis:"100%",textAlign:"center",lineHeight:1.4}}>{info}</small>;
}

"use client";
import { useEffect, useState } from "react";
import type { DeskMicrophone } from "@/lib/nubo-desk-microphone";

// Display only. Retain no frames, coordinates, or guest IDs.
const expires = new WeakMap<DeskMicrophone, number>();
export function updateLamp(input:DeskMicrophone, gap:number|undefined, eyes:boolean, captured:number, now:number) {
  const mouth = gap !== undefined && Number.isFinite(gap) && gap>=0 && gap<=1.25;
  if ((eyes || mouth) && captured<=now+10 && now-captured<=500 && !document.hidden)
    expires.set(input,captured+500);
  else expires.delete(input);
}
const names = {
  zh:["未追蹤到眼球或嘴型","已追蹤到眼球或嘴型"],
  en:["Eyes and lips not tracked","Eyes or lips tracked"],
  ja:["目と口を未検出","目または口を検出"],
  ko:["눈과 입 미감지","눈 또는 입 감지"],
  vi:["Không theo dõi được mắt hoặc môi","Đã theo dõi mắt hoặc môi"],
};
export function DeskTrackingLamp({input,language,reserve,hint}:{
  input:DeskMicrophone;language:keyof typeof names;reserve:string;hint:string;
}) {
  const [active,setActive]=useState<DeskMicrophone|null>(null);
  useEffect(()=>{
    const refresh=()=>setActive(!document.hidden && performance.now()<(expires.get(input)??0) ? input : null);
    refresh();
    const timer=window.setInterval(refresh,100);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange",refresh);
    };
  },[input]);
  const tracked=active===input;
  const color=tracked?"#39e688":"#ff535a";
  return <span style={{display:"inline-grid",placeItems:"center"}}>
    <span aria-hidden="true" style={{gridArea:"1/1",visibility:"hidden"}}>{reserve}</span>
    <span style={{gridArea:"1/1",display:"inline-flex",alignItems:"center",gap:6}}>
      <span role="img" aria-label={names[language][tracked?1:0]} data-tracked={tracked}
        style={{width:14,height:14,borderRadius:"50%",background:color,boxShadow:"0 0 9px "+color}}/>
      {hint}
    </span>
  </span>;
}

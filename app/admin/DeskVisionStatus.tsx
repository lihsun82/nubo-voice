"use client";

import { NUBO_WEB_VERSION } from "@/lib/nubo-web-releases";

export type DeskState = "checking" | "unknown" | "desk" | "room" | "unpaired";
export const VISION_LABEL = "AinuboX1 Vision 2.1.2 · 眼球追蹤模型";
export const PAIRING_EVENT = "nubo:desk-pairing-changed";

export function DeskVisionStatus({state,refresh,disabled}:{
  state:DeskState; refresh:()=>void; disabled:boolean;
}){
  const desk=state==="desk";
  const status={
    checking:"確認配對中…", unknown:"無法確認配對", desk:"本機已配對為櫃檯",
    room:"本機為客房裝置", unpaired:"此瀏覽器未配對為櫃檯"
  }[state];
  return <div id="desk-vision-status" style={{display:"grid",gap:9,lineHeight:1.6}}>
    <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,flexWrap:"wrap"}}>
      <strong style={{color:"#92f5dc",fontSize:18}}>{VISION_LABEL}</strong>
      <span style={{color:"#c3d6e5",fontSize:14}}>本頁版本 · NUBO {NUBO_WEB_VERSION}</span>
    </div>
    <div style={{display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
      <span role="status" style={{color:desk?"#8df2d3":"#ffe1a1"}}>{status}</span>
      <button type="button" onClick={refresh} disabled={disabled || state==="checking"}
        style={{borderRadius:12,border:"1px solid #51808e",background:"#17394a",color:"#e2f7ff",minHeight:44,padding:"8px 14px",cursor:"pointer"}}>
        重新檢查配對
      </button>
      {state==="unpaired" && <a href="#pairing" style={{color:"#98e5ff",paddingBlock:8}}>前往櫃檯配對</a>}
    </div>
    {state==="unpaired" && <small>請在櫃檯平板常用的瀏覽器按「配對這台裝置」。管理電腦可調整設定，無法遠端開啟平板鏡頭。</small>}
    {state==="room" && <small>客房不開啟鏡頭。請在櫃檯平板登入後台使用眼球追蹤模型。</small>}
    {state==="unknown" && <small>請確認登入與網路，再重新檢查配對。無法確認時不開啟鏡頭。</small>}
  </div>;
}

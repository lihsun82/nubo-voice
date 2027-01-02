"use client";
import {useRef,useState} from "react";

export default function StaffCard(){
 const busy=useRef(false);
 const [state,setState]=useState<"idle"|"checking"|"unpaired"|"denied"|"offline">("idle");
 async function open(){
  if(busy.current)return;
  busy.current=true;
  setState("checking");
  try{
   const res=await fetch("/api/jj1/card",{method:"POST",headers:{"x-jj1":"T4"},credentials:"same-origin",
    redirect:"error",cache:"no-store",signal:AbortSignal.timeout(7000)});
   const data=await res.json();
   if(res.status===503&&data.error==="pms_unpaired"){setState("unpaired");return}
   if(res.status===403){setState("denied");return}
   if(!res.ok||typeof data.url!=="string"||!data.url.startsWith("https://"))throw Error("link");
   location.replace(data.url);
  }catch{setState("offline")}finally{busy.current=false}
 }
 return <section className="jj1-tips" aria-label="員工實卡測試">
  <b>員工專用　·　單張實卡 T4</b>
  <p>僅限已保留的空房。房卡可開門，需核對員工及機台授權。</p>
  <button type="button" className="jj1-secondary" onClick={open} disabled={state==="checking"}>
   {state==="checking"?"正在核對測試站…":"檢查連線並前往選房"}</button>
  <span role="status" aria-live="polite">{state==="unpaired"?"尚未連接可製卡的 PMS 測試站。未建單、未發卡。":
   state==="denied"?"此裝置或邀請沒有權限，請回到 JJ1 重新驗證。":
   state==="offline"?"測試站暫時無法連線。這次檢查不會製卡。":"檢查連線不會發卡。"}</span>
 </section>;
}

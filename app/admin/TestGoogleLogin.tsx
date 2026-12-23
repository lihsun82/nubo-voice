"use client";
import Script from "next/script";
import { useRef, useState } from "react";

type SignIn = {
  initialize(options:{ client_id:string; nonce:string; ux_mode:"popup"; callback:(response:{credential:string})=>void }):void;
  renderButton(node:HTMLElement, options:{theme:string;size:string;locale:string}):void;
};

export default function TestGoogleLogin({clientId}:{clientId:string}) {
  const container = useRef<HTMLDivElement>(null);
  const [message,setMessage] = useState("正在載入 Google 登入…");
  const headers = {"X-Nubo-Admin-Action":"1"};
  async function ready() {
    const node = container.current;
    if(!node || node.dataset.started) return;
    node.dataset.started="1";
    try {
      const api = (window as unknown as {google:{accounts:{id:SignIn}}}).google.accounts.id;
      const challenge = await fetch("/api/admin/session?challenge=1",{cache:"no-store",headers});
      const {nonce}=await challenge.json();
      if (!challenge.ok || !nonce) throw new Error();
      if(node!==container.current) return;
      api.initialize({client_id:clientId, nonce, ux_mode:"popup", callback:async ({credential})=>{
        if(!credential || node!==container.current)return;
        setMessage("正在確認管理員權限…");
        try {
          const result = await fetch("/api/admin/session", {
            method:"POST",headers:{...headers,"Content-Type":"application/json"},
            body:JSON.stringify({credential}),cache:"no-store",redirect:"error"
          });
          const data=await result.json();
          if(result.ok && data.authenticated) window.location.reload();
          else setMessage("登入未完成，請確認管理員帳號並重新整理。");
        } catch {setMessage("無法連接後台，請重新整理。");}
      }});
      api.renderButton(node,{theme:"outline",size:"large",locale:"zh_TW"});
      setMessage("請選擇測試站指定的 Google 管理員帳號。");
    } catch {setMessage("登入載入失敗，請用 Chrome 重新開啟測試站。");}
  }
  return <>
    <h2>櫃檯測試站登入</h2>
    <p role="status">{message}</p>
    <div ref={container}/>
    <Script src="https://accounts.google.com/gsi/client" onReady={()=>{void ready();}}
      onError={()=>setMessage("無法載入 Google，請檢查網路後重新整理。")}/>
  </>;
}

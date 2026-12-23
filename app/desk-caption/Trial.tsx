"use client";
import {useState} from "react";
import {NuboDeskText,useDeskText} from "@/components/NuboDeskText";
function Preview(){
  const display=useDeskText();
  const [input,change]=useState("");
  return <main style={{background:"#0b1323",minHeight:"100dvh",color:"#f1f4fa",padding:"36px 20px",lineHeight:1.7}}>
    <section style={{maxWidth:490,margin:"auto"}}>
      <small style={{color:"#9aebdc"}}>NUBO　／　櫃檯測試</small>
      <h1 style={{fontSize:24}}>國語字幕檢查</h1>
      {[
        ["您說","请问今天还有双人房吗？可以帮我办理入住吗？"],
        ["AI 管家回覆","欢迎来到新宝智慧酒店！请问您想预订几间房？"],
        ["附近搜尋","台中市北区锦新街附近的意大利面餐厅"]
      ].map(([name,s])=><div key={name} style={{border:"1px solid #374353",borderRadius:15,padding:16,marginBottom:14}}>
        <strong style={{color:"#f8dfaa"}}>{name}</strong><div style={{fontSize:19}}>{display(s)}</div></div>)}
      <label>輸入文字試轉
       <textarea value={input} maxLength={1600} onChange={e=>change(e.target.value)} placeholder="可貼上簡體中文" style={{display:"block",width:"100%",boxSizing:"border-box",background:"#182740",color:"white",padding:12,fontSize:17,borderRadius:10}}/>
      </label>
      <p style={{overflowWrap:"anywhere"}} aria-live="polite">{display(input)}</p>
      <small>這是字幕範例。文字只在這台裝置轉換，不會撥號或上傳。</small>
    </section>
  </main>
}
export default function Trial(){return <NuboDeskText><Preview/></NuboDeskText>}

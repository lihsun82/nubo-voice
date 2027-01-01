"use client";
import {price} from "../lib/jj1-sci";
import type {Notice} from "../lib/jj1-client";

export function JJ1Offer({notice,confirm,cancel}:{notice:Notice;confirm:()=>void;cancel:()=>void}){
 const o=notice.offer?.order;
 const phrase=o?.kind==="booked"?"確認入住":"確認訂房";
 return <aside className={"jj1-float"+(o?" active":"")} aria-live="polite">
  <b>JJ1 測試　·　不扣款、不出實卡</b>
  {o?<><strong>{o.roomType}　{price(o.total)} {o.due===0?"· 已預付":""}</strong>
   <span>{o.checkIn.slice(5)} 入住　{ o.guests } 位　{ o.nights } 晚</span>
   <span>請說「{phrase}」或點下方按鈕</span>
   <div><button type="button" onClick={cancel}>取消</button><button type="button" onClick={confirm}>{phrase} →</button></div></>:
   <span>{notice.message||"可說「今晚兩個人住一晚，有房嗎？」"}</span>}
 </aside>;
}

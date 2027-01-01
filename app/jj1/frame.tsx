import {price,type View} from "@/lib/jj1-sci";
export function Frame({children,stage=0}:{children:React.ReactNode;stage?:number}){
 return <main className="jj1" data-jj1="T3">
  <div className="jj1-wrap">
   <header><div><span className="jj1-moon" aria-hidden /> <b>AINUBO</b><span className="jj1-sub"> HOTELS</span></div><small>JJ1　測試版 T3</small></header>
   <div className="jj1-panel">
    <p className="jj1-tag">台中一中館　／　NUBO × SCI</p>
    {stage>0&&<ol className="jj1-steps">{["訂單","身分","付款","房卡"].map((s,i)=>
     <li key={s} className={stage>=i+1?"on":""} aria-current={stage===i+1?"step":undefined}>{i+1}　{s}</li>)}</ol>}
    {children}
   </div>
   <footer>僅供演練。請勿提供真實個資、證件或卡號。<br/>不佔房、不扣款、不簽發實體房卡。</footer>
  </div>
 </main>;
}

export function Summary({view}:{view:View}){
 const o=view.order;
 return <section className="jj1-summary" aria-label="測試訂單">
  <div className="jj1-row"><b>{o.roomType}</b><span>{o.guests} 位　1 間　{ o.nights } 晚</span></div>
  <div className="jj1-row"><span>{o.checkIn}　→　{o.checkOut}</span><span>{o.kind==="new"?"現場新訂":"已訂房"}</span></div>
  <div className="jj1-row jj1-num"><span>測試總額</span><b>{price(o.total)}</b></div>
  <div className="jj1-row"><span>已付 {price(o.paid)}</span><strong>待付 {price(o.due)}</strong></div>
  <small>測試識別碼　{view.ref}</small>
 </section>;
}

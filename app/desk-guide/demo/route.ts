import {trialSite} from "../../desk-talk/guard";
export const dynamic="force-dynamic";
export function GET(){
  if(!trialSite())return new Response(null,{status:404});
  return new Response(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>錦新館 · 示範機</title>
<style>
*{box-sizing:border-box}body{background:#f7f4ec;color:#233f39;font:500 18px/1.5 system-ui,"Noto Sans TC",sans-serif;margin:0;min-height:100dvh;display:grid;grid-template-rows:auto 1fr}header{display:flex;gap:12px;justify-content:space-between;align-items:center;padding:12px 4vw;color:#55675e;font-size:14px;border-bottom:1px solid #dce4de}header b{font-weight:750;letter-spacing:.13em}main{margin:auto;padding:20px 5vw;text-align:center;width:min(100%,830px)}p{font-size:clamp(15px,2vw,20px);color:#4a645c;margin:12px auto 28px;max-width:32em}h1{font-size:clamp(27px,4.2vw,50px);margin:0;line-height:1.3}nav{display:flex;flex-wrap:wrap;gap:14px;justify-content:center}button{background:#1d5549;border:1px solid #1d5549;color:white;cursor:pointer;border-radius:16px;min-height:58px;min-width:150px;padding:14px 24px;font:inherit;font-weight:650}button:focus-visible{outline:3px solid #b6692c;outline-offset:4px}button:hover{filter:brightness(.93)}.minor{color:#1d5549;background:transparent}small{display:block;letter-spacing:.15em;margin:4px auto 19px;font-size:14px;color:#745734;font-weight:600}.room{width:88px;height:103px;border-top-left-radius:52px;border-top-right-radius:52px;border:2px solid #86a69b;background:linear-gradient(145deg,#e1eadf,#b7d2c3);margin:0 auto 20px;display:grid;place-items:center}.room::after{content:"";height:14px;width:14px;border-radius:50%;background:#b99156;transform:translateX(16px)}@media(max-height:410px){.room{display:none}main{padding:8px}p{margin:5px auto}header{padding:3px}button{min-height:40px;padding:6px}}@media(max-width:540px){button{width:100%}header{font-size:12px}nav{gap:9px}small{margin-bottom:10px}.room{height:69px;width:60px}}
</style></head><body>
<header><b>AINUBO HOTEL</b><span>模擬流程 · 無交易功能</span></header>
<main><div class="room" aria-hidden="true"></div><small></small><h1></h1><p></p><nav></nav></main>
<script>
const pages={
 standby:["歡迎入住錦新館","試按下方按鈕，開始自助機操作演練。",["輕觸螢幕開始","home"]],
 home:["選擇服務","請依是否已經預訂房間選擇。",["入住","checkin"],["現場訂房","walkin"]],
 walkin:["現場訂房請洽櫃檯","請依畫面聯絡館方。示範畫面沒有實際聯絡功能或訂單。",["完成","home"]],
 help:["需要協助","請依現場畫面聯絡服務人員。測試不會傳送通知。",["返回首頁","home"]],
 checkin:["辦理入住","請選擇查詢訂單的方式。",["掃描入住 QR","scan"],["手動查單","manual"],["返回","home"]],
 scan:["掃描入住 QR","模擬掃描，請勿使用真實的入住碼。",["模擬掃描完成","order"],["手動查單","manual"]],
 manual:["手動查單","使用示範訂單，不需輸入訂單編號、電話或信箱。",["查詢訂單","order"],["返回","checkin"]],
 order:["確認住宿資料","範例　雙人房　／　2 位　／　1 晚",["確認住宿資料","policy"],["返回","home"]],
 policy:["住宿須知","此為操作示範，不會提交任何同意書。",["已閱讀，繼續","documents"]],
 documents:["選擇證件類型","僅模擬選擇，不會拍照或收取證件。",["身分證","upload"],["護照","upload"]],
 upload:["上傳證件","只示範操作順序，不讀取照片或證件。",["模擬上傳完成","docsReady"]],
 docsReady:["證件資料已齊","此為示範，請勿提供任何個資。",["繼續","payment"]],
 payment:["確認房費","測試不收款，請勿使用信用卡。",["模擬核對完成","invoice"]],
 invoice:["發票","本次不會開立發票。",["確認發票","contact"]],
 contact:["聯絡方式","使用範例資料，不輸入個人資訊。",["確認聯絡方式","cards"]],
 cards:["領取房卡","只示範按鈕，不連接製卡機。",["領取一張房卡","dispensing"]],
 dispensing:["等候取卡","請依機台提示取卡。本次不會實際出卡。",["模擬出卡","takeCard"]],
 takeCard:["取卡口","這是模擬房卡，沒有連接真實機器。",["模擬取卡","complete"]],
 complete:["入住完成","模擬操作已結束，未變更旅館資料。",["完成","standby"]]
};
const protocol="ainubo.counter.v1";
let step="standby",nonce="";
const post=type=>{if(nonce)parent.postMessage({protocol,nonce,type,...(type==="step"?{step}:{})},location.origin)};
const q=k=>document.querySelector(k);
function show(s){
 step=s;
 const [title,hint,...actions]=pages[s];
 q("small").textContent="示範機　／　錦新館";
 q("h1").textContent=title;q("p").textContent=hint;q("nav").replaceChildren();
 actions.forEach(([label,next],i)=>{const b=document.createElement("button");b.textContent=label;if(i)b.className="minor";b.onclick=()=>show(next);q("nav").append(b)});
 post("step");
}
addEventListener("message",e=>{
 if(parent===window||e.source!==parent||e.origin!==location.origin||e.data?.protocol!==protocol||e.data.type!=="connect"||!/^[0-9a-f]{32}$/.test(e.data.nonce))return;
 nonce=e.data.nonce;post("step");
});
for(const event of ["pointerdown","click","keydown","wheel","touchmove"])addEventListener(event,e=>{if(e.isTrusted&&!e.repeat)post("action")},{capture:true,passive:true});
show("standby");
</script></body></html>`,{headers:{
    "Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store",
    "Content-Security-Policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'self'; form-action 'none'; base-uri 'none'",
    "Referrer-Policy":"no-referrer"
  }});
}

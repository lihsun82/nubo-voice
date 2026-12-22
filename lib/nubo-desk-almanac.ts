import {Solar} from "lunar-javascript";
import {deskCalendar} from "./nubo-desk-lunar.ts";

export const signs=["牡羊","金牛","雙子","巨蟹","獅子","處女","天秤","天蠍","射手","摩羯","水瓶","雙魚"];
const tips=[
  "把今天最想做的一件事排在前面。","慢慢享用一餐，留點時間給自己。","找旅伴交換一個私房景點。",
  "傳句問候給惦記的人。","主動跟人打聲招呼，聊聊彼此的旅程。","整理明天的行程，留一段空白。",
  "選一家彼此都喜歡的小店。","把靈感記下來，晚點再細想。","走一條平常沒走過的街道。",
  "完成一件小事，再好好休息。","換個角度拍一張旅行照片。","找個安靜的角落聽首喜歡的歌。"
];
const directions=["正北","東北","正東","東南","正南","西南","正西","西北"];
function horoscope(sign:unknown,date:string){
  if(typeof sign!=="string"||!sign.trim())return;
  const name=sign.trim().replace(/座$/,"").replace("白羊","牡羊").replace("狮子","獅子").replace("魔羯","摩羯");
  const index=signs.indexOf(name);
  if(index<0)return {error:"請確認是哪個星座。"};
  // Transparent daily rotation for entertainment only. Never a financial prediction.
  const n=Math.floor(Date.parse(date+"T00:00:00Z")/86400000);
  return {sign:name+"座",luckyDirection:directions[(n+index*3+Math.floor(index/8))%8],
    suggestion:tips[(index+n%3*4)%12],source:"NUBO 每日星座趣味輪替，僅供娛樂，非財運預測或投資建議"};
}
const names:Record<string,string>={"动土":"動土","开市":"開市","纳财":"納財","移徙":"移徙","嫁娶":"嫁娶",
  "出行":"出行","入宅":"入宅","修造":"修造","安床":"安床","开工":"開工","开业":"開業","祭祀":"祭祀","祈福":"祈福",
  "会亲友":"會親友","交易":"交易","签约":"簽約","立券":"立券","破土":"破土","拆卸":"拆卸","订盟":"訂盟","纳采":"納采",
  "安门":"安門","上梁":"上梁","开光":"開光","裁衣":"裁衣","沐浴":"沐浴","理发":"理髮","扫舍":"掃舍","栽种":"栽種",
  "安葬":"安葬","破屋":"破屋","坏垣":"壞垣","诸事不宜":"諸事不宜","馀事勿取":"餘事勿取","余事勿取":"餘事勿取"};
function almanac(date:string){
  const [y,m,d]=date.split("-").map(Number);
  const l=Solar.fromYmd(y,m,d).getLunar();
  const list=(items:string[])=>items.map(a=>names[a]).filter(Boolean);
  const yi=list(l.getDayYi()),ji=list(l.getDayJi());
  const check=(task:string)=>ji.includes(task)?"忌":yi.includes(task)?"宜":
    [...yi,...ji].includes("諸事不宜")?"諸事不宜": [...yi,...ji].includes("餘事勿取")?"未單列，另註餘事勿取":"未列明";
  const term=l.getJieQi().replace("惊蛰","驚蟄").replace("谷雨","穀雨").replace("小满","小滿").replace("芒种","芒種").replace("处暑","處暑");
  return {term,custom:term==="冬至"?"台灣冬至有吃湯圓、祈求團圓的習俗。可祝旅客冬至快樂，不暗示飯店供應湯圓。":undefined,
    source:"6tail lunar-javascript 1.7.9，每日黃曆，民俗參考，各家版本可能不同",
    travel:check("出行"),groundbreaking:check("動土"),yi,ji,
    wealthDirection:l.getDayPositionCaiDesc().replace("东","東"),
    note:"僅節錄常見項目。外出查出行，施工查動土，不混用破土。未列勿推論。餘事勿取表示其他事不建議。勿依黃曆判斷安全。"};
}
export function deskDaily(input:unknown,now=new Date()){
  const date=deskCalendar(input,now);
  if(!("solar" in date))return date;
  const star=horoscope((input as {sign?:unknown}).sign,date.solar);
  try {return {...date,almanac:almanac(date.solar),star};}
  catch {return {...date,star,almanac:{error:"黃曆暫時無法確認，勿猜測。"}};}
}

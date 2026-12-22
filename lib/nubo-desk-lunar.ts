const zone="Asia/Taipei";
const day=86400000;
const months="正二三四五六七八九十".split("").concat("十一","十二");
const digits="一二三四五六七八九十";
function label(d:number) {
  return d<=10?"初"+digits[d-1]:d===20?"二十":d===30?"三十":(d<20?"十":"廿")+digits[d%10-1];
}
// Derived month lengths from Hong Kong Observatory annual UTC+8 calendar tables
// https://www.hko.gov.hk/tc/gts/time/calendar/pdf/files/2027.pdf (2023–2033).
// Negative entries repeat the previous month. Do not fall back to device ICU:
// some versions report 2027-02-06 as the last day of the previous lunar year.
const lengths=[
  [29,30,-29,29,30,30,29,30,30,29,30,29,30], // 2023
  [29,30,29,29,30,29,30,30,29,30,30,29], // 2024
  [30,29,30,29,29,30,-29,30,29,30,30,30,29], // 2025
  [30,29,30,29,29,30,29,29,30,30,30,29], // 2026
  [30,30,29,30,29,29,30,29,29,30,30,29], // 2027
  [30,30,30,29,30,-29,29,30,29,29,30,30,29], // 2028
  [30,30,29,30,29,30,29,30,29,29,30,30], // 2029
  [29,30,29,30,30,29,30,29,30,29,30,29], // 2030
  [29,30,30,-29,30,29,30,30,29,30,29,30,29], // 2031
  [30,29,29,30,29,30,30,29,30,30,29,30], // 2032
];
let cursor=Date.UTC(2023,0,22,4);
const table=lengths.flatMap((year,i)=>{
  let month=0;
  return year.map(n=>{
    if(n>0)month++;
    const start=cursor;
    cursor+=Math.abs(n)*day;
    return {start,end:cursor,month,leap:n<0,lunarYear:i+2023};
  });
});
const invalid={ok:false,error:"請確認日期及閏月，支援農曆 2023 至 2032 年，超出範圍勿推算。"};
export function deskCalendar(input:unknown, clock=new Date()) {
  try {
    if(!input||typeof input!=="object") return invalid;
    const {solar,offset,lunar,leap}=input as Record<string,unknown>;
    if([solar,offset,lunar].filter(x=>x!=null).length>1 || (leap!=null&&(lunar==null||typeof leap!=="boolean")))return invalid;
    function convert(ms:number) {
      const row=table.find(r=>ms>=r.start&&ms<r.end);
      if(!row)return invalid;
      const {month,leap,lunarYear}=row;
      const d=1+Math.floor((ms-row.start)/day);
      return {ok:true,solar:new Date(ms).toISOString().slice(0,10),lunarYear,month,day:d,leap,
        lunar:lunarYear+"年"+(leap?"閏":"")+months[month-1]+"月"+label(d),zone};
    }
    if(solar!=null||lunar!=null) {
      const value=solar??lunar;
      if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return invalid;
      const [y,m,d]=value.split("-").map(Number);
      if(y<1901||y>2099||m<1||m>12||d<1||d>31)return invalid;
      if(lunar==null) {
        const ms=Date.UTC(y,m-1,d,4);
        return new Date(ms).toISOString().slice(0,10)===value?convert(ms):invalid;
      }
      const row=table.find(r=>r.lunarYear===y&&r.month===m&&r.leap===(leap===true));
      if(!row||row.start+d*day>row.end)return invalid;
      return convert(row.start+(d-1)*day);
    }
    const delta=offset??0;
    if(typeof delta!=="number"||!Number.isInteger(delta)||Math.abs(delta)>366)return invalid;
    const today=new Intl.DateTimeFormat("sv-SE",{timeZone:zone}).format(clock);
    return convert(Date.parse(today+"T04:00:00Z")+delta*day);
  } catch { return {ok:false,error:"暫時無法確認農曆，請勿猜測。"}; }
}

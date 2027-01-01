export type Arrival={kind:"new"|"booked";roomType:string;guests:number;nights:number;
 checkIn:string;checkOut:string;total:number;paid:number;due:number;roomCount:1};
export type Step="quote"|"order"|"policy"|"documents"|"payment"|"cards"|"complete"|"hold";
export type View={flow:string;step:Step;order:Arrival;revision:number;until:number;ref:string;
 verified:boolean;settled:boolean;batch:string|null;cardsTaken:number;cardCount:number;reason:string|null};
export type Intent={kind:"new";guests:number;nights:number;roomCode?:string;arrival:"today"}|
 {kind:"booked";fixture:string};
export const price=(n:number)=>"NT$"+(n/100).toLocaleString("zh-TW");
export const keyName="jj1-sci-t3-flow";
export const actionList=["read","confirm","accept","policy","id_fail","id_pass","pay_pass","pay_fail","take","clear"];
export function confirmation(text:string,kind:Arrival["kind"],prompted=false){
 const t=text.normalize("NFKC").trim().toLowerCase().replace(/[，,。!！.\s]/gu,"");
 if(prompted&&/^(好|好啊|好的|好喔|可以|是的|確認|没问题|沒問題|yes|ok|okay|はい)$/.test(t))return true;
 if(kind==="booked"&&/訂房|重新訂|重訂|bookit/.test(t))return false;
 return /^(?:好的?|是的|可以)?(?:我|請|請你|麻煩)?(?:要|幫我)?(?:確認(?:這筆)?(?:訂房|預訂|入住|辦理入住|訂單)|辦理入住|就訂這間|訂這間)(?:謝謝)?$/u.test(t)||
 /^(?:iconfirm(?:my)?(?:booking|reservation|checkin|check-in)?|confirm(?:booking|checkin|check-in)|yespleasecheckmein|bookit|チェックインをお願いします|予約を確定します|체크인해주세요|xácnhậnnhậnphòng)$/.test(t);
}
export function promptedForChoice(t:string){
 return /確認訂房|確認入住|是否.{0,6}(?:入住|訂房)|(?:要|願意).{0,8}(?:入住|訂房).{0,6}(?:嗎|嗎？)|confirm.{0,20}(?:booking|check.in)|would you like to (?:book|check)/iu.test(t);
}
export function speechFor(v:View){
 const o=v.order;
 return "這是測試。"+o.checkIn.slice(5).replace("-","月")+"日，"+o.guests+" 位住 "+o.nights+" 晚，"+o.roomType+
  "，測試總額 "+o.total/100+" 元。"+(o.kind==="booked"?"訂單已預付，請說「確認入住」。":"要繼續請說「確認訂房」。");
}
export const quoteTool={type:"function",name:"jj1_quote",strict:false,
 description:"僅模擬今晚到店的一間新訂房。日期、人數、晚數明確才呼叫。重新報價需重問確認。已訂房禁止呼叫。",
 parameters:{type:"object",additionalProperties:false,required:["arrival","guests","nights"],properties:{
  arrival:{type:"string",enum:["today"]},guests:{type:"integer",minimum:1,maximum:4},nights:{type:"integer",minimum:1,maximum:7},
  roomCode:{type:"string",enum:["CD","CT","CK","PS","PD","PT","PK","RD","RT","RK","NF","NV"],description:"只在旅客指定房型時填寫。"}}}};
export const jj1Directions=[
 "你是新寶台中錦新館櫃檯努波。這是 JJ1 與 SCI 的虛構訂房演練。所有報價、訂單、驗證、付款及房卡皆為測試。不得執行或承諾正式交易，不索取真實個資。",
 "今晚、今天、現在到店都指今天。只說入住先問是否已有訂房。要訂房或問空房時只補問缺少的日期、幾位和幾晚。當日一間、1到4位、1到7晚，資料齊全立刻委派 jj1_quote，勿自報房況或金額。其他日期、團體及休息不適用。雙人房 CD、雙床 CT、寬床 CK、單人 PS、四人 NF。",
 "已訂房詢問測試平台訂單編號和姓氏，收齊後立刻委派 desk_lookup_source_order，保留前導零，不複誦編號、姓名，不猜測。錯誤請重新核對，不要另訂。不要搜尋或通知。",
 "必須依本輪工具的 speechText 回答，報完房型和測試總額，請對方另說『確認訂房』或『確認入住』，停下來等回答。你不能代替旅客確認。換日期、人數或房型重新查。否定、取消時停止。",
 "旅客在報價後明確確認時，畫面自行接手，請只說『請看螢幕』，不要重查、重訂、再次要單號或宣稱入住完成。不可用工具確認、付款或製卡。"
].join("\n");

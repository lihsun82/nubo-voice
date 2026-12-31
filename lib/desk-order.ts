// Shared, non-secret code for the isolated JJ1 trial. No reservation data is retained here.
export type DeskOrderMode = "live" | "practice";
export type DeskFields = { sourceOrderNo: string; surname: string };
export type Outcome = "verified" | "review" | "unavailable" | "invalid" | "limited" | "expired";
export type DeskAnswer = { outcome: Outcome; via: "pms" | "practice" | "none"; asOf?:string };

const digits:Record<string,string> = {"零":"0","〇":"0","一":"1","幺":"1","二":"2","兩":"2","三":"3","四":"4","五":"5","六":"6","七":"7","八":"8","九":"9"};
export function deskFields(input:unknown):DeskFields|null {
  if (!input || typeof input!=="object" || Array.isArray(input) || !Object.hasOwn(input,"sourceOrderNo") || !Object.hasOwn(input,"surname")) return null;
  const x=input as Record<string,unknown>;
  if (Object.keys(x).length!==2 || typeof x.sourceOrderNo!=="string" || typeof x.surname!=="string" ||
      x.sourceOrderNo.length>100 || x.surname.length>100 || /[\p{Cc}\p{Cf}]/u.test(x.sourceOrderNo+x.surname)) return null;
  // Preserve zeroes, all letters and distinct separators. Do not guess a similar number.
  let ref=x.sourceOrderNo.trim().replace(/[０-９Ａ-Ｚａ-ｚ－]/gu, c=>String.fromCharCode(c.charCodeAt(0)-0xfee0));
  if (/^[0-9零〇一幺二兩三四五六七八九 　]+$/u.test(ref)) {
    ref=ref.replace(/[ 　]/gu,"").replace(/[零〇一幺二兩三四五六七八九]/gu,c=>digits[c]);
  }
  const surname=x.surname.normalize("NFC").trim();
  if (!/^[a-z0-9][a-z0-9._/-]{2,62}[a-z0-9]$/i.test(ref) ||
      !/^[\p{L}][\p{M}\p{L}]*(?:[ '’·・-][\p{L}][\p{M}\p{L}]*)*$/u.test(surname) ||
      surname.length>60) return null;
  return {sourceOrderNo:ref,surname};
}
export function practiceCode(fields:DeskFields){
  if(fields.sourceOrderNo==="00123456"&&fields.surname==="陳")return "surname";
  if(fields.surname!=="林")return "unmatched";
  switch(fields.sourceOrderNo){
    case "00123456":return "valid";
    case "00123457":return "cancelled";
    case "00123458":return "duplicate";
    case "00123459":return "checked";
    case "00123460":return "tomorrow";
    case "JX-5432":return "internal";
    default:return "unmatched";
  }
}

export function orderMessage(answer:DeskAnswer):string {
  const lead=answer.via==="practice" ? "演練結果（虛構訂單）" : "";
  switch(answer.outcome) {
    case "verified":return lead+"已核對訂單，請繼續在自助機驗證身分。";
    case "review":return lead+"目前無法核對，請確認平台訂單編號和姓氏，或請櫃檯協助。";
    case "invalid":return lead+"請提供完整的平台訂單編號和訂房人姓氏。";
    case "limited":return "查詢次數已達上限，請稍後再試或請櫃檯協助。";
    case "expired":return "測試資格已失效，請重新開啟測試連結。";
    default:return "目前無法連線核對訂單，請洽櫃檯協助。";
  }
}
export const deskOrderTool={
  type:"function",name:"desk_lookup_source_order",strict:false,
  description:"台中錦新館已訂房入住。只用本人本次提供的完整訂房平台訂單編號與訂房人姓氏。切勿猜測、代填、模糊比對或把 PIN 當作單號。",
  parameters:{type:"object",additionalProperties:false,required:["sourceOrderNo","surname"],
    properties:{sourceOrderNo:{type:"string",description:"完整平台訂單編號，保留前導零、字母與連字號。"},
      surname:{type:"string",description:"訂房人姓氏，勿傳全名、電話或證件。"}}}
};
export function deskOrderInstructions(live:boolean) {
  return `錦新館櫃檯查單測試。只核對訂單，不得執行或承諾入住、收款、製卡、通知、訂房或跳頁。
${live ? "使用當次 PMS 即時結果。只有 via=pms 且 outcome=verified 才能說已核對訂單。連線失敗時告知暫時無法核對，勿使用測試資料替代。" :
"目前只有虛構訂單演練。開始查單時要先說「這是演練，請只用測試資料」。回答結果也要先說是演練，不可宣稱查過真實 PMS。"}
旅客的訂房平台編號就是要核對的來源單號（通路單號），不接受館內主單號、房號、末幾碼或入住 PIN。只說要入住先問是否已訂房。確認已訂房就請提供訂房平台的完整訂單編號和訂房人姓氏，已提供其中一項只問另一項。不得索取 PIN、證件、全名或電話。未聽清楚請對方重說，不補零、不猜字、不從其他人或先前通話帶入。請勿重述單號與姓名。
兩項齊全即委派 desk_lookup_source_order(sourceOrderNo,surname)，每次更正後重新查詢。不可用空房、其他工具、前次回答或臆測代替。絕對不能將個資傳給搜尋工具。完全依本輪工具 speechText 翻成旅客語言回答。未核對時不可說查無訂單，不透露是哪個欄位不符。已核對也僅引導自助機驗證身分，不得宣稱已辦妥入住。`;
}

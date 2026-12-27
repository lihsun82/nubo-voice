import {cleanPhrase, withdrawn} from "./nubo-staff-intent.ts";

// Only finalized guest speech. Never place the transcript in a group message.
export function deskSalesIntent(raw:string) {
  const t=cleanPhrase(raw).replace(/[，。？、！,.!?\s]+/gu," ").trim();
  const s=t.replace(/ /g,"");
  if(!s || withdrawn(t) || /房號|房号|退房|房卡|房務|房务|已[經经]?有[訂订預预]|已[經经]?.{0,6}[訂订定](?:了|好|過|过)|[訂订]房(?:編號|编号|紀錄|记录|資料|確認信)|我的[訂订預预]|[查改]訂單|[訂订][單单]|退款|退[訂订]|取消|已付|不需通知|不要通知|already (?:booked|have)|my (?:reservation|booking)|予約済|予約してい|예약했|đã đặt/iu.test(t)) return;
  if(/停車|停车|車位|早餐|加床|延[遲迟]?退|延[長长]退房|洗衣|押金|[訂订]金|寵物|宠物|接送|parking|breakfast|deposit|late check.out/iu.test(t) && !/房[價价]|空房|還有房|room rate/iu.test(t))return;
  if(/房|[雙双單单]床|一晚|住宿|一夜|休息|鐘點|钟点/u.test(s) && /房[價价租]|[價价][格錢钱位碼]|多少|幾[塊多]|[費费][率用]|[收計计]費|怎麼算|怎么算|報價|便宜|折扣|優惠|幾錢/u.test(s) ||
     /^(?:請問|请问|我想|想|可以|請幫我|幫我|可以幫我)*(?:查詢|查询|查一下|詢問|问|問一下|詢)?(?:價格|价钱|价格|價錢|房價|報價|詢價|問價)(?:多少|嗎|吗|呢)?$/u.test(s) ||
     /room (?:price|rate|cost)|(?:how much|price|cost|rate).{0,30}(?:room|night|stay)|(?:room|night).{0,25}how much|宿泊料金|室料|部屋.{0,12}(?:料金|いくら)|객실.{0,10}(?:얼마|요금)|giá phòng/iu.test(t))return "price";
  if(/(?:怎麼|如何|怎么|想要?|我要|可以|能否|幫我|請問|订房|預約)(?:線上|現場|直接)?(?:[預预]?[訂订定]房|[預预][訂订]住宿)|[訂订]房(?:方式|流程|網頁|網站)|how (?:can i|to) (?:book|reserve)|book a room|予約方法|예약하고|đặt phòng/iu.test(t))return "booking";
  if(/空房|房型|房[況况]|(?:想問|詢問|想看|了解|看看).{0,8}房[間间]|有.{0,8}(?:床|人|空)的?房[間间]|房[間间]有(?:沒有|哪些|什麼)|剩[幾几]間|(?:還|还)?有(?:沒有|没有)?(?:剩|空|其他|什麼|什么|哪些|幾間|几间|[雙双單单四兩两二三]人|一[大張]床|兩[小張]床)?房(?!卡|號|号|客|務|务|東|租)|(?:查|看|詢問|問一下|問問|介紹)(?:一下)?房[間间]|(?:[雙双單单四兩两二三]人房|房[間间])(?:還有|有嗎|可以[看訂住]|能[訂住])|^(?:請問)?房[間间]$|room types?|rooms?.{0,15}availab|availab.{0,15}rooms?|any rooms?|vacanc(?:y|ies)|空室|空き部屋|部屋.{0,8}空い|빈방|phòng trống/iu.test(t))return "availability";
}

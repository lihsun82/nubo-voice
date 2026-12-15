// Shared fixed vocabulary. The client classifies guest speech before reporting.
export const topics = {
  food:"食 · 餐飲", clothing:"衣 · 穿搭購物", stay:"住 · 住宿",
  travel:"行 · 交通", learning:"育 · 知識", fun:"樂 · 娛樂",
  service:"房務與備品", control:"設備控制", issue:"異常與客訴", other:"其他需求",
} as const;
export type Topic = keyof typeof topics;
export type Measure = Topic | "pilotVoice" | "pilotButton" | "call" | "heard" | "offer" | "failedOffer" | "lookup" | "failedLookup"
  | "deskFace" | "deskButton" | "roomVoice" | "roomButton" | "deskQuiet" | "deskBlocked";
export type Origin = "desk" | "room" | "admin";
export type Daily = {
  date:string; updated?:number; key:string; room:string; role:Origin;
  counts:Partial<Record<Measure, number>>; hourly:number[];
};
export type DeviceSummary = {
  key:string; role:Origin; room:string; lastSeenAt:string; online:boolean; phase:string;
  brand:string; model:string; os:string; client:string; manual:boolean;
};
export type Archive = {from:string;to:string;calls:number;closed:number;places:number;music:number;lookups:number;lookupErrors:number;weather:number;info:number;orders:number;service:number};
export type Monthly = {month:string;counts:Daily["counts"]};
export type UsageSnapshot = {
  health:{revision:string;started:number;usedMB:number;limitMB:number;freeMB:number;backup:string;protected:boolean};
  months:Monthly[]; archive?:Archive; unchanged?:boolean;
  today:string; at:string; devices:DeviceSummary[]; days:Daily[]; rooms:string[];
};
export const phases: Record<string,string> = {
  idle:"待機", connecting:"接通中", speaking:"回覆中", listening:"通話中", thinking:"處理中", error:"語音異常",
};
export function taipeiTime(ms:number) {
  const local = new Date(ms + 8 * 3600000);
  return {date:local.toISOString().slice(0,10), hour:local.getUTCHours()};
}
const rules: [Topic,RegExp][] = [
  ["issue",/客訴|投訴|投诉|抱怨|故障|壞掉|坏了|異味|臭味|漏水|髒|蟑螂|不乾淨|沒(有)?熱水|水不熱|忽冷忽熱|不能用|無法使用|沒反應|不冷|太吵|很吵|噪音|維修|維護|broken|notworking|complain|noisy|dirty|nohotwater|故障|うるさい|고장/],
  ["control",/開燈|關燈|开灯|关灯|燈光|電燈|調亮|調暗|冷氣|空調|開電視|關電視|窗簾|googlehome|lights?(on|off)|turn(on|off).{0,8}light|aircondition|電気を|エアコン|불켜|불꺼/],
  ["service",/房務|房务|備品|打掃|清潔|整理房|清掃|换床|牙刷|牙膏|毛巾|浴巾|衛生紙|衛生用品|枕頭|棉被|拖鞋|礦泉水|瓶裝水|送水|吹風機|加床|客房服務|housekeep|towels?|toiletries|toothbrush|bottledwater|roomservice|タオル|수건|dọnphòng/],
  ["clothing",/衣服|服飾|穿搭|洗衣|烘衣|衣架|衣物|洗鞋|衣褲|褲子|鞋子|鞋店|購物|购物|逛街|百貨|laundry|clothes|clothing|shopping|shoes|洗濯|買い物|쇼핑|세탁|giặt/],
  ["travel",/停車|停车|計程車|出租車|叫車|叫车|車站|高鐵|公車|公交|客運|捷運|地鐵|火車|台鐵|機場|接駁|交通|班次|搭車|導航|路線|怎麼(走|去|到|搭)|怎麼從|uber|taxi|parking|station|airport|busstop|shuttle|metro|directions|howdoiget|駐車|タクシー|バス停|가는길|택시|주차|sânbay/],
  ["food",/餐廳|餐厅|美食|小吃|素食|吃素|吃的|好吃|想吃|吃飯|吃什麼|哪裡吃|宵夜|消夜|外送|飲料|喝的|咖啡|早餐|午餐|晚餐|早點|餐點|火鍋|牛肉麵|滷肉飯|珍奶|泡麵|便當|甜點|小籠包|夜市.{0,8}吃|restaurant|breakfast|coffee|food|dinner|lunch|toeat|vegan|vegetarian|食事|朝食|ラーメン|レストラン|맛집|식당|아침식사|nhàhàng|ănsáng/],
  ["fun",/播放|撥放|放歌|點歌|歌曲|音樂|音乐|換歌|下一首|換一首|暫停|放一首|影片|演唱會|電影|景點|好玩|旅遊|行程|遊樂|夜市|娛樂|酒吧|遊戲|笑話|youtube|spotify|music|song|karaoke|attraction|sightseeing|movie|concert|観光|音楽|音樂|노래|음악|nhạc/],
  ["stay",/入住|住宿|空房|有房|房價|房型|房間|房间|訂房|订房|訂單|預訂|幾點退|幾點可以住|房費|退房|延退|續住|住房|住一晚|休息|房卡|押金|寄放|行李|櫃檯|飯店|旅館|網路密碼|無線網路|wifi|checkin|checkout|reservation|luggage|booking|room(rate|price|type|s?available)|availability|hotel|チェック|宿泊|部屋|予約|체크인|체크아웃|객실|đặtphòng/],
  ["learning",/翻譯|翻译|英文|怎麼說|怎麼念|什麼意思|為什麼|是什麼|怎麼學|教我|知識|歷史|課程|學校|教育|科學|時事|新聞|解釋|translate|meaningof|whatdoes|explain|history|learn|news|翻訳|勉強|번역|뉴스|họctập/],
];
export function classifyQuestion(raw:string): Topic | null {
  const text = raw.slice(0,1600).normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu,"");
  if (!text || /^(?:(?:ha|hi|hey|哈|嗨|嘿|哈囉|你好)?nubo|嗨|哈囉|你好|您好|喂|有人嗎|嗯+|哦+|好[的啊喔]?|謝謝你?|感謝|不要了|再見|沒事了|掰掰|拜拜|停|安靜|退下|閉嘴|stop|ok(ay)?|bye(bye)?|hi|hello|thanks?|thankyou|おはよう(ございます)?|こんにちは|こんばんは|안녕하세요|ありがとう(ございます)?|감사합니다|cảmơn|[0-9]+)$/.test(text)) return null;
  return rules.find(([,re])=>re.test(text))?.[0] ?? "other";
}
export function totals(days:Daily[]) {
  const counts:Partial<Record<Measure,number>>={};
  const hourly=Array<number>(24).fill(0);
  for (const day of days) {
    for (const key of Object.keys(day.counts) as Measure[]) counts[key]=(counts[key]||0)+(day.counts[key]||0);
    day.hourly.forEach((n,i)=>{hourly[i]+=n});
  }
  return {counts,hourly,calls:counts.call||0,questions:hourly.reduce((a,b)=>a+b,0)};
}

import { classifyNuboArrivalIntent, isNuboArrivalCancellation } from "./nubo-arrival-intent.ts";

// Only names from this catalogue and explicit quantities go into automatic notices.
export const supplies = [
  ["浴巾", /浴巾|大毛巾|bath towels?|バスタオル|목욕수건|khăn tắm/iu],
  ["毛巾", /毛巾|面巾|小方巾|towels?|タオル|수건|khăn mặt/iu],
  ["牙刷", /牙刷|toothbrush(?:es)?|歯ブラシ|칫솔|bàn chải/iu],
  ["牙膏", /牙膏|toothpaste|歯磨き粉|치약|kem đánh răng/iu],
  [
    "礦泉水",
    /礦泉水|矿泉水|瓶裝水|瓶装水|飲用水|瓶水|送水|bottled water|bottles? of water|mineral water|ミネラルウォーター|생수|nước suối/iu,
  ],
  ["衛生紙", /衛生紙|卫生纸|面紙|捲筒紙|toilet paper|tissues?|トイレットペーパー|휴지|giấy vệ sinh/iu],
  ["拖鞋", /拖鞋|slippers?|スリッパ|슬리퍼|dép/iu],
  ["枕頭", /枕頭|枕头|pillow[s]?|枕|베개|gối/iu],
  ["棉被", /棉被|被子|毛毯|毯子|blankets?|duvets?|布団|이불|chăn/iu],
  ["洗髮精", /洗髮精|洗发水|shampoo|シャンプー|샴푸|dầu gội/iu],
  ["沐浴乳", /沐浴乳|沐浴露|body wash|shower gel|ボディソープ|바디워시|sữa tắm/iu],
  ["刮鬍刀", /刮鬍刀|刮胡刀|剃鬚刀|razors?|カミソリ|면도기/iu],
  ["浴帽", /浴帽|shower caps?|シャワーキャップ/iu],
  ["梳子", /梳子|髮梳|combs?|くし|빗/iu],
  ["吹風機", /吹風機|吹风机|hair ?dryer|ドライヤー|드라이기/iu],
  ["肥皂", /肥皂|香皂|soap|石けん|비누/iu],
  ["衣架", /衣架|hangers?|ハンガー|옷걸이/iu],
  ["充電器", /充電器|充电器|chargers?|충전기/iu],
  ["轉接頭", /轉接頭|转接头|adapt[eo]rs?|変換プラグ|어댑터/iu],
  ["棉花棒", /棉花棒|棉棒|cotton swabs?/iu],
  ["牙線", /牙線|牙线|dental floss/iu],
  ["牙具組", /牙具|刷牙組|牙膏牙刷組|dental kit/iu],
  [
    "備品",
    /備品|备品|盥洗用具|盥洗用品|洗漱用品|一次性用品|清潔組|旅行組|toiletries|amenities|アメニティ|어메니티|đồ vệ sinh/iu,
  ],
] as const;
export type Item = { name: string; amount?: number };
export type StaffNeed = {
  kind: "booking" | "checkin" | "amenity" | "assistance";
  items?: Item[];
  room?: string;
};
export const labels = {
  booking: "訂房需求",
  checkin: "辦理入住",
  amenity: "備品需求",
  assistance: "訂房／入住諮詢",
};
export function cleanPhrase(raw: string) {
  return raw
    .slice(0, 1600)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, "")
    .replace(/[’‘]/g, "'")
    .trim();
}
const stopped =
  /取消|不必|不需要|不要|不是要|不是想|沒有要|暫時不|不想|不打算|還沒要|不用|没有要|免了|先等等|算了|別送|不用了|不訂|不订|不住了|不買|不用送|別通知|別幫|打消|\b(?:cancel\w*|don't|do not|no need|never mind|not now|not looking|no thanks|no longer|without)\b|いりません|不要です|キャンセル|필요 없|취소|không cần|hủy/iu;
export function withdrawn(raw: string) {
  return stopped.test(raw) || isNuboArrivalCancellation(raw);
}
const info =
  /幾點|几点|什麼時候|什么时候|多少錢|多少钱|費用|費率|價格|價錢|時段|入住時間|入住时间|退房時間|要錢|收費|怎麼收|免費嗎|要帶|規定|政策|網站|教學|流程是|有提供|有賣|有卖|怎麼訂|如何訂|如何辦|怎麼辦|我想知道|我想了解|怎麼拿|入住須知|入住须知|需要什麼|需要什么|要準備|怎麼入住|怎麼check|how (?:can|do|to)|有什麼|有沒有提供|是否提供|可以買嗎|有嗎|在哪|怎麼用|有哪些|what time|how do|when (?:can|do|is)|how much|what is|where (?:are|is)|do you (?:have|provide)|is there a fee|check[ -]?in (?:time|policy)|何時|いくら|料金|몇 시|얼마|mấy giờ|bao nhiêu/iu;
const demand =
  /我要|我想|索取|申請|申领|我需要|缺少|用完了|沒有了|沒了|想預訂|預訂一|想預約|想要預訂|可以預訂|想要預約|我們來|我们来|要check|我來|我来|我們要|我們想|我們需要|想要|需要|想訂|要訂|想定|要定|想订|要订|要预订|想入住|要入住|請幫忙|要辦|想辦|想办|[請请](?:問能不能|問可不可以|問可以)?[給给幫帮送拿補补帶带提供]|[幫帮]我|麻煩|麻烦|給我|给我|可否|可以.{0,4}(?:給|拿|送|補|訂|入住|辦理)|送來|送到|再送|補送|拿來|多給|加一|幫忙|欲訂|欲住|欲辦|欲提|[我阮]欲|please|\b(?:need|want|bring|send|deliver|provide|get me|like to|like a|like some|can i|can we|can you|could i|could you|here to|extra)\b|ください|下さい|したい|お願い|欲しい|お願いします|주세|부탁|하고 싶|원해|tôi muốn|tôi cần|cho tôi|xin|vui lòng/iu;
export const amenityProblem =
  /客訴|投訴|抱怨|骯髒|髒|故障|壞掉|壞了|不能用|沒反應|無法使用|破損|發霉|很臭|不乾淨|失火|火災|送醫|危險|報警|失竊|緊急|受傷|broken|not working|dirty|complaint|emergency|故障|고장/iu;
const numberWords: Record<string, number> = {
  一: 1,
  二: 2,
  兩: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
};
function amountOf(before: string, after: string) {
  const match =
    before.match(
      /(?:^|[^\d])(\d{1,2}|[一二兩两三四五六七八九十]|one|two|three|four|five)\s*(?:條|条|份|個|个|支|組|组|瓶|包|雙|双|套|捲|卷|把|顆|床|件|塊|張|extra|more)?\s*$/iu,
    ) ??
    after.match(
      /^\s*(\d{1,2}|[一二兩两三四五六七八九十])\s*(?:條|条|份|個|个|支|組|组|瓶|包|雙|双|套|捲|卷|把|顆|床|件|塊|張|枚|本|つ|개|장)/u,
    );
  if (!match) return undefined;
  const n = numberWords[match[1]] || Number(match[1]);
  return n >= 1 && n <= 99 ? n : undefined;
}
export function supplyItems(text: string) {
  const items: Item[] = [];
  let rest = text;
  for (const [name, pattern] of supplies) {
    const m = pattern.exec(rest);
    if (!m || (name === "備品" && items.length)) continue;
    const amount = amountOf(rest.slice(0, m.index), rest.slice(m.index + m[0].length));
    items.push(amount ? { name, amount } : { name });
    rest = rest.replace(m[0], " ");
  }
  return items;
}
function spokenRoom(text: string) {
  const t = text.replace(/[零〇一二三四五六七八九]/gu, (v) => String(numberWords[v] || 0));
  return (
    t.match(/(?:房號|房号|房間|房间|送到|住在|room|客房)\s*([1-9]\d{2,3})(?!\d)/iu)?.[1] ||
    t.match(/(?:^|[^\d])([1-9]\d{2,3})\s*(?:號客房|号客房|號房|号房|房|号室|호실)/u)?.[1]
  );
}
export function staffNeeds(raw: string): StaffNeed[] {
  const text = cleanPhrase(raw);
  if (!text || withdrawn(text)) return [];
  const found: StaffNeed[] = [];
  const simple = text.replace(/[\s\p{P}]/gu, "");
  const checkin =
    /(?:[來来想要]|[辦办](?:理|一下)?|登[記记]|提早|提前|現在)入住|來報到|辦理報到|入住登[記记]|check[ -]?in|checking in|チェックイン|체크인|입실|nhận phòng|入住手續/iu.test(
      text,
    );
  const booking =
    /[訂订](?:今天|明天|今晚|明晚|後天|下週.{0,2})的?.{0,7}房|預約房間|預訂一晚|预订房间|[訂订定](?:一?[間间個个]|[一二三兩两\d]+[間间])?(?:[大小雙双單单寬宽四人床標準家庭豪華]{0,6})房|預訂住宿|訂住宿|訂酒店|訂一晚|預約住宿|[訂订定].{0,6}[一二兩两\d]晚|book(?:ing)?\s+(?:a |the |one |two )?(?:hotel )?room|reserve a room|make a (?:booking|reservation)|予約|예약|đặt phòng/iu.test(
      text,
    );
  const booked =
    /(?:有|已|我訂了|之前|訂好|查詢|查一下|查我的|查|核對|確認|更改|修改|查找|找不到).{0,5}(?:訂房|订房|預訂|預約)|訂好了|訂過房|訂了房|訂好(?:了)?房|訂房(?:確認|紀錄|記錄|編號|資料)|already (?:booked|have)|have a (?:booking|reservation)|my (?:booking|reservation)|予約済|予約してい|예약했|đã đặt/iu.test(
      text,
    );
  const ask =
    demand.test(text) ||
    /^(?:請問)?(?:可以|能不能|可不可以)(?:辦理)?(?:入住|checkin|訂房)嗎?$/iu.test(simple);
  const explicit =
    /^(?:我要|我想|想要|請|幫我|我要辦理)?(?:入住|報到|辦理入住|办理入住|checkin|checkingin|チェックイン|체크인|nhậnphòng)$/iu.test(
      simple,
    );
  const overnight = /^(?:請問)?(?:我|阮|咱|咱們)?(?:想欲|欲|要)(?:佇遮)?(?:歇暝|歇一暝|住一暝|睏一暝)/u.test(
    simple,
  );
  const planBooking =
    (booking || simple === "booking") &&
    !booked &&
    (ask || /^(?:[預预]?[訂订定]房|booking|bookaroom|reservearoom|予約|예약|đặtphòng)$/iu.test(simple));
  if (!info.test(text)) {
    // Preserve the existing arrival vocabulary outside the six kiosk languages.
    const international = classifyNuboArrivalIntent(text);
    const otherLocale =
      international &&
      !/[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) &&
      !/\b(?:check[ -]?in|checking in|book(?:ing)?|reserve|reservations?|stay)\b|nhận phòng|đặt phòng/iu.test(
        text,
      );
    if (
      explicit ||
      (checkin &&
        (ask ||
          booked ||
          /^(?:辦理入住|入住登記|辦入住|checkin|報到)(?:謝謝|麻煩了|please)?$/iu.test(simple)) &&
        (!planBooking || booked))
    )
      found.push({ kind: "checkin" });
    else if (planBooking || overnight || (!booked && ask && international === "lodging"))
      found.push({ kind: "booking" });
    else if (otherLocale && international && !booked)
      found.push({ kind: international === "checkin" ? "checkin" : "booking" });
  }
  const items = supplyItems(text);
  if (
    items.length &&
    !amenityProblem.test(text) &&
    !info.test(text) &&
    (ask ||
      items.some((i) => i.amount) ||
      supplies.some(([, re]) => re.exec(simple)?.[0] === simple) ||
      /^(?:備品|备品|毛巾|浴巾|牙刷|牙膏|礦泉水|衛生紙|拖鞋|枕頭|送水|toiletries|towels?)$/iu.test(simple))
  ) {
    found.push({ kind: "amenity", items, room: spokenRoom(text) });
  }
  return found;
}
export function isInformation(raw: string) {
  return info.test(cleanPhrase(raw));
}

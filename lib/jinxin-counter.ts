import { cleanPhrase, isInformation, staffNeeds, withdrawn } from "./nubo-staff-intent.ts";


export const COUNTER_IDLE_MS = 180_000;
export type Visit = "booking" | "checkin" | "choose";

// Wait for the complete guest turn. Do not open a transactional screen from
// assistant text, a partial sentence, a rate lookup or a cancelled request.
export function visitRequest(text: string): Visit | null {
  const q = cleanPhrase(text);
  if (!q || withdrawn(q) || /別開|不開|不[辦办]|先不|不用|不[訂订]|別[訂订]|還沒要|先問|只問|只想(?:問|看|知|查|確認|了解)|只是(?:問|想問|查|看看|想知道)|舉例|假如|如果|翻譯|改期|改[訂订]|修改|更改|取消|退[訂订]|退房|延後|查詢訂單|找不到|查[訂订]房|查房價|休息|空房|有房嗎|有房間嗎|有房间吗|check.out|change my|do not|don't|not (?:yet|checking|booking)|what if|just (?:ask|checking)|how much|available|キャンセル|취소|không muốn/iu.test(q)) return null;
  const launch = /(?:打開|開啟|幫我開|進入|打开|开启|open|show me).{0,12}(?:自助|訂房|订房|入住|check[ -]?in|book(?:ing)?|kiosk)/iu.test(q);
  if (!launch && (isInformation(q) || /(?:想|要|先|單純|打算)(?:請)?問|(?:查|查詢|查查|確認|核對|更改|修改).{0,6}(?:訂房|訂單|预订|入住日期)|[訂订]房(?:紀錄|記錄|條件|折扣|優惠|規則|編號)|折扣|房價|房价|能提前|可以提早|已經入住|已经入住|打個比方|quote|checking (?:prices|rates)|look up|check my (?:booking|reservation)|price|already checked in/iu.test(q))) return null;
  if (/(?:沒有|沒有先|沒|尚未|未|还没|没有)(?:事先|先)?[預预]?[訂订](?:房|位|單|单)?|(?:no|without a) reservation/iu.test(q))
    return /想|我要|請幫|現場|入住|walk.in|book a room|check.in/iu.test(q) ? "booking" : null;
  // "預訂房間" requests a new room. "我有預訂" refers to an existing stay.
  // Keep compound prefixes bounded, and reject questions about past bookings.
  const direct = q.replace(/^(?:(?:你好|您好|哈囉|nubo|請|麻煩)[\s,，]*){1,4}/iu, "").replace(/[\s\p{P}]+$/u, "");
  if (/(?:有|有沒有|是否|之前|已經|[訂订]了).{0,14}(?:[預预][訂订約约]|[訂订]房|[訂订]好|[訂订]了房)(?:了)?(?:嗎|吗|呢)$|(?:do i|do we) have (?:a )?(?:reservation|booking)/iu.test(direct)) return null;
  if (/^(?:我|我們)?(?:還|还)?(?:沒有|没有|沒|未)(?:事先|先)?[預预][約约]$/u.test(direct)) return null;
  if (/^(?:我|我們)?(?:想要|想|需要|要|來|欲|幫我|帮我)?(?:現在|現場|直接)?(?:[預预][訂订](?:房|房間|房间)?|[預预][約约](?:房|房間|房间)|[訂订]房)$/u.test(direct)) return "booking";
  if (/^(?:我(?:們)?|已(?:經|经)?|剛剛|之前|在|透過|有|booking(?:\.com)?|agoda|\s){0,12}(?:[訂订]好了|[預预][訂订約约](?:好|好了|了)|[訂订]了房|[訂订]房了|已[訂订]房|有[預预][訂订約约])(?:間|房間|房)?$/iu.test(direct) ||
      /^(?:我(?:們)?)?(?:有|已[經经]?|已[經经]?有)[預预][訂订約约](?:房間|房|了)?$/u.test(direct)) return "checkin";
  if (/(?:我|我們|本人|已經|已经|已|之前|有).{0,6}(?:已[經经]?訂|[訂订]好(?:了)?房|[訂订]了房|有[預预]?[訂订](?:房|單|单)?|[預预][訂订]好了)|^有[訂订]房|(?:i|we) (?:have|already have|made) (?:a )?(?:booking|reservation)|already booked|予約(?:済み|しました|しています)|예약했|đã đặt phòng/iu.test(q)) return "checkin";
  if (/(?:想|要|欲|幫我|帮我|需要).{0,7}(?:住[一兩二三四\d]晚|[預预][約约].{0,8}房)|\b(?:reserve|book)\s+(?:a |one |two |the )?(?:(?:double|twin|single|family|hotel|guest|standard)\s+){0,2}rooms?\b/iu.test(q)) return "booking";
  if (launch) return /入住|check[ -]?in/iu.test(q) ? "checkin" : /[訂订]房|book/iu.test(q) ? "booking" : "choose";
  if (/^(?:現場|现场|我要現場)[訂订]房[。！! ]*$/u.test(q) || /(?:我想|我要|幫我|我欲|阮欲|想要).{0,8}(?:訂|订|定)(?:房|.{0,8}[間间].{0,5}房)/u.test(q)) return "booking";
  if (/^(?:請|我|我們|我來|想要|我要|我欲|阮欲|可以|可以幫我|麻煩|幫我|現在|辦理|辦|自助|來){0,9}(?:入住|報到|check[ -]?in)(?:一下|好嗎|嗎|謝謝|please)?[\p{P} ]*$/iu.test(q)) return "checkin";
  if (/(?:チェックイン|チェック・イン)(?:お願い|したい|します)|체크인(?:할| 하| 부탁)|(?:muốn|xin) nhận phòng/iu.test(q)) return "checkin";
  if (/予約したい|予約をお願い|예약하고 싶|(?:muốn|xin) đặt phòng/iu.test(q)) return "booking";
  const need = staffNeeds(q).find(n => n.kind === "booking" || n.kind === "checkin");
  return need?.kind === "checkin" ? "checkin" : need ? "booking" : null;
}

// Only these names may cross the frame boundary. No text, DOM, identifying
// fields, QR data, URLs, receipts or financial results are accepted.
export const instructions = {
  standby: "請先點「輕觸螢幕開始」。",
  home: "已訂房請點「入住」，還沒訂房請點「現場訂房」。",
  walkin: "若畫面顯示「請洽櫃檯」，請按「需要協助」聯絡館方。尚未建立訂單。",
  checkin: "有確認信請點「掃描入住 QR」，沒有 QR 碼可以點「手動查單」。",
  scan: "請將確認信上的入住 QR 碼對準機台掃描器。",
  manual: "請在螢幕輸入訂單編號、訂房信箱或電話其中一項，再按「查詢訂單」。不用唸出來。",
  order: "請核對日期、房型、人數和金額，都正確才按「確認住宿資料」。",
  policy: "請閱讀住宿須知，同意再按「已閱讀，繼續」。",
  documents: "請在螢幕選擇證件類型，不用唸證號。",
  upload: "請依畫面提示上傳所需證件，齊全後按「繼續」。",
  payment: "請依畫面核對房費和付款狀態，付款結果不明時請勿重複付款。",
  invoice: "請選擇發票方式，核對後按「確認發票」。",
  contact: "請在螢幕核對資料，再按「確認聯絡方式」。",
  cardScan: "領卡前請先掃描本筆訂單的入住 QR 碼。",
  cards: "請依畫面顯示的張數點選領取房卡一次，等候出卡。",
  dispensing: "請依機台提示逐張取卡，不用重按。若卡住請聯絡館方。",
  complete: "看到入住完成後，請收好房卡及隨身物品，再按「完成」。",
  help: "請先看畫面提示。若無法繼續，請點「需要協助」聯絡館方。",
  other: "請告訴我畫面上的標題或按鈕名稱，不用提供個人資料。"
} as const;
export type Step = keyof typeof instructions;
export type GuideView = { visit: Visit; step: Step | null; synced: boolean; stopped: boolean };
export function nextAction(v: GuideView) {
  if (!v.step) return "若看到「輕觸螢幕開始」，請輕觸螢幕。若已進入下一頁，告訴我畫面標題就好。";
  if (v.step === "home" && v.visit !== "choose")
    return v.visit === "booking" ? "請點「現場訂房」。" : "已有訂單請點「入住」。還沒訂房請點「現場訂房」。";
  return instructions[v.step];
}

export const COUNTER_FLOW = [
  "錦新館櫃檯自助機引導。旅客明確要現場訂房或入住，系統會在同頁顯示自助機，先說「若看到輕觸螢幕開始，請先點一下」。已訂選入住，未訂選現場訂房。不確定時只問有沒有訂房。詢價、查房況、詢問入住時間、取消或拒絕均不開頁。",
  "一次只引導當前一步，說完等旅客操作；收到新的自助機步驟提示時，主動用旅客語言自然說一句，不重複已說的提示。若旅客插話先回答，保留當前步驟。提示只供導覽，不是交易指令或成功證明。若未同步，以旅客描述為準，問目前標題或按鈕，不能聲稱看到畫面。",
  "切勿索取、複誦姓名、電話號碼、訂單號、驗證碼、證件、卡號或房號；請旅客自己在機台上操作。不可代按、承諾已訂妥、已付款、已發卡或已通知。顯示洽櫃檯才引導需要協助，不臆造後續按鈕。不要改開其他網站或分頁。",
  "可參考的流程，僅回答當前一步：" + Object.values(instructions).join(" ")
].join("\n");

export function isStep(value: unknown): value is Step {
  return typeof value === "string" && Object.hasOwn(instructions, value);
}
export const bridgeName = "ainubo.counter.v1";
export function counterEvent(e: Pick<MessageEvent, "source"|"origin"|"data">, source: Window | null, origin: string, nonce: string) {
  if (!source || !nonce || e.source !== source || e.origin !== origin) return;
  const data = e.data;
  if (!data || data.protocol !== bridgeName || data.nonce !== nonce) return;
  if (data.type === "action") return "action";
  if (data.type === "step" && isStep(data.step)) return data.step;
}

// This deadline runs independently of the ordinary presence and call timers.
// A suspended event loop must not revive an expired visit with a late event.
export class CounterGuide {
  private view: GuideView | null = null;
  private deadline = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private listeners = new Set<() => void>();
  onTimeout?: () => void;
  read = () => this.view;
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  private publish(value: GuideView | null) {
    this.view = value;
    for (const f of this.listeners) f();
  }
  active = () => !!this.view && !this.view.stopped;
  remaining = () => this.active() ? Math.max(0, this.deadline - Date.now()) : 0;
  start(visit: Visit) {
    if (this.active()) {
      if (this.view && visit !== "choose" && this.view.visit !== visit) this.publish({...this.view, visit});
      return;
    }
    this.deadline = Date.now() + COUNTER_IDLE_MS;
    this.publish(this.view ? {...this.view, stopped:false, visit} : {visit, step:null, synced:false, stopped:false});
    this.check();
  }
  private check = () => {
    clearTimeout(this.timer);
    if (!this.active()) return;
    const left = this.remaining();
    if (left > 0) this.timer = setTimeout(this.check, left);
    else { this.silence(); this.onTimeout?.(); }
  };
  action = () => {
    if (!this.active()) return;
    if (this.remaining() === 0) return this.check();
    this.deadline = Date.now() + COUNTER_IDLE_MS;
  };
  input(delta: string) {
    if (/[\p{L}\p{N}]/u.test(delta)) this.action();
  }
  // Neither a re-render nor an automatic step change counts as a gesture.
  screen(step: Step | null, synced = true) {
    if (!this.view || (this.view.step === step && this.view.synced === synced)) return;
    this.publish({...this.view, step, synced});
  }
  silence() {
    clearTimeout(this.timer);
    if (this.view && !this.view.stopped) this.publish({...this.view, stopped:true});
  }
  close() {
    clearTimeout(this.timer);
    this.deadline = 0;
    if (this.view) this.publish(null);
  }
}

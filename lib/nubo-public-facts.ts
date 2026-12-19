// The kiosk and the room use the same guest-facing lookup policy.
// Dates are calculated at call creation, not build time or in the host timezone.
export function lookupPolicy(now = new Date()) {
  const day = new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
  return [
    "Delegation policy for public facts (all languages). Taiwan date "+day+" (Asia/Taipei).",
    "Delegate to the backend BEFORE answering any time-sensitive public question, including an office holder at a specified date, a short follow-up or a correction. Use research_now immediately. Wait for evidence. Never guess while waiting.",
    "凡會隨時間改變的公開資訊、首長、人事、選舉、活動、班次、營業時間、時事，第一次提問就先查。已提供的地名、職稱、年月沿用，台語、簡稱、只有名詞也算。日期在未來，仍須查是否已公告、當選或排定。選舉可能在前一年，不能推論尚未投票。",
    "例如「明年一月台中市長」「那明年一月呢」沿用同一職位，保留目標年月查對應任期、當選及就職日。這類公開查詢已提供台灣今日日期，直接查證，不必另問時間。只問必要缺項，不問是否要上網。查無資料不能推斷事件尚未發生。旅客糾正時重查，不附和、不編造漏查原因。若問剛才為何答錯，簡短承認未核實就作答。",
    "公開資料只傳必要搜尋詞，不傳旅客個資。查到先用旅客語言一句答重點，必要時補日期和來源。已完成的同一查詢不重覆播報。飯店資料、訂房、天氣、鄰近店家、房務、設備與其他專用功能仍走原流程。",
  ].join("\n");
}

const position = /市[長长]|[縣县][長长]|[總总][統统]|首相|[總总]理|部[長长]|局[長长]|首[長长]|董事[長长]|[執执]行[長长]|[總总]裁|主席|知事|大[統统]領|首席[執执]行官|대통령|시장님|[Cc]hủ tịch|\b(?:mayor|president|prime minister|governor|chairman|ceo)\b/iu;
export function needsPublicLookup(raw: string) {
  const q=raw.normalize("NFKC");
  return position.test(q) || /[選选][舉举]|[當当]選|[當当]选|[選选]完|投票結果|開票|[選选]情|接[任掌]|改[選选]|就[職职]|[發发]布日|[營营][業业][時时][間间]|休館日|展期|票價|末班|首班|時刻表|班次|賽果|賽事結果|[開开]放[時时][間间]|匯價|幣值|株価|為替|営業時間|選挙|당선|선거|bầu cử|tổng thống|\b(?:elections?|elected|opening hours|exchange rates?|last train|schedule|live scores?)\b/iu.test(q);
}

export const positionEvidence = "職務查證先找對應任期。以台灣今天為基準，核對選舉或任命公告、交接或就職日期及指定日期。指定未來年月時向前查最近一次相關選舉，優先引用選委會、市府、任命機關與可靠媒體。已公布當選且預計任期涵蓋該日，直接說按已公布結果預計由誰擔任並附生效日，勿只報現任。無法核實就坦白說明。只有肯定證據才能說尚未舉行。只用一至兩句，不必分析趨勢。";
export function positionQuestion(q:string) {
  return position.test(q) || /[選选][舉举]|[當当][選选]|開票|就職|election/i.test(q);
}

// Only build queries from recognized public names and date tokens. No raw
// transcript, guessed place, booking references or personal data in retries.
const localities = /(?:基隆|台北|新北|桃園|新竹|苗栗|台中|彰化|南投|雲林|嘉義|台南|高雄|屏東|宜蘭|花蓮|台東|澎湖|金門|連江)(?:[市縣])?的?(?:市長|縣長)/gu;
const national = /(?:台灣|中華民國|美國|日本|英國|韓國|南韓|法國|德國|加拿大|澳洲|越南|新加坡)的?(?:總統|首相|總理)/gu;
const month = "(?:1[0-2]|0?[1-9]|十[一二]?|[一二三四五六七八九])月(?:份)?";
const dateTerm = new RegExp("(?:(?:民國[0-9]{2,3}|(?:19|20)[0-9]{2}|[一二][〇零一二三四五六七八九]{3})年?|明年|今年|去年|後年|明年度|下個月|下月)(?:"+month+")?(?:[0-9]{1,2}[日號])?|"+month+"(?:[0-9]{1,2}[日號])?", "gu");
const scopeTerm = /(?:下一[屆任個]|下任|上屆|上任前|前任|新任|候任|現任|目前|現在|這馬|這陣|當選|選舉結果|選完|接任|就職)/u;
export type PublicOffice = { role:string; when:string; query:string };
export function publicOffice(raw:string, previous?:PublicOffice): PublicOffice|undefined {
  if (!raw || raw.length>180) return;
  const q=raw.normalize("NFKC").replace(/\s/g,"").replace(/臺/g,"台").replace(/台湾/g,"台灣")
    .replace(/县/g,"縣").replace(/长/g,"長").replace(/总统/g,"總統").replace(/谁/g,"誰").replace(/(?:接下來|再來|下一屆|下一個|新的)的?(?=.{0,5}市長)/g,"下一任")
    .replace(/(?:taichung(?:city)?(?:'s)?mayor|mayorofTaichung(?:city)?|台中市の市長)/gi,"台中市長")
    .replace(/(january|february|march|april|may|june|july|august|september|october|november|december)[,，]?((?:19|20)\d{2})/ig,
      (_,m:string,y:string)=>y+"年"+("jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(m.slice(0,3).toLowerCase())+1)+"月")
    .replace(/nextyear/ig,"明年").replace(/明年度/g,"明年");
  if (/翻譯|英[文語]|日[文語]|造句|怎麼說|為什麼|為何|上一題|不要查|不用查|別查|取消|先不要|不必查|不用了|不想查|算了|掛斷|掰掰|再見|隱私|房號|訂單|訂房|入住|備品|毛巾|開燈|關燈|放音樂|地址|電話|照片|演講|政策|選情|民調|候選人|副市長|代理|薪水|幾歲|年齡|幾票|得票|學歷|市長路|市長官邸|市長信箱|簡歷|履歷|translate|howdo|why|cancel|don't|donot|訳して|どこ/i.test(q)) return;
  const hits=[...(q.match(localities)??[]),...(q.match(national)??[])];
  if (hits.length>1) return;
  const periods=q.match(dateTerm)??[];
  if (periods.length>1 || /\d{7}|[0-9]{4}[-/.]\d|\d{1,2}月[一二三四五六七八九十]/.test(q)) return;
  const scope=q.match(scopeTerm)?.[0]??"";
  const date=periods[0]??"";
  let when=date || scope;
  let role=hits[0];
  if(!role) {
    if (!previous || !/^(?:那|所以|啊|請問|我說|我是問|那麼|換成|是|那個|那如果是|那就)?(?:明年|今年|去年|後年|下個月|下月|[〇零一二三四五六七八九十0-9年月日號份]|現在|這馬|現任|下一任|下任|新任|已經選完了|選舉已經選完了|選完了|確定嗎|你確定嗎|再查一次|再查一下)+(?:的|又是誰|是誰|誰|呢|咧|嗎|啊|了|[？?。，!！])*$/u.test(q))return;
    role=previous.role;
    if(!when && !/確定嗎|查一次|查一下/.test(q)) return;
    if(!when || scope==="選完") when=previous.when;
  } else {
    const rest=q.replace(role,"").replace(date,"").replace(/[\s，、。.,?？!！~～]/g,"")
       .replace(/請問一下|請問|請查詢|幫我查一下|幫我查|查一下|我想知道|你知道|你確定|你查無|查無|市長|誰|是|何人|哪一?位|什麼人|啥物?人|啥儂|佗一?位|叫什麼名字|這馬|這陣|現在|目前|現任|新任|下任|下一任|當選|候任|接任|擔任|選舉結果|選完了|人選|預計|會|當|在|任|做|的|嗎|呢|啊|咧|了|那|有|知影|敢|請|問|查|ですか|は|の|だれ|who(?:willbe|is|was)|the|in|of|as|from|for/giu,"");
    if(rest) return;
  }
  role=role.replace("市的市長","市長").replace("縣的縣長","縣長").replace("市市長","市長").replace("縣縣長","縣長").replace("的","");
  if(date && !date.includes("年") && /^(?:19|20)\d\d(?=\d|[一二三四五六七八九十])/.test(date)) when=date.slice(0,4)+"年"+date.slice(4);
  const period=when || "現任";
  return {role,when,query:period+"的"+role+"是誰？"};
}

export function officeQuery(question:string,office?:PublicOffice) {
  if(!office) return question;
  const continuation=publicOffice(question,office);
  if (continuation && !positionQuestion(question)) return continuation.query;
  if (!office.when) return question;
  const candidate=publicOffice(question);
  const same=candidate?.role===office.role;
  if(same && candidate && (!candidate.when||/^(?:現任|目前|現在|這馬|這陣)$/.test(candidate.when)) &&
      !/^(?:現任|目前|現在|這馬|這陣)$/.test(office.when)) return office.query;
  return question;
}

// Dated mandates cannot be supported by a current office profile alone.
// This is a relevance filter. It is not an independent audit of the cited pages.
export function datedOfficeEvidence(office:PublicOffice | undefined, text:string) {
  if (!office?.when || /^(現任|目前|現在|這馬|這陣)$/.test(office.when)) return true;
  const body=text.split(/\n\n|\n(?:來源|查證來源|參考來源)|https?:\/\//)[0];
  if (/無法(?:確認|核實|查證)|查無|找不到|沒有足夠|尚未(?:公布|公告|揭曉)|未有定論|not yet known|cannot verify/i.test(body)) return false;
  if (/(?:尚未|還沒|還未|未曾).{0,6}(?:舉行|舉辦|投票|選舉|選出|選完)|(?:選舉|投票).{0,6}(?:還沒|尚未|還未)/.test(body) &&
      !/(?:選委會|選舉委員會|官方|政府).{0,36}(?:公告|預定|訂於|訂定)|(?:公告|定於|訂於).{0,30}投票/.test(body)) return false;
  const dated=/(?:\d{3,4}\s*年|\d{4}[-./]\d{1,2}|\d{1,2}\s*月\s*\d{1,2}\s*日|\b(?:19|20)\d{2}\b|[一二][〇零一二三四五六七八九]{3}年)/u.test(body);
  const mandate=/當選|就職|就任|任期|出任|接任|接掌|上任|任命|卸任|交接|連任|在任|elected|took office|sworn in|term of office|inaugura|assume office|就任|任期/i.test(body);
  return dated && mandate;
}

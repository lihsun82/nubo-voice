"use client";
import { needsPublicLookup } from "./nubo-public-facts.ts";

const RESEARCH_TIMEOUT_MS = 10_000;
// Current-affairs searches may use a primary provider and one grounded fallback.
// This does not delay the initial voice acknowledgement; it only bounds the research tool turn.
const CURRENT_INFO_TIMEOUT_MS = 16_000;
const LOCAL_INFO_TIMEOUT_MS = 9_500;

function normalize(value: unknown) {
  return String(value ?? "")
    .trim()
    .replace(/[\s　]+/g, " ");
}

function chineseCharacterCount(value: string) {
  return (value.match(/[\u3400-\u9fff]/g) ?? []).length;
}

function hasExplicitResearchIntent(value: string) {
  return /(最新|查證|查一下|查詢|搜尋|研究|比較|來源|新聞|行情|市場|網路資料|資料來源|多來源|深入分析|整理一下|分析一下)/i.test(
    value,
  );
}

function hasLocalAreaInfoIntent(value: string) {
  return /(一中商圈|一中街|台中一中|錦新街|台中市北區|\byizhong\b|\byi[ -]?zhong\b|\btaichung north district\b)/i.test(value) &&
    !/(房價|競品行情|市場行情|天氣|氣溫|颱風)/i.test(value);
}

export function hasCurrentAffairsIntent(value: string) {
  const volatileTopic = /(颱風|台風|地震|停班停課|海嘯|豪雨|最新|最新消息|最近|目前|現在|當前|現況|現狀|今天|昨日|昨天|這幾天|本週|這週|近期|即時|剛剛|剛才|現任|新任|剛上任|上任|當選|就任|接任|候任|任命|人事異動|國內外|國際|全球|世界局勢|國際局勢|時勢|局勢|大事|正在發生|發生什麼事|有什麼變化|趨勢|走勢|走向|前景|新潮流|產業發展|市場發展|科技發展|技術發展|市場動態|產業動態|供應鏈|經濟|總體經濟|景氣|政治|選舉|政府|政策|文藝|藝文|展覽|演出|文化活動|科技時事|科技新聞|AI新聞|人工智慧新聞|新機|新品|發表會|流行|熱門|熱搜|股市|匯率|油價|金價|戰爭|衝突|外交|制裁|關稅|疫情|停班停課|半導體|能源|金融|醫療|零售|機器人|電動車|地緣政治|世界有啥代誌|有啥代誌|啥代誌)/i.test(value);
  const officeHolderQuestion = /(?:市長|縣長|總統|首長|部長|董事長|執行長).{0,12}(?:啥物?人|啥儂|佗一?位|哪一位|什麼人)|(?:啥物?人|啥儂|佗一?位|哪一位|什麼人).{0,12}(?:市長|縣長|總統|首長|部長|董事長)|(市長|縣長|總統|副總統|首相|總理|部長|局長|首長|董事長|執行長|總裁|CEO).{0,12}(是誰|誰是|哪位|姓名|誰當選|誰接任|誰上任|誰就任)|(誰是|哪位).{0,12}(市長|縣長|總統|副總統|首相|總理|部長|局長|首長|董事長|執行長|總裁|CEO)/i.test(value);
  const hokkienCurrent = /(這馬|這陣|今嘛|今仔日).{0,16}(世界|國際|台灣|臺灣|產業|市場|科技|經濟|政治|有啥|啥物|啥代誌)/i.test(value);
  const englishVolatile = /\b(today|tonight|this week|this month|this year|latest|newly elected|newly appointed|current|incumbent|recent|what.?s happening|what is happening|what.?s going on|world events|global affairs|global developments?|international affairs|international developments?|current events|news|politics|election|mayor|president|prime minister|governor|ceo|chairman|economy|economic|inflation|exchange rate|stock market|typhoon|earthquake|weather alert|art exhibition|concert|festival|opening hours|travel advisory|trend|trends|trending|outlook|industry developments|market outlook|geopolitic)\b/i.test(value);
  return needsPublicLookup(value) || volatileTopic || officeHolderQuestion || hokkienCurrent || englishVolatile;
}

export function shouldBlockVoiceResearch(questionValue: unknown) {
  const question = normalize(questionValue);
  const chineseCount = chineseCharacterCount(question);

  if (!question) {
    return {
      blocked: true,
      reason: "語音辨識內容是空白，請使用者再說一次。",
    };
  }

  if (
    question.length <= 24 &&
    chineseCount === 0 &&
    !hasExplicitResearchIntent(question) &&
    !hasCurrentAffairsIntent(question) &&
    !hasLocalAreaInfoIntent(question)
  ) {
    return {
      blocked: true,
      reason:
        `剛才語音可能辨識錯誤（${question}）。請直接用繁體中文請使用者重說一次，不要再次呼叫任何工具。`,
    };
  }

  if (
    question.length <= 8 &&
    chineseCount <= 2 &&
    !hasExplicitResearchIntent(question) &&
    !hasCurrentAffairsIntent(question) &&
    !hasLocalAreaInfoIntent(question)
  ) {
    return {
      blocked: true,
      reason:
        "剛才語音內容太短或不清楚。請直接請使用者重說一次，不要呼叫研究工具。",
    };
  }

  if (
    !hasExplicitResearchIntent(question) &&
    !hasCurrentAffairsIntent(question) &&
    !hasLocalAreaInfoIntent(question)
  ) {
    return {
      blocked: true,
      reason:
        "未能確認查詢主題。若是延續上文，補齊已提及的職務、地點及日期再查一次。不可推測未核實的動態資訊。",
    };
  }

  return { blocked: false, reason: "" };
}

async function runFastCurrentInfo(question: string, mode: "current" | "local" = "current") {
  const controller = new AbortController();
  const timer = window.setTimeout(
    () => controller.abort(),
    mode === "local" ? LOCAL_INFO_TIMEOUT_MS : CURRENT_INFO_TIMEOUT_MS,
  );

  try {
    const response = await fetch("/api/current-info", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, mode }),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      return {
        ok: false,
        fastCurrentInfo: true,
        timeout: response.status === 504 || payload.timeout === true,
        reason:
          payload.error ||
          "快速即時資料源目前沒有回傳可驗證內容，請不要猜測或使用舊資料作答。",
      };
    }

    return payload;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return {
        ok: false,
        timeout: true,
        fastCurrentInfo: true,
        reason:
          mode === "local"
            ? "一中商圈資料查詢逾時，請明確告知目前無法確認，不要猜測店家或路線。"
            : "即時情報查詢超過16秒，已停止等待。請明確告知目前無法核實，不要用舊資料猜測。",
      };
    }

    return {
      ok: false,
      fastCurrentInfo: true,
      reason:
        error instanceof Error
          ? error.message
          : "快速即時資料查詢失敗，請不要猜測。",
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function runVoiceResearchWithTimeout(
  questionValue: unknown,
  titleValue: unknown,
) {
  const question = normalize(questionValue);
  const guard = shouldBlockVoiceResearch(question);

  if (guard.blocked) {
    return {
      ok: false,
      skipped: true,
      fastGuard: true,
      reason: guard.reason,
    };
  }

  if (hasLocalAreaInfoIntent(question)) {
    return runFastCurrentInfo(question, "local");
  }

  // Current affairs, live events and trend questions use source-grounded search.
  if (hasCurrentAffairsIntent(question)) {
    return runFastCurrentInfo(question);
  }

  const controller = new AbortController();
  const timer = window.setTimeout(
    () => controller.abort(),
    RESEARCH_TIMEOUT_MS,
  );

  try {
    const response = await fetch("/api/research/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question,
        title: normalize(titleValue) || undefined,
      }),
      signal: controller.signal,
    });
    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.error ?? "研究工具執行失敗");
    }

    return payload;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return {
        ok: false,
        timeout: true,
        fastGuard: true,
        reason:
          "深入研究超過10秒，已停止等待。請先回答可確定內容；需要完整研究時再使用Agent交辦。",
      };
    }

    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

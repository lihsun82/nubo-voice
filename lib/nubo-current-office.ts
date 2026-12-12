// Classify identity questions only. A winner need not have taken office yet.
export function isTaichungIncumbent(question: string) {
  const q = question.replace(/[\s，。？！、,!?]/g, "").replace(/臺/g, "台");
  if (/當選|選舉|候選|候任|就職|就任|接任|上任|新任|下任|下一|上屆|前任|以前|歷任|曾經|過去|去年|明年|卸任|代理|副市長|第.{1,4}任|年|屆|前市長|elect|former|next|previous|\d{3}/i.test(q)) return false;
  if (/^(?:whois|who's|nameof)(?:the)?(?:latest|current|incumbent)?(?:mayorofTaichung|Taichung(?:'s)?mayor)(?:city)?$/i.test(q)) return true;
  const simple = q
    .replace(/^(?:請問一下|請問|請教|我想知道|請幫我查一下|幫我查|請查詢|你知道|我想問|那個)+/, "")
    .replace(/(?:這馬|這陣|今仔日|目前|現任|現在|最新|當前|現此時|今嘛)的?/g, "")
    .replace(/台中市?的?市長/g, "台中市長")
    .replace(/什麼人|啥物?人|啥儂|哪一?位|佗一?位|何人/g, "誰")
    .replace(/[呢啊啦嗎咧喔]$/, "");
  return /^(?:台中市長(?:(?:是|叫|叫做|敢是|係)?誰|姓名|的名字)?|誰(?:是|咧做|做|擔任)台中市長)$/.test(simple);
}

const origin = "https://www.taichung.gov.tw";
export async function readCityMayor(read: (url: string, timeoutMs: number) => Promise<string>) {
  // Follow the city's current navigation, never a previous office-holder's permalink.
  const index = await read(origin + "/9986/Nodelist", 1400);
  const path = index.match(/<a\b[^>]*\bhref=["'](\/(?:\d+\/)+post)["'][^>]*>\s*市長簡歷\s*<\/a>/i)?.[1];
  if (!path) throw new Error("directory");
  const url = origin + path;
  const page = await read(url, 1500);
  const name = page.match(/<title>\s*[臺台]中市政府全球資訊網-市長簡歷-([\u3400-\u9fff]{2,5})\s*<\/title>/i)?.[1];
  if (!name || !page.includes("<h2>" + name + "</h2>") || /待定|空缺|更新中|建置中|暫缺/.test(name)) {
    throw new Error("profile");
  }
  return { name, url };
}

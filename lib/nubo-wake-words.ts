import { pinyin } from "pinyin-pro";
import { dictionary } from "cmu-pronouncing-dictionary";

// Model alphabet mixes tone-marked Mandarin initials/finals with English ARPAbet.
// Offer a single selected phrase. "NUBO" alone must not match "嗨 NUBO".
const brand = ["n ǔ b ō", "n ú b ō", "n ǔ b ó", "n ǔ b ǎo", "N UW1 B OW0", "N UW1 B OW1", "N UW1 B OW2"];
const greetings: Record<string,string[]> = {
  "嗨":["h āi","h ái","HH AY1"], hi:["HH AY1","h āi","h ái"],
  "嘿":["h ēi","HH EY1"], hey:["HH EY1","h ēi"],
  ha:["h ā","h ǎ","HH AA1","h āi","HH AY1"], "哈":["h ā","HH AA1"],
};
export function roomWakeMatches(raw:string) {
  const input=raw.normalize("NFKC").trim().toLowerCase().replace(/[，。、,.!?！？·-]/gu," ");
  const parts=input.match(/[a-z']+|[\p{Script=Han}]+/gu);
  if (!parts || parts.join("")!==input.replace(/\s+/gu,"") || input.length>32) return [];
  let seq=[""];
  for(const part of parts) {
    let choices:string[];
    if (part==="nubo") choices=brand;
    else if (Object.hasOwn(greetings,part)) choices=greetings[part];
    else if (/^[a-z]/.test(part)) {
      if (!Object.hasOwn(dictionary,part)) return [];
      choices=[dictionary[part]];
    } else {
      const syllables=pinyin(part.replace(/[嗎吗]/g,"吗").replace(/妳/g,"你"),{type:"array",toneType:"symbol"});
      const phones=syllables.map((s,i)=>{
        if (/[嗎吗]/.test(part[i])) return "m a";
        return s.replace(/^(zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])(.+)$/u,"$1 $2");
      });
      choices=[phones.join(" ")];
    }
    if (seq.length * choices.length>64) return [];
    seq=seq.flatMap(prefix=>choices.map(choice=>(prefix+" "+choice).trim()));
  }
  return [...new Set(seq)].map(s=>s.split(" ")).filter(t=>t.length>=3);
}

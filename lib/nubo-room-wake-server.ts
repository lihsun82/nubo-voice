import { readFileSync } from "node:fs";
import { join } from "node:path";
import { roomWakeMatches } from "@/lib/nubo-wake-words";

const tokens = new Set(readFileSync(join(process.cwd(),"public/room-wake-v1/tokens.txt"),"utf8")
  .trim().split(/\r?\n/).map(line => line.split(" ")[0]));

export function supportedWakeMatches(phrase:string) {
  return roomWakeMatches(phrase).filter(row => row.every(phone => tokens.has(phone)));
}

// Preserve the selected greeting. Extra pronunciations apply only to the 201 pilot.
// Never accept bare "NUBO" for a longer greeting or broaden arbitrary custom names.
export function pilotWakeMatches(phrase:string) {
  const base = supportedWakeMatches(phrase);
  const word = phrase.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
  if (!base.length || !/^(?:(?:ok|hey|hi|ha|嗨|哈|嘿) ?)?nubo$/.test(word)) return base;
  const prefixes = new Set(base.map(row => row.slice(0,-4).join(" ")));
  if (/^ok /.test(word)) {
    prefixes.add("OW2 K EY1");
    prefixes.add("ōu k ēi");
  }
  const suffixes = ["n iǔ b ǎo", "n iú b ǎo", "n iú b ō", "n iǔ b ō", "n ū b ō",
    "n ù b ō", "N UW1 B AO1", "N Y UW1 B OW0"];
  // Keep the required OK greeting for the common second-tone "奴寶" pronunciation.
  if (/^ok /.test(word)) suffixes.push("n ú b ǎo");
  const all = new Set(base.map(row=>row.join(" ")));
  for (const prefix of prefixes) {
    for (const suffix of suffixes) {
      if (all.size >= 64) break;
      all.add((prefix+" "+suffix).trim());
    }
  }
  return [...all].map(row=>row.split(" ")).filter(row=>row.every(t=>tokens.has(t)));
}

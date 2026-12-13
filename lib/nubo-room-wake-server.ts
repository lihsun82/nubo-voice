import { readFileSync } from "node:fs";
import { join } from "node:path";
import { roomWakeMatches } from "@/lib/nubo-wake-words";

const tokens = new Set(readFileSync(join(process.cwd(),"public/room-wake-v1/tokens.txt"),"utf8")
  .trim().split(/\r?\n/).map(line => line.split(" ")[0]));

export function supportedWakeMatches(phrase:string) {
  return roomWakeMatches(phrase).filter(row => row.every(phone => tokens.has(phone)));
}

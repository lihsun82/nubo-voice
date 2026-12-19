import WebSocket from "ws";
import { deskSignals, type DeskSignal } from "./nubo-desk-turn.ts";
import { liveLanguageHint, liveLanguageTracker, liveLanguageContext } from "./nubo-live-language.ts";
import { randomUUID } from "node:crypto";
import type { LanguagePreference, NuboKioskLanguage } from "./nubo-spoken-language.ts";

type Menu = { owner: string; floor?:(key:DeskSignal,seq:number)=>boolean; choose: (value: LanguagePreference) => boolean };
const menus = new Map<string, Menu>();

// An opaque call handle is scoped to the authenticated device and removed on close.
export function setLiveLanguage(handle: string, owner: string, choice: LanguagePreference) {
  const menu = menus.get(handle);
  return menu?.owner === owner && menu.choose(choice);
}

// Ordered control messages for an authenticated, paired front desk. The
// application chooses the exact instruction, no transcript is interpolated.
export function setDeskFloor(handle:string, owner:string, key:unknown, seq:unknown) {
  const menu=menus.get(handle);
  if (!menu || menu.owner!==owner || typeof key!=="string" || !Object.hasOwn(deskSignals,key) ||
      typeof seq!=="number" || !Number.isSafeInteger(seq) || seq<=0 || seq>2048) return false;
  return !!menu.floor?.(key as DeskSignal,seq);
}

export function attachLiveLanguage(id: unknown, key: string, connect = (url: string, options: WebSocket.ClientOptions) =>
  new WebSocket(url, options), owner = "", initial?: NuboKioskLanguage, desk=false) {
  if (typeof id !== "string" || !id || id.length > 512) return;
  try {
    const socket = connect("wss://api.openai.com/v1/live/sessions/" + encodeURIComponent(id) + "/attach", {
      headers: { Authorization: "Bearer " + key }, handshakeTimeout: 6000, perMessageDeflate: false,
    });
    const handle = randomUUID();
    let count = 0;
    const auto = initial && owner ? liveLanguageTracker(initial) : undefined;
    let cues = 0, disabled = false;

    let last=0, pending:DeskSignal|undefined;
    const direct=(mode:DeskSignal)=>{
      if(socket.readyState!==WebSocket.OPEN) return false;
      try {
        socket.send(JSON.stringify({type:"session.instructions.append",delegation_id:null,
          event_id:"desk_floor_"+last,content:deskSignals[mode]}));
        return true;
      } catch {return false;}
    };
    if(desk) socket.once("open",()=>{
      if(pending)direct(pending);
      pending=undefined;
    });
    if (owner) menus.set(handle, { owner,
      floor:desk ? (mode,seq)=>{
        if (seq<=last || socket.readyState>WebSocket.OPEN) return false;
        last=seq;
        if(socket.readyState===WebSocket.OPEN) return direct(mode);
        pending=mode;
        return true;
      } : undefined,
      choose: choice => {
      if (socket.readyState !== WebSocket.OPEN || count >= 64) return false;
      const content = choice === "auto" ? "Resume following the guest's spoken language. No extra reply."
        : choice === "nan" ? "Guest selected Taiwanese Hokkien (台語). Use natural Tâi-gí even for Mandarin-looking captions until another language is requested or clearly spoken in a different language. Do not start a reply."
        : "Cancel manual Taiwanese preference. " + liveLanguageHint(choice);
      try {
        socket.send(JSON.stringify({ type: "session.instructions.append", delegation_id: null,
          event_id: "language_" + ++count, content }));
        auto?.select(choice);
        return true;
      } catch { return false; }
    } });
    const limit = setTimeout(() => socket.terminate(), 60 * 60 * 1000);
    limit.unref();
    socket.once("close", () => { clearTimeout(limit); menus.delete(handle); });
    socket.on("error", () => {
      console.warn("[web-voice] language connection unavailable");
      socket.terminate();
    });
    socket.on("message", (raw, binary) => {
      if (binary || !Buffer.isBuffer(raw)) return;
      // No audio processing, transcript logging, external lookup or replay.
      const observe = auto && !disabled && cues < 64 && raw.length < 8192 &&
        (raw.includes("session.input_transcript.delta") || raw.includes("session.output_transcript.delta"));
      if (!observe && !raw.includes("session.closed") &&
          !raw.includes("session.error") && !raw.includes("language_")) return;
      try {
        const event = JSON.parse(raw.toString());
        if (event.type === "session.closed" || event.type === "session.error") socket.close();
        else if (observe && auto && event.type === "session.output_transcript.delta") auto.output(event.end_ms);
        else if (observe && auto && event.type === "session.input_transcript.delta" &&
            typeof event.delta === "string" && socket.readyState === WebSocket.OPEN) {
          const lang = auto.input(event.delta, event.start_ms, event.end_ms, event.event_id);
          if (lang) {
            socket.send(JSON.stringify({type:"session.thinking.append", delegation_id:null,
              event_id:"language_cue_"+ ++cues, content:liveLanguageContext(lang)}));
          }
        }
        else if (event.type === "error" && event.error?.client_event_id?.startsWith("language_cue_")) {
          disabled = true;
          console.warn("[web-voice] automatic language cue rejected");
        }
        else if (event.type === "error" && event.error?.client_event_id?.startsWith("language_")) {
          console.warn("[web-voice] language hint rejected");
        }
      } catch { /* Optional steering must never break primary audio. */ }
    });
    return handle;
  } catch { console.warn("[web-voice] language connection not started"); }
}

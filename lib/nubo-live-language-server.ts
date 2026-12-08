import WebSocket from "ws";
import { liveLanguageHint, liveReplyLanguage } from "./nubo-live-language.ts";
import { randomUUID } from "node:crypto";
import { requestedLanguage, type LanguagePreference } from "./nubo-spoken-language.ts";

type Menu = { owner: string; choose: (value: LanguagePreference) => boolean };
const menus = new Map<string, Menu>();

// An opaque call handle is scoped to the authenticated device and removed on close.
export function setLiveLanguage(handle: string, owner: string, choice: LanguagePreference) {
  const menu = menus.get(handle);
  return menu?.owner === owner && menu.choose(choice);
}

// Per-call state only. Never send raw transcript text as developer instructions.
// A change in the assistant's own language must never choose the guest language.
export function trackLiveLanguage(send: (message: string) => void, initial: LanguagePreference = "auto") {
  let manualTaiwanese = initial === "nan";
  let words = "";
  let previousEnd = -Infinity;
  let previousLanguage = "";
  let count = 0;
  const seen = new Set<string>();
  function append(content: string) {
    if (count >= 64) return false;
    send(JSON.stringify({ type: "session.instructions.append", delegation_id: null,
      event_id: "language_" + ++count, content }));
    return true;
  }
  const track = (event: { type: string; delta?: string; event_id?: string; start_ms?: number; end_ms?: number }) => {
    if (event.type !== "session.input_transcript.delta" && event.type !== "session.output_transcript.delta") return;
    if (event.event_id) {
      if (seen.has(event.event_id)) return;
      seen.add(event.event_id);
      if (seen.size > 128) seen.delete(seen.values().next().value!);
    }
    if (event.type === "session.output_transcript.delta") { words = ""; return; }
    if (typeof event.delta !== "string" || !event.delta.trim() && !words) return;
    const start = event.start_ms ?? Date.now();
    if (start - previousEnd > 1200) words = "";
    previousEnd = event.end_ms ?? start;
    words = (words + event.delta).slice(-512);
    const reply = liveReplyLanguage(words);
    if (!reply || reply === previousLanguage || count >= 64) return;
    if (manualTaiwanese && reply === "zh" && !requestedLanguage(words.normalize("NFKC").trim().toLowerCase())) return;
    if (reply !== "nan") manualTaiwanese = false;
    previousLanguage = reply;
    append(liveLanguageHint(reply));
  };
  track.choose = (choice: LanguagePreference) => {
    if (count >= 64) return false;
    manualTaiwanese = choice === "nan";
    words = "";
    previousLanguage = choice === "auto" ? "" : choice;
    return append(choice === "auto" ? "Resume following the guest's spoken language. No extra reply."
      : choice === "nan" ? "Guest selected Taiwanese Hokkien (台語). Use natural Tâi-gí even for Mandarin-looking captions until another language is requested or clearly spoken in a different language. Do not start a reply."
      : "Cancel manual Taiwanese preference. " + liveLanguageHint(choice));
  };
  return track;
}

// Only the server can append instructions. Do not grant this capability to a
// guest browser. No extra Live session, speech request or delay on the SDP path.
export function attachLiveLanguage(id: unknown, key: string, connect = (url: string, options: WebSocket.ClientOptions) =>
  new WebSocket(url, options), owner = "", initial: LanguagePreference = "auto") {
  if (typeof id !== "string" || !id || id.length > 512) return;
  try {
    const socket = connect("wss://api.openai.com/v1/live/sessions/" + encodeURIComponent(id) + "/attach", {
      headers: { Authorization: "Bearer " + key }, handshakeTimeout: 6000, perMessageDeflate: false,
    });
    const track = trackLiveLanguage(message => {
      if (socket.readyState === WebSocket.OPEN) socket.send(message);
    }, initial);
    const handle = randomUUID();
    if (owner) menus.set(handle, { owner, choose: choice => {
      if (socket.readyState !== WebSocket.OPEN) return false;
      try { return track.choose(choice); } catch { return false; }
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
      // Reflected audio and tool payloads are discarded, never logged or stored.
      if (!raw.includes("transcript.delta") && !raw.includes("session.closed") &&
          !raw.includes("session.error") && !raw.includes("language_")) return;
      try {
        const event = JSON.parse(raw.toString());
        if (event.type === "session.closed" || event.type === "session.error") socket.close();
        else if (event.type === "error" && event.error?.client_event_id?.startsWith("language_")) {
          console.warn("[web-voice] language hint rejected");
        } else track(event);
      } catch { /* Optional steering must never break primary audio. */ }
    });
    return handle;
  } catch { console.warn("[web-voice] language connection not started"); }
}

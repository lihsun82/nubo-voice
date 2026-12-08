import WebSocket from "ws";
import { liveLanguageHint } from "./nubo-live-language.ts";
import { randomUUID } from "node:crypto";
import type { LanguagePreference } from "./nubo-spoken-language.ts";

type Menu = { owner: string; choose: (value: LanguagePreference) => boolean };
const menus = new Map<string, Menu>();

// An opaque call handle is scoped to the authenticated device and removed on close.
export function setLiveLanguage(handle: string, owner: string, choice: LanguagePreference) {
  const menu = menus.get(handle);
  return menu?.owner === owner && menu.choose(choice);
}

// Automatic speech following is set ONCE in the session prompt. Captions can
// arrive after speech has begun. Appending instructions on those events can
// interrupt the first syllable. Reserve this socket for explicit menu choices.
export function attachLiveLanguage(id: unknown, key: string, connect = (url: string, options: WebSocket.ClientOptions) =>
  new WebSocket(url, options), owner = "") {
  if (typeof id !== "string" || !id || id.length > 512) return;
  try {
    const socket = connect("wss://api.openai.com/v1/live/sessions/" + encodeURIComponent(id) + "/attach", {
      headers: { Authorization: "Bearer " + key }, handshakeTimeout: 6000, perMessageDeflate: false,
    });
    const handle = randomUUID();
    let count = 0;
    if (owner) menus.set(handle, { owner, choose: choice => {
      if (socket.readyState !== WebSocket.OPEN || count >= 64) return false;
      const content = choice === "auto" ? "Resume following the guest's spoken language. No extra reply."
        : choice === "nan" ? "Guest selected Taiwanese Hokkien (台語). Use natural Tâi-gí even for Mandarin-looking captions until another language is requested or clearly spoken in a different language. Do not start a reply."
        : "Cancel manual Taiwanese preference. " + liveLanguageHint(choice);
      try {
        socket.send(JSON.stringify({ type: "session.instructions.append", delegation_id: null,
          event_id: "language_" + ++count, content }));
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
      // Discard audio, transcripts and tool payloads without retaining them.
      if (!raw.includes("session.closed") &&
          !raw.includes("session.error") && !raw.includes("language_")) return;
      try {
        const event = JSON.parse(raw.toString());
        if (event.type === "session.closed" || event.type === "session.error") socket.close();
        else if (event.type === "error" && event.error?.client_event_id?.startsWith("language_")) {
          console.warn("[web-voice] language hint rejected");
        }
      } catch { /* Optional steering must never break primary audio. */ }
    });
    return handle;
  } catch { console.warn("[web-voice] language connection not started"); }
}

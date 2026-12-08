import WebSocket from "ws";
import { liveLanguageHint, liveReplyLanguage } from "./nubo-live-language.ts";

// Per-call state only. Never send raw transcript text as developer instructions.
// A change in the assistant's own language must never choose the guest language.
export function trackLiveLanguage(send: (message: string) => void) {
  let words = "";
  let previousEnd = -Infinity;
  let previousLanguage = "";
  let count = 0;
  const seen = new Set<string>();
  return (event: { type: string; delta?: string; event_id?: string; start_ms?: number; end_ms?: number }) => {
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
    previousLanguage = reply;
    send(JSON.stringify({ type: "session.instructions.append", delegation_id: null,
      event_id: "language_" + ++count, content: liveLanguageHint(reply) }));
  };
}

// Only the server can append instructions. Do not grant this capability to a
// guest browser. No extra Live session, speech request or delay on the SDP path.
export function attachLiveLanguage(id: unknown, key: string, connect = (url: string, options: WebSocket.ClientOptions) =>
  new WebSocket(url, options)) {
  if (typeof id !== "string" || !id || id.length > 512) return;
  try {
    const socket = connect("wss://api.openai.com/v1/live/sessions/" + encodeURIComponent(id) + "/attach", {
      headers: { Authorization: "Bearer " + key }, handshakeTimeout: 6000, perMessageDeflate: false,
    });
    const track = trackLiveLanguage(message => {
      if (socket.readyState === WebSocket.OPEN) socket.send(message);
    });
    const limit = setTimeout(() => socket.terminate(), 60 * 60 * 1000);
    limit.unref();
    socket.once("close", () => clearTimeout(limit));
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
  } catch { console.warn("[web-voice] language connection not started"); }
}

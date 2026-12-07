// Only fixed failure stages may leave a guest tablet. Never forward an
// exception, provider payload, transcript, device ID or room label.
export const ROOM_VOICE_FAILURES = [
  "mic", "offer", "answer", "rtc_timeout", "rtc_failed", "channel_closed",
  "voice_mismatch", "tools_rejected", "greeting_rejected", "greeting_timeout",
  "playback_blocked", "session_error", "reply_failed",
] as const;
export type RoomVoiceFailure = typeof ROOM_VOICE_FAILURES[number];

export function reportRoomVoiceFailure(stage: RoomVoiceFailure) {
  void fetch("/api/guest/voice-status", {
    method: "POST", credentials: "same-origin", cache: "no-store",
    referrerPolicy: "no-referrer", headers: { "X-Nubo-Voice-Stage": stage },
  }).catch(() => undefined);
}

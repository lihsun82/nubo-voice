import type { NuboKioskLanguage } from "./nubo-kiosk-language";
import { idleSeconds, monitorLiveIdle } from "./nubo-live-activity.ts";

function gatherIce(peer: RTCPeerConnection, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => finish(false), 10_000);
    const changed = () => { if (peer.iceGatheringState === "complete") finish(true); };
    const cancel = () => finish(false);
    function finish(ok: boolean) {
      clearTimeout(timeout);
      peer.removeEventListener("icegatheringstatechange", changed);
      signal.removeEventListener("abort", cancel);
      if (ok) resolve();
      else reject(new Error("ICE unavailable"));
    }
    peer.addEventListener("icegatheringstatechange", changed);
    signal.addEventListener("abort", cancel);
    if (signal.aborted) cancel();
    else changed();
  });
}


type LiveCall = {
  player: HTMLAudioElement;
  room: string | null;
  language: NuboKioskLanguage;
  connected: () => void;
  finished: (error?: string, offerBackup?: boolean, idleAfter?: number) => void;
  notice: (message: string) => void;
  caption: (speaker: "guest" | "assistant", delta: string) => void;
  execute: (name: string, args: Record<string, unknown>, id: string) => Promise<unknown>;
  browsing: () => boolean;
  blocked: () => void;
};

export function startLiveCall(call: LiveCall) {
  const { player, room, language } = call;
  const abort = new AbortController();
  let peer: RTCPeerConnection | undefined;
  let channel: RTCDataChannel | undefined;
  let microphone: MediaStream | undefined;
  let ready = false;
  let ended = false;
  let closing = false;
  let timer: number | undefined;
  let disconnect: number | undefined;
  let activity: ReturnType<typeof monitorLiveIdle> | undefined;
  let idleAfter: number | undefined;
  let responseStarted: number | undefined;
  let inFlight = 0;
  const completed = new Set<string>();
  const connectionError = "語音連線中斷，請重新撥打。";

  function silence() {
    microphone?.getTracks().forEach(track => track.stop());
    player.pause();
    player.srcObject = null;
  }

  function finish(error?: string, offerBackup = false) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    clearTimeout(disconnect);
    activity?.dispose();
    abort.abort();
    silence();
    channel?.close();
    peer?.close();
    call.finished(error, offerBackup, idleAfter);
  }

  function send(event: object) {
    if (channel?.readyState !== "open" || ended) return false;
    try {
      channel.send(JSON.stringify(event));
      return true;
    } catch { return false; }
  }

  function stop() {
    if (ended || closing) return;
    if (!ready || channel?.readyState !== "open") return finish();
    closing = true;
    activity?.dispose();
    clearTimeout(disconnect);
    silence();
    clearTimeout(timer);
    timer = window.setTimeout(() => finish(), 3500);
    if (!send({ type: "session.close" })) finish();
  }

  // Only final function items carry complete arguments. The server disables
  // parallel tool calls. Duplicate/late data must never dispatch a second task.
  async function dispatch(item: { name: string; call_id: string; arguments: string }) {
    const id = item.call_id;
    if (!id || typeof id !== "string" || completed.has(id) || !ready || ended || closing) return;
    completed.add(id);
    inFlight++;
    let output = '{"ok":false,"error":"tool_unavailable"}';
    try {
      const args = JSON.parse(item.arguments);
      if (args && typeof args === "object" && !Array.isArray(args)) {
        const result = await call.execute(item.name, args, id);
        if (result !== undefined) output = JSON.stringify(result);
      }
    } catch { /* Keep private tool errors out of the call. */ }
    finally { inFlight--; activity?.note(); }
    if (ended || closing) return;
    const accepted = send({ type: "response.item.create", item: { type: "function_call_output", call_id: id, output } });
    if (!accepted || !send({ type: "response.create" })) finish(connectionError, true);
  }

  async function connect() {
    if (ended) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
      return finish("請更新瀏覽器或 X1 的 Android System WebView 後重試。", true);
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true }, video: false,
    });
    if (ended) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    microphone = stream;
    timer = window.setTimeout(() => finish("語音連線逾時，請再試一次。", true), 30_000);
    const pc = new RTCPeerConnection();
    peer = pc;
    pc.ontrack = event => {
      if (ended || closing) return;
      player.srcObject = new MediaStream([event.track]);
      void player.play().catch(() => { if (!ended && !closing) call.blocked(); });
    };
    pc.onconnectionstatechange = () => {
      if (ended || closing) return;
      if (pc.connectionState === "disconnected") {
        // A Wi-Fi handover is recoverable. Keep this peer while it recovers;
        // do not create a second, billable session or replay guest requests.
        if (disconnect === undefined) {
          disconnect = window.setTimeout(() => {
            if (!ended && !closing && pc.connectionState === "disconnected") finish(connectionError, true);
          }, idleSeconds() * 1000);
        }
        return;
      }
      if (disconnect !== undefined && pc.connectionState === "connected") activity?.note();
      clearTimeout(disconnect);
      disconnect = undefined;
      if (["failed", "closed"].includes(pc.connectionState)) finish(connectionError, true);
    };
    for (const track of stream.getAudioTracks()) {
      track.onended = () => finish("麥克風已中斷。");
      pc.addTrack(track, stream);
    }
    channel = pc.createDataChannel("oai-events");
    channel.onclose = () => closing ? finish() : finish(connectionError, true);
    channel.onerror = () => closing ? finish() : finish(connectionError, true);
    channel.onmessage = ({ data }) => {
      if (ended) return;
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (event?.type === "session.closed") {
        if (closing) return finish();
        return finish(event.reason === "expired"
          ? "這通語音已到服務時限，請重新撥打。"
          : "語音服務已結束連線，請重新撥打。");
      }
      if (closing) return;
      if (event?.type === "session.started" && !ready) {
        ready = true;
        clearTimeout(timer);
        activity = monitorLiveIdle({
          peer: pc, microphone: stream, player,
          busy: () => inFlight > 0 || call.browsing() || disconnect !== undefined ||
            (responseStarted !== undefined && performance.now() - responseStarted < 60_000),
          onIdle(seconds) {
            if (ended || closing) return;
            idleAfter = seconds;
            stop();
          },
        });
        call.connected();
      } else if (event?.type === "session.error" || (event?.type === "error" && !ready)) {
        finish("語音服務暫時無法使用。", true);
      } else if (event?.type === "error") {
        // A rejected command does not necessarily end a Live session.
        responseStarted = undefined;
        call.notice("未能完成這項請求，您可以繼續說話。");
      } else if (ready && (event?.type === "session.input_transcript.delta" ||
                   event?.type === "session.output_transcript.delta") && typeof event.delta === "string" && event.delta) {
        activity?.note();
        call.caption(event.type === "session.input_transcript.delta" ? "guest" : "assistant", event.delta);
      } else if (ready && event?.type === "response.event") {
        const inner = event.event;
        if (inner?.type === "response.created" || inner?.type === "response.in_progress") {
          responseStarted = performance.now();
        } else if (["response.completed", "response.incomplete", "response.failed", "response.cancelled"].includes(inner?.type)) {
          responseStarted = undefined;
          activity?.note();
        }
        if (inner?.type === "response.output_item.done" && inner.item?.type === "function_call") {
          void dispatch(inner.item);
        } else if (inner?.type === "response.failed") {
          call.notice("這次查詢未完成，您可以繼續說話或聯絡櫃檯。");
        }
      }
    };
    await pc.setLocalDescription(await pc.createOffer());
    await gatherIce(pc, abort.signal);
    if (ended) return;
    const response = await fetch("/api/web-voice", {
      method: "POST", cache: "no-store", redirect: "error", signal: abort.signal,
      headers: { "Content-Type": "application/json", "X-Nubo-Web-App": "1",
        ...(room ? { "X-Nubo-Voice-Room": room } : {}) },
      body: JSON.stringify({ sdp: pc.localDescription?.sdp, language }),
    });
    if (!response.ok) {
      if ([401, 403].includes(response.status)) return finish("請重新登入或確認客房配對。");
      if (response.status === 409) return finish("語音設定已變更，請重新整理。", true);
      return finish("語音服務暫時無法連線。", true);
    }
    const sdp = await response.text();
    if (!ended) await pc.setRemoteDescription({ type: "answer", sdp });
  }

  void Promise.resolve().then(connect).catch(error => {
    if (ended) return;
    if (error?.name === "NotAllowedError") finish("NuboNative" in window
      ? "請在 Android 設定中允許 X1 使用麥克風後重試。"
      : "請在瀏覽器允許使用麥克風後重試。");
    else if (!microphone) finish("無法啟用麥克風，請確認裝置可用。");
    else finish(connectionError, true);
  });
  return stop;
}

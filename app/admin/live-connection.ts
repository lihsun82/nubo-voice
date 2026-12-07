import type { LiveSettings } from "./live-preview";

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

// This preview deliberately has no access to the guest microphone pipeline,
// transcripts, staff notifications, or device tools.
export function startPreview(
  settings: LiveSettings, player: HTMLAudioElement, status: (text: string) => void,
  finished: (text: string) => void, blocked: () => void,
) {
  const abort = new AbortController();
  let peer: RTCPeerConnection | undefined;
  let channel: RTCDataChannel | undefined;
  let microphone: MediaStream | undefined;
  let ready = false;
  let ended = false;
  let closing = false;
  let timer: number | undefined;
  let closeReason = "試講已結束。";

  function silence() {
    microphone?.getTracks().forEach(track => track.stop());
    player.pause();
    player.srcObject = null;
  }

  function finish(message: string) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    abort.abort();
    silence();
    channel?.close();
    peer?.close();
    finished(message);
  }

  function stop(reason = "試講已結束。") {
    if (ended || closing) return;
    if (!ready || channel?.readyState !== "open") return finish(reason);
    closing = true;
    closeReason = reason;
    silence();
    status("正在結束試講…");
    clearTimeout(timer);
    timer = window.setTimeout(() => finish("已停止收音，尚未收到連線結束確認。"), 3500);
    try {
      channel.send(JSON.stringify({ type: "session.close" }));
    } catch {
      finish("已停止收音，語音連線已中斷。");
    }
  }

  async function connect() {
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
      return finish("這個瀏覽器無法使用即時語音，請用最新版 Chrome 或 Safari 開啟。");
    }
    status("請允許麥克風權限。");
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true }, video: false,
    });
    if (ended) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    microphone = stream;
    status("正在連接 GPT-Live-1.1…");
    timer = window.setTimeout(() => finish("連線逾時，請檢查網路後重試。"), 30_000);
    const pc = new RTCPeerConnection();
    peer = pc;
    pc.ontrack = event => {
      if (ended || closing) return;
      player.srcObject = new MediaStream([event.track]);
      void player.play().catch(() => { if (!ended && !closing) blocked(); });
    };
    pc.onconnectionstatechange = () => {
      if (["failed", "closed"].includes(pc.connectionState)) finish("語音連線已中斷，請重新試講。");
    };
    for (const track of stream.getAudioTracks()) {
      track.onended = () => stop("麥克風已中斷。");
      pc.addTrack(track, stream);
    }

    channel = pc.createDataChannel("oai-events");
    channel.onclose = () => finish("語音連線已關閉。");
    channel.onerror = () => finish("語音連線不穩，請重新試講。");
    channel.onmessage = ({ data }) => {
      if (ended) return;
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (event?.type === "session.started" && !ready && !closing) {
        ready = true;
        clearTimeout(timer);
        timer = window.setTimeout(() => stop("已達 90 秒，試講結束。"), 90_000);
        status("已連線，請直接說話。");
      } else if (event?.type === "session.closed") {
        finish(closing ? closeReason : "語音服務已結束試講。");
      } else if (event?.type === "error" || event?.type === "session.error") {
        stop("語音服務發生錯誤，請重新試講。");
      }
    };

    await pc.setLocalDescription(await pc.createOffer());
    await gatherIce(pc, abort.signal);
    if (ended) return;
    const response = await fetch("/api/admin/live-preview", {
      method: "POST", cache: "no-store", redirect: "error", signal: abort.signal,
      headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
      body: JSON.stringify({ sdp: pc.localDescription?.sdp, settings }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      return finish(error?.error || "無法連接 GPT-Live-1.1，請稍後再試。");
    }
    const sdp = await response.text();
    if (!ended) await pc.setRemoteDescription({ type: "answer", sdp });
  }

  // Defer acquisition so the caller can store the cancellation handle first.
  void Promise.resolve().then(connect).catch(error => {
    if (ended) return;
    if (error?.name === "NotAllowedError") finish("麥克風權限已關閉，請在瀏覽器允許後重試。");
    else if (!microphone) finish("無法啟用麥克風，請確認裝置可用。");
    else finish("無法建立語音連線，請檢查網路後重試。");
  });
  return stop;
}

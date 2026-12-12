"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FaceWakeGate, type FacePresence } from "@/lib/nubo-face-wake-gate";

type Props = {
  enabled: boolean;
  busy: boolean;
  onWake: () => void;
};

type Runtime = {
  stream: MediaStream;
  worker: Worker;
  gate: FaceWakeGate;
  interval: number;
  deadline: number;
  frameDeadline: number;
  poll: number;
  inFlight: boolean;
  lastVideoTime: number;
};

const panel: React.CSSProperties = {
  position: "fixed",
  zIndex: 112,
  top: "max(72px, calc(env(safe-area-inset-top) + 58px))",
  right: 12,
  display: "flex",
  alignItems: "center",
  gap: 8,
  maxWidth: "min(92vw, 340px)",
  padding: "8px 10px",
  borderRadius: 14,
  border: "1px solid rgba(167,243,232,.55)",
  background: "rgba(12,28,46,.94)",
  color: "#f4fbff",
  boxShadow: "0 4px 18px rgba(0,0,0,.22)",
  fontSize: 12,
};

const action: React.CSSProperties = {
  minHeight: 36,
  padding: "6px 11px",
  borderRadius: 10,
  border: "1px solid #8dd9cb",
  background: "#174d4b",
  color: "#fff",
  fontWeight: 650,
  whiteSpace: "nowrap",
};

export function NuboDeskFaceWake({ enabled, busy, onWake }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const attempt = useRef(0);
  const arming = useRef(false);
  const runtime = useRef<Runtime | null>(null);
  const busyRef = useRef(busy);
  const wakeRef = useRef(onWake);
  const [armed, setArmed] = useState(false);
  const [status, setStatus] = useState("自動迎賓尚未啟用");
  const [error, setError] = useState("");

  useEffect(() => { busyRef.current = busy; }, [busy]);
  useEffect(() => { wakeRef.current = onWake; }, [onWake]);

  const stop = useCallback((message = "自動迎賓已暫停。") => {
    attempt.current++;
    arming.current = false;
    const current = runtime.current;
    runtime.current = null;
    if (current) {
      window.clearInterval(current.interval);
      window.clearInterval(current.poll);
      window.clearTimeout(current.deadline);
      window.clearTimeout(current.frameDeadline);
      current.worker.terminate();
      current.stream.getTracks().forEach(track => { track.onended = null; track.stop(); });
    }
    if (video.current) {
      video.current.pause();
      video.current.srcObject = null;
    }
    setArmed(false);
    setStatus(message);
  }, []);

  const arm = useCallback(async () => {
    if (arming.current || document.hidden || busyRef.current || runtime.current) return;
    if (!enabled || !navigator.mediaDevices?.getUserMedia ||
        !window.Worker || !window.createImageBitmap || !window.OffscreenCanvas) {
      if (enabled) setError("目前平板瀏覽器不支援自動迎賓，請使用最新版 Chrome。");
      return;
    }
    const id = ++attempt.current;
    arming.current = true;
    setArmed(true);
    setError("");
    setStatus("正在取得前鏡頭與麥克風權限…");
    let pendingStream: MediaStream | null = null;
    try {
      // Ask once in a user gesture. The microphone permission is immediately
      // released; only the camera video track remains active during standby.
      const permissionStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: {
          facingMode: { ideal: "user" },
          width: { ideal: 320 },
          height: { ideal: 240 },
          frameRate: { ideal: 8, max: 8 },
        },
      });
      permissionStream.getAudioTracks().forEach(track => track.stop());
      if (attempt.current !== id || document.hidden) {
        permissionStream.getTracks().forEach(track => track.stop());
        if (attempt.current === id) stop();
        return;
      }
      const cameraStream = new MediaStream(permissionStream.getVideoTracks());
      pendingStream = cameraStream;
      if (!cameraStream.getVideoTracks().length || !video.current) {
        throw new Error("無法啟用前鏡頭。");
      }
      video.current.srcObject = cameraStream;
      await video.current.play();

      if (attempt.current !== id || document.hidden) {
        cameraStream.getTracks().forEach(track => track.stop());
        if (attempt.current === id) stop();
        return;
      }
      const worker = new Worker("/desk-face/engine/wake-worker.js");
      const current: Runtime = {
        stream: cameraStream,
        worker,
        gate: new FaceWakeGate(),
        interval: 0,
        deadline: 0,
        frameDeadline: 0,
        poll: 0,
        inFlight: false,
        lastVideoTime: -1,
      };
      runtime.current = current;
      cameraStream.getVideoTracks()[0].onended = () => {
        if (runtime.current === current) stop("鏡頭已中斷，請重新啟用。");
      };
      pendingStream = null;
      setArmed(true);
      setStatus("正在載入本機臉部偵測模型…");

      worker.onerror = () => {
        if (runtime.current === current) stop("臉部偵測模型無法執行，已停止鏡頭。");
      };
      worker.onmessage = ({ data }) => {
        if (runtime.current !== current) return;
        if (data.kind === "error") {
          stop("臉部偵測暫時失敗，已停止鏡頭。");
          return;
        }
        if (data.kind === "ready") {
          window.clearTimeout(current.deadline);
          setStatus("臉部偵測待命中 · 本機處理");
          current.interval = window.setInterval(async () => {
            if (runtime.current !== current) return;
            if (busyRef.current) {
              current.gate.update([], performance.now(), true);
              setStatus("NUBO 服務中，暫停臉部推論。");
              return;
            }
            if (current.inFlight || !video.current ||
                video.current.readyState < 2 || current.lastVideoTime === video.current.currentTime) return;
            current.lastVideoTime = video.current.currentTime;
            current.inFlight = true;
            const t = performance.now();
            try {
              const bitmap = await createImageBitmap(video.current);
              if (runtime.current !== current) { bitmap.close(); return; }
              current.frameDeadline = window.setTimeout(() => {
                if (runtime.current === current) stop("本機影像分析逾時，已停止鏡頭。");
              }, 3500);
              current.worker.postMessage({ kind: "frame", t, bitmap }, [bitmap]);
            } catch {
              current.inFlight = false;
              if (runtime.current === current) stop("無法讀取前鏡頭畫面，已停止鏡頭。");
            }
          }, 140);
          current.poll = window.setInterval(async () => {
            if (document.hidden || runtime.current !== current) return;
            try {
              const response = await fetch("/api/desk-face/auto-wake", {
                cache: "no-store",
                credentials: "same-origin",
                signal: AbortSignal.timeout(2200),
              });
              const value = response.ok ? await response.json() : null;
              if (runtime.current === current && value?.enabled !== true) stop("後台已關閉自動迎賓，鏡頭已停止。");
            } catch {
              if (runtime.current === current) stop("無法確認後台權限，鏡頭已停止。");
            }
          }, 5000);
        }
        if (data.kind === "frame") {
          window.clearTimeout(current.frameDeadline);
          current.inFlight = false;
          const faces = Array.isArray(data.faces) ? data.faces as FacePresence[] : [];
          const result = current.gate.update(faces, data.t, busyRef.current);
          if (result.wake) {
            setStatus("偵測到旅客，NUBO 正在迎賓。");
            wakeRef.current();
          } else if (result.status === "busy") setStatus("NUBO 服務中，暫停自動迎賓。");
          else if (result.status === "clearing") setStatus("等待旅客離開後重新待命。");
          else if (result.status === "locked") setStatus("已迎賓，等待下一位。");
          else if (result.status === "approaching") setStatus("偵測到旅客靠近，確認中…");
          else setStatus("臉部偵測待命中 · 本機處理");
        }
      };
      current.deadline = window.setTimeout(() => {
        if (runtime.current === current) stop("本機臉部模型載入逾時，已停止鏡頭。");
      }, 30000);
      worker.postMessage({ kind: "init" });
    } catch (reason) {
      pendingStream?.getTracks().forEach(track => track.stop());
      if (attempt.current !== id) return;
      arming.current = false;
      if (video.current) {
        video.current.pause();
        video.current.srcObject = null;
      }
      const name = reason instanceof DOMException ? reason.name : "";
      setError(name === "NotAllowedError"
        ? "請允許此平板使用鏡頭及麥克風；待命時麥克風會立即關閉。"
        : reason instanceof Error ? reason.message : "無法啟用自動迎賓。");
      setStatus("尚未啟用");
      setArmed(false);
    }
  }, [enabled, stop]);

  useEffect(() => {
    if (!enabled) stop("後台尚未啟用自動迎賓。");
  }, [enabled, stop]);

  useEffect(() => {
    const channel = typeof BroadcastChannel === "function"
      ? new BroadcastChannel("nubo-desk-face-auto-wake")
      : null;
    if (channel) channel.onmessage = event => {
      if (event.data?.enabled === false) stop("後台已關閉自動迎賓，鏡頭已停止。");
    };
    const hide = (event: Event) => {
      if (document.hidden || event?.type === "pagehide") stop("頁面離開前景，鏡頭已停止；返回後請重新啟用。");
    };
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", hide);
    return () => {
      channel?.close();
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", hide);
      stop("頁面已離開，鏡頭已停止。");
    };
  }, [stop]);

  return enabled ? <>
    <video ref={video} muted playsInline autoPlay aria-hidden="true"
      style={{ position: "fixed", width: 1, height: 1, opacity: 0, pointerEvents: "none", left: -10, top: -10 }} />
    <div style={panel} data-nubo-face-wake="true">
      <span aria-live="polite">{status}</span>
      {armed
        ? <button type="button" style={action} onClick={() => stop()}>停止</button>
        : <button type="button" style={action} onClick={() => void arm()}>啟用自動迎賓</button>}
    </div>
    {error && <div role="alert" style={{ ...panel, top: "calc(max(72px, env(safe-area-inset-top) + 58px) + 48px)", borderColor: "#e6a07d" }}>{error}</div>}
  </> : null;
}

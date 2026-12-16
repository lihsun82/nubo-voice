"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type DeskHealth } from "@/lib/nubo-desk-health";
import { DeskCameraStatus, type LocalDetection } from "./DeskCameraStatus";
import { DeskCallPresence, type FaceWakeGate } from "@/lib/nubo-face-wake-gate";
import { isDeskAvatarSettings, type DeskAvatarSettings } from "@/lib/nubo-desk-avatar";
import { isDeskMicMode, type DeskMicMode, type DeskFace } from "@/lib/nubo-desk-speech";
import type { DeskMicrophone } from "@/lib/nubo-desk-microphone";
type Props = {
  gate: FaceWakeGate;
  onSuppressed: () => void;
  mic: React.RefObject<DeskMicrophone | null>;
  nextMode: React.RefObject<DeskMicMode | null>;
  preferences?: React.RefObject<DeskAvatarSettings>;
  enabled: boolean;
  busy: boolean;
  manualHangups: number;
  onLeave: () => void;
  onWake: (faces:DeskFace[]) => void;
};
type Runtime = {
  stream: MediaStream;
  worker: Worker;
  interval: number;
  deadline: number;
  frameDeadline: number;
  inFlight: boolean;
  lastVideoTime: number;
};
export function NuboDeskFaceWake({ gate, onSuppressed, enabled, busy, manualHangups, onWake, onLeave, preferences, mic, nextMode }: Props) {
  const health = useRef<DeskHealth>("checking");
  const [state, setState] = useState<DeskHealth>("checking");
  const [detection, setDetection] = useState<LocalDetection>("waiting");
  const lastDetection = useRef<LocalDetection>("waiting");
  const report = useCallback((next: DeskHealth) => {
    if (health.current === next) return;
    health.current = next;
    setState(next);
  }, []);
  const video = useRef<HTMLVideoElement>(null);
  const attempt = useRef(0);
  const arming = useRef(false);
  const runtime = useRef<Runtime | null>(null);
  // Persist the cooldown through a camera restart. A late frame captured
  // before hang-up must not count towards the next stable face.
  const handled = useRef(manualHangups);
  useLayoutEffect(() => {
    if (!busy && handled.current !== manualHangups) {
      handled.current = manualHangups;
      gate.afterManualHangup(performance.now());
    }
  }, [busy, manualHangups, gate]);
  const busyRef = useRef(busy);
  const wakeRef = useRef(onWake);
  const leave = useRef(onLeave);
  const seconds = useRef(6);
  const presence = useRef(new DeskCallPresence());
  const ending = useRef(false);
  useLayoutEffect(() => { leave.current = onLeave; }, [onLeave]);
  const hangUp = useCallback(() => {
    if (!busyRef.current || ending.current) return;
    ending.current = true;
    leave.current();
  }, []);
  useLayoutEffect(() => {
    busyRef.current = busy;
    ending.current = false;
    if (busy) presence.current.start(performance.now());
  }, [busy]);
  useEffect(() => { wakeRef.current = onWake; }, [onWake]);
  const stop = useCallback((reason: DeskHealth = "paused") => {
    report(reason);
    hangUp();
    attempt.current++;
    arming.current = false;
    const current = runtime.current;
    runtime.current = null;
    if (current) {
      window.clearInterval(current.interval);
      window.clearTimeout(current.deadline);
      window.clearTimeout(current.frameDeadline);
      current.worker.terminate();
      current.stream.getTracks().forEach(track => { track.onended = null; track.stop(); });
    }
    if (video.current) {
      video.current.pause();
      video.current.srcObject = null;
    }
  }, [hangUp, report]);
  useEffect(() => {
    if (!enabled || !busy) return;
    // Independent of frame delivery, including a frozen video or worker.
    const timer = window.setInterval(() => {
      const reason = presence.current.check(performance.now(), seconds.current);
      if (reason === "stalled") { stop("stalled"); return; }
      if (reason === "absent") {
        // Avoid a new greeting to a bystander who was present at hang-up.
        if (runtime.current) gate.afterAbsence(performance.now(), !!mic.current);
        hangUp();
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [enabled, busy, stop, hangUp, gate, mic]);
  const arm = useCallback(async () => {
    if (arming.current || document.hidden || runtime.current) return;
    if (!enabled || !navigator.mediaDevices?.getUserMedia ||
        !navigator.permissions?.query || !window.Worker || !window.createImageBitmap || !window.OffscreenCanvas) {
      report("unsupported");
      return;
    }
    const id = ++attempt.current;
    arming.current = true;
    let pendingStream: MediaStream | null = null;
    let failure: DeskHealth = "permission";
    try {
      // Only staff can request permission on the admin page.
      const grants = await Promise.all(["camera","microphone"].map(name =>
        navigator.permissions.query({name: name as PermissionName})));
      if (attempt.current !== id) return;
      if (document.hidden) return stop();
      if (grants.some(g => g.state !== "granted")) return stop("permission");
      failure = "camera";
      report("opening");
      const permissionStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "user" },
          width: { ideal: 320 },
          height: { ideal: 240 },
          frameRate: { ideal: 12, max: 12 },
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
      failure = "engine";
      report("loading");
      const worker = new Worker("/desk-face/engine/wake-worker.js");
      const current: Runtime = {
        stream: cameraStream,
        worker,
        interval: 0,
        deadline: 0,
        frameDeadline: 0,
        inFlight: false,
        lastVideoTime: -1,
      };
      runtime.current = current;
      cameraStream.getVideoTracks()[0].onended = () => {
        if (runtime.current === current) stop("camera");
      };
      pendingStream = null;
      worker.onerror = () => {
        if (runtime.current === current) stop("engine");
      };
      // Cover silent video freezes, a stalled createImageBitmap and a
      // non-responsive worker even when no voice call is currently active.
      const expectFrame = () => {
        window.clearTimeout(current.frameDeadline);
        current.frameDeadline = window.setTimeout(() => {
          if (runtime.current === current) stop("stalled");
        }, 3500);
      };
      let checking = false, nextCheck = 0;
      worker.onmessage = ({ data }) => {
        if (runtime.current !== current) return;
        if (data.kind === "error") {
          stop("engine");
          return;
        }
        if (data.kind === "ready") {
          report("first");
          window.clearTimeout(current.deadline);
          expectFrame();
          current.interval = window.setInterval(async () => {
            if (runtime.current !== current) return;
            if (current.inFlight || !video.current ||
                video.current.readyState < 2 || current.lastVideoTime === video.current.currentTime) return;
            current.lastVideoTime = video.current.currentTime;
            current.inFlight = true;
            const t = performance.now();
            try {
              const bitmap = await createImageBitmap(video.current);
              if (runtime.current !== current) { bitmap.close(); return; }
              // Reuse the existing local landmark model only while a visitor
              // is approaching. Idle scans do not request microphone access.
              const verify = !busyRef.current && checking && t>=nextCheck;
              if (verify) nextCheck=t+260;
              current.worker.postMessage({ kind: "frame", t, bitmap, mouth: verify || (!!mic.current && busyRef.current) }, [bitmap]);
            } catch {
              current.inFlight = false;
              if (runtime.current === current) stop("camera");
            }
          }, 80);
        }
        if (data.kind === "frame") {
          current.inFlight = false;
          const elapsed = performance.now() - data.t;
          const fresh = Array.isArray(data.faces) && Number.isFinite(data.t) && elapsed >= -10 && elapsed <= 500;
          if (fresh) expectFrame();
          else report("stalled");
          const faces = Array.isArray(data.faces) ? data.faces as DeskFace[] : [];
          if (ending.current) return;
          if (busyRef.current) {
            const now = performance.now();
            const guest = mic.current?.speech.observe(faces, data.t, now);
            presence.current.observe(mic.current ? (guest ? [guest] : []) : faces, now);
          }
          if (!busyRef.current && (document.hidden || !Number.isFinite(data.t) ||
              performance.now()-data.t>500 || data.t>performance.now()+10)) return;
          const result = gate.update(faces, data.t, busyRef.current);
          // A loaded worker is not proof of a healthy camera. Only recent,
          // processed frames qualify. Never send detection events to the server.
          if (fresh) {
            const local = result.wake ? "greeting" : result.status === "waiting" && faces.length ? "adjust" : result.status;
            if (lastDetection.current !== local) {
              lastDetection.current = local;
              setDetection(local);
            }
            report("running");
          }
          checking = result.status==="approaching";
          if (result.status==="suppressed") onSuppressed();
          if (result.wake) {
            wakeRef.current(faces);
          }
        }
      };
      current.deadline = window.setTimeout(() => {
        if (runtime.current === current) stop("engine");
      }, 30000);
      worker.postMessage({ kind: "init", prepareMouth: nextMode.current !== "normal" });
    } catch {
      pendingStream?.getTracks().forEach(track => track.stop());
      if (attempt.current !== id) return;
      arming.current = false;
      if (video.current) {
        video.current.pause();
        video.current.srcObject = null;
      }
      stop(failure);
    }
  }, [enabled, stop, mic, nextMode, gate, onSuppressed, report]);
  useEffect(() => {
    if (!enabled) { stop(); return; }
    let revision = 0;
    const pause = () => { revision++; nextMode.current = null; stop(); };
    const reportOffline = () => { revision++; nextMode.current = null; stop("network"); };
    const sync = async () => {
      if (document.hidden) return pause();
      const seq = ++revision;
      try {
        const response = await fetch("/api/desk-face/auto-wake", {
          credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(3800),
          headers: { "x-nubo-desk-health": health.current },
        });
        const data = response.ok ? await response.json() : null;
        if (seq !== revision || document.hidden) return;
        if (!response.ok) return reportOffline();
        if (!data?.pairedDesk || data.enabled !== true || !isDeskMicMode(data.micMode)) return pause();
        nextMode.current = data.micMode;
        if (preferences && isDeskAvatarSettings(data.avatar)) preferences.current = data.avatar;
        seconds.current = Number.isInteger(data.absenceSeconds) && data.absenceSeconds >= 3 && data.absenceSeconds <= 15
          ? data.absenceSeconds : 6;
        await arm();
      } catch { if (seq === revision) reportOffline(); }
    };
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("nubo-desk-face-auto-wake") : null;
    if (channel) channel.onmessage = e => e.data?.enabled === false ? pause() : void sync();
    const timer = window.setInterval(sync, 5000);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pagehide", pause);
    window.addEventListener("pageshow", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("nubo:stop-auto-wake", pause);
    void sync();
    return () => {
      window.clearInterval(timer);
      channel?.close();
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pagehide", pause);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("nubo:stop-auto-wake", pause);
      pause();
    };
  }, [enabled, arm, stop, preferences, nextMode]);
  return enabled ? <>
    <DeskCameraStatus state={state} detection={detection} />
    <video ref={video} muted playsInline autoPlay aria-hidden="true"
    style={{ position: "fixed", width: 1, height: 1, opacity: 0, pointerEvents: "none", left: -10, top: -10 }} />
  </> : null;
}

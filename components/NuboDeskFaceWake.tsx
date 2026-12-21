"use client";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { DeskCallPresence, FaceWakeGate } from "@/lib/nubo-face-wake-gate";
import { isDeskAvatarSettings, type DeskAvatarSettings } from "@/lib/nubo-desk-avatar";
import { isDeskMicMode, type DeskMicMode, type DeskFace } from "@/lib/nubo-desk-speech";
import type { DeskMicrophone } from "@/lib/nubo-desk-microphone";
import type { DeskGaze } from "@/lib/nubo-desk-gaze";
import { prepareFaceEngine, type DeskLaunch } from "@/lib/nubo-desk-launch";
type Props = {
  // Mounted only on the isolated, ticketed foreground test page after a tap.
  launchTrial?: DeskLaunch;
  gaze?: DeskGaze;
  gate: FaceWakeGate;
  presence: DeskCallPresence;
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
export function NuboDeskFaceWake({ launchTrial, gaze, gate, presence, onSuppressed, enabled, busy, manualHangups, onWake, onLeave, preferences, mic, nextMode }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const attempt = useRef(0);
  const arming = useRef(false);
  const preparing=useRef<ReturnType<typeof prepareFaceEngine>|null>(null);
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
    if (busy) presence.start(performance.now());
  }, [busy, presence]);
  useEffect(() => { wakeRef.current = onWake; }, [onWake]);
  const stop = useCallback(() => {
    preparing.current?.dispose();preparing.current=null;
    launchTrial?.clear();
    gate.interrupted();
    gaze?.clear();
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
  }, [hangUp,gaze,gate,launchTrial]);
  useEffect(() => {
    if (!enabled || !busy) return;
    // Independent of frame delivery, including a frozen video or worker.
    const timer = window.setInterval(() => {
      const reason = presence.check(performance.now(), seconds.current);
      if (reason === "stalled") { stop();launchTrial?.fail(); return; }
      if (reason === "absent") {
        // Avoid a new greeting to a bystander who was present at hang-up.
        if (runtime.current) gate.afterAbsence(performance.now());
        hangUp();
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [launchTrial, enabled, busy, stop, hangUp, gate, presence]);
  const arm = useCallback(async () => {
    if (arming.current || document.hidden || runtime.current) return;
    if (!enabled || !navigator.mediaDevices?.getUserMedia ||
        !window.Worker || !window.createImageBitmap || !window.OffscreenCanvas) {
      return;
    }
    const id = ++attempt.current;
    arming.current = true;
    let pendingStream: MediaStream | null = null;
    try {
      // Only staff can request permission on the admin page.
      const grants = launchTrial ? [] : await Promise.all(["camera","microphone"].map(name =>
        navigator.permissions.query({name: name as PermissionName})));
      if (attempt.current !== id) return;
      if (grants.some(g => g.state !== "granted") || document.hidden) return stop();
      let warm:ReturnType<typeof prepareFaceEngine>|null=null;
      if(launchTrial && !launchTrial.baseline){
        try{warm=preparing.current=prepareFaceEngine();}catch{/* fall back to the existing worker */}
      }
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
      launchTrial?.mark("camera");
      const warmed=warm && await warm.ready;
      if(attempt.current!==id || document.hidden){
        cameraStream.getTracks().forEach(track=>track.stop());
        if(attempt.current===id)stop();
        return;
      }
      preparing.current=null;
      if(!warmed)warm?.dispose();
      const worker=warmed && warm ? warm.worker : new Worker(launchTrial?"/desk-face/engine/start-v1.js?serial":"/desk-face/engine/wake-worker.js");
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
      const failFrame=()=>{if(runtime.current===current){stop();launchTrial?.fail();}};
      cameraStream.getVideoTracks()[0].onended=failFrame;
      pendingStream = null;
      worker.onerror = () => {
        if (runtime.current === current) {stop();launchTrial?.fail();}
      };
      // Cover silent video freezes, a stalled createImageBitmap and a
      // non-responsive worker even when no voice call is currently active.
      const expectFrame = () => {
        window.clearTimeout(current.frameDeadline);
        current.frameDeadline = window.setTimeout(() => {
          failFrame();
        }, 3500);
      };
      let checking = false, nextCheck = 0;
      const receive = (data:MessageEvent["data"]) => {
        if (runtime.current !== current) return;
        if (data.kind === "error") {
          stop();launchTrial?.fail();
          return;
        }
        if (data.kind === "ready") {
          launchTrial?.mark("model");
          window.clearTimeout(current.deadline);
          expectFrame();
          const capture = async () => {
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
              if (verify) nextCheck=t+(launchTrial && !launchTrial.baseline ? 160 : 175);
              current.worker.postMessage({ kind: "frame", t, bitmap, ...(launchTrial?{vision:busyRef.current}:{}), mouth: verify || (!!mic.current && busyRef.current) }, [bitmap]);
            } catch {
              current.inFlight = false;
              failFrame();
            }
          };
          current.interval=window.setInterval(capture,80);
          if(launchTrial && !launchTrial.baseline)void capture();
        }
        if (data.kind === "frame") {
          expectFrame();
          current.inFlight = false;
          const faces = Array.isArray(data.faces) ? data.faces as DeskFace[] : [];
          if (ending.current) return;
          if (!document.hidden) gaze?.observe(faces, data.t, performance.now());
          if (busyRef.current) {
            const now = performance.now();
            const guest = mic.current?.speech.observe(faces, data.t, now);
            presence.observe(mic.current ? (guest ? [guest] : []) : faces, now);
          }
          if (document.hidden || !Array.isArray(data.faces) || !Number.isFinite(data.t) ||
              performance.now()-data.t>500 || data.t>performance.now()+10) {
            gate.interrupted();
            launchTrial?.clear();
            checking=false;
            return;
          }
          const result = gate.update(faces, data.t, busyRef.current);
          checking = result.status==="approaching";
          if(launchTrial){
            if(checking && faces.length===1){
              launchTrial.approach();
            }else if(!result.wake)launchTrial.clear();
            if(result.wake){
              launchTrial.mark("face",result.arrivalAt);
              launchTrial.mark("wake");
            }
          }
          if (result.status==="suppressed") onSuppressed();
          if (result.wake) {
            wakeRef.current(faces);
          }
        }
      };
      current.deadline = window.setTimeout(() => {
        failFrame();
      }, 30000);
      worker.onmessage=({data})=>receive(data);
      if(warmed)receive({kind:"ready"});
      else worker.postMessage({ kind: "init", prepareMouth: true });
    } catch {
      pendingStream?.getTracks().forEach(track => track.stop());
      if (attempt.current !== id) return;
      arming.current = false;
      if (video.current) {
        video.current.pause();
        video.current.srcObject = null;
      }
      stop();launchTrial?.fail();
    }
  }, [launchTrial, enabled, stop, mic, nextMode, gate, onSuppressed, gaze, presence]);
  useEffect(() => {
    if (!enabled) { stop(); return; }
    if(launchTrial){
      // No device settings or pairing API is used by the standalone test.
      // It cannot be armed from a URL alone, focus event or a background tab.
      nextMode.current="smart";seconds.current=15;
      const leave=()=>{stop();launchTrial.fail();};
      const visibility=()=>{if(document.hidden)leave();};
      window.addEventListener("pagehide",leave);
      document.addEventListener("visibilitychange",visibility);
      void arm();
      return ()=>{
        window.removeEventListener("pagehide",leave);
        document.removeEventListener("visibilitychange",visibility);
        nextMode.current=null;stop();
      };
    }
    let revision = 0;
    const pause = () => { revision++; nextMode.current = null; stop(); };
    const sync = async () => {
      if (document.hidden) return pause();
      const seq = ++revision;
      try {
        const response = await fetch("/api/desk-face/auto-wake", {
          credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(3800),
        });
        const data = response.ok ? await response.json() : null;
        if (seq !== revision || document.hidden) return;
        if (!data?.pairedDesk || data.enabled !== true || !isDeskMicMode(data.micMode)) return pause();
        nextMode.current = data.micMode;
        if (preferences && isDeskAvatarSettings(data.avatar)) preferences.current = data.avatar;
        if (Number.isInteger(data.absenceSeconds) && data.absenceSeconds >= 3 && data.absenceSeconds <= 15) {
          seconds.current = data.absenceSeconds;
        }
        await arm();
      } catch { if (seq === revision) pause(); }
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
  }, [launchTrial, enabled, arm, stop, preferences, nextMode]);
  return enabled ? <video ref={video} muted playsInline autoPlay aria-hidden="true"
    style={{ position: "fixed", width: 1, height: 1, opacity: 0, pointerEvents: "none", left: -10, top: -10 }} /> : null;
}

"use client";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { LockedVision } from "@/lib/desk-vision22";
import { DeskChange } from "@/lib/nubo-face-wake-gate";
import type { DeskCallPresence, FaceWakeGate } from "@/lib/nubo-face-wake-gate";
import { isDeskAvatarSettings, type DeskAvatarSettings } from "@/lib/nubo-desk-avatar";
import { isDeskMicMode, type DeskMicMode, type DeskFace } from "@/lib/nubo-desk-speech";
import type { DeskMicrophone } from "@/lib/nubo-desk-microphone";
import type { DeskGaze } from "@/lib/nubo-desk-gaze";
import { isVisionSettings, type VisionSettings } from "@/lib/nubo-vision-settings";
import { updateLamp } from "./DeskTrackingLamp";
type Props = {
  lock22?: boolean;
  nextVision: React.RefObject<VisionSettings | null>;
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
  onLeave: (replace?:boolean) => void;
  onWake: (faces:DeskFace[],arrivalAt?:number) => void;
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
export function NuboDeskFaceWake({ lock22, nextVision, gaze, gate, presence, onSuppressed, enabled, busy, manualHangups, onWake, onLeave, preferences, mic, nextMode }: Props) {
  const warming=useRef<Worker|null>(null);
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
  const change=useRef(new DeskChange());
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
    change.current.reset();
    busyRef.current = busy;
    ending.current = false;
    if (busy) presence.start(performance.now());
  }, [busy, presence]);
  useEffect(() => { wakeRef.current = onWake; }, [onWake]);
  const stop = useCallback(() => {
    change.current.reset();
    gate.interrupted();
    gaze?.clear();
    hangUp();
    warming.current?.terminate();warming.current=null;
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
  }, [hangUp,gaze,gate]);
  useEffect(() => {
    if (!enabled || !busy) return;
    // Independent of frame delivery, including a frozen video or worker.
    const timer = window.setInterval(() => {
      const reason = presence.check(performance.now(), seconds.current);
      if (reason === "stalled") { stop(); return; }
      if (reason === "absent") {
        // Avoid a new greeting to a bystander who was present at hang-up.
        if (runtime.current) gate.afterAbsence(performance.now());
        hangUp();
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [enabled, busy, stop, hangUp, gate, presence]);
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
      const grants = await Promise.all(["camera","microphone"].map(name =>
        navigator.permissions.query({name: name as PermissionName})));
      if (attempt.current !== id) return;
      if (grants.some(g => g.state !== "granted") || document.hidden) return stop();
      // Warm the local detector while the camera negotiates its first frame.
      const worker = new Worker("/desk-face/engine/wake-worker.js?v=desk-fast2");
      warming.current=worker;
      const early:{event?:MessageEvent}={};
      worker.onmessage=e=>{early.event=e;};
      worker.onerror=()=>{if(attempt.current===id)stop();};
      worker.postMessage({kind:"init",prepareMouth:true});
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
      warming.current=null;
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
        if (runtime.current === current) stop();
      };
      pendingStream = null;
      worker.onerror = () => {
        if (runtime.current === current) stop();
      };
      // Cover silent video freezes, a stalled createImageBitmap and a
      // non-responsive worker even when no voice call is currently active.
      const expectFrame = () => {
        window.clearTimeout(current.frameDeadline);
        current.frameDeadline = window.setTimeout(() => {
          if (runtime.current === current) stop();
        }, 3500);
      };
      let checking = false;
      worker.onmessage = ({ data }) => {
        if (runtime.current !== current) return;
        if (data.kind === "error") {
          stop();
          return;
        }
        if (data.kind === "ready") {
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
              const verify = !busyRef.current && checking;
              current.worker.postMessage({ kind: "frame", t, bitmap, lamp:verify || busyRef.current, vision:busyRef.current && mic.current?.speech.vision === true, mouth: verify || busyRef.current }, [bitmap]);
            } catch {
              current.inFlight = false;
              if (runtime.current === current) stop();
            }
          }, 80);
        }
        if (data.kind === "frame") {
          expectFrame();
          current.inFlight = false;
          const faces = Array.isArray(data.faces) ? data.faces as DeskFace[] : [];
          if (ending.current) return;
          const now=performance.now();
          if (document.hidden || !Array.isArray(data.faces) || !Number.isFinite(data.t) ||
              now-data.t>500 || data.t>now+10) {
            gate.interrupted();change.current.reset();mic.current?.continuity?.reset();
            checking=false;
            return;
          }
          const useLock=lock22 && !!nextVision.current;
          const eyes=useLock ? new Set(faces.filter((_,i)=>data.eyeLocks?.[i]===true)) : undefined;
          if (!useLock) gaze?.observe(faces,data.t,now);
          if (busyRef.current) {
            const arrival=change.current.observe(faces,data.t,eyes);
            const visible=arrival?[]:faces;
            const guard=mic.current;
            const turn=guard?.relay && !arrival ? guard.observePair(visible,data.t,now) : undefined;
            const guest=turn ? turn.guest : guard?.speech.observe(visible,data.t,now);
            if(turn?.changed){presence.transferred(now);gaze?.clear();change.current.reset();}
            if (useLock) {
              gaze?.observe(guest?[guest]:[],data.t,now);
              const speech=mic.current?.speech;
              if(guard?.independent)guard.tracking.observe(guest,!!guest && !!eyes?.has(guest),data.t,now);
              else if(guard?.mask)guard.visual(!!guest,!!guest && !!eyes?.has(guest),data.t);
              if (speech instanceof LockedVision) speech.eyes(!!guest && !!eyes?.has(guest),data.t);
            }
            presence.observe(turn?.pending ? visible : mic.current ? (guest ? [guest] : []) : visible,now);
            mic.current?.continuity?.frame(guest??null,!!guest && data.eyeLocks?.[faces.indexOf(guest)]===true,visible.length,data.t);
            if (mic.current) updateLamp(mic.current, guest?.gap,
              !!guest && data.eyeLocks?.[faces.indexOf(guest)] === true, data.t, now);
            if(arrival?.ready){
              ending.current=true;
              leave.current(true);
              gate.acceptArrival(arrival.ready,performance.now());
              checking=true;
              return;
            }
          }
          const result = gate.update(faces, data.t, busyRef.current,-Infinity,eyes);
          if(useLock && !busyRef.current && result.candidate) gaze?.observe([result.candidate],data.t,now);
          checking = result.status==="approaching" || !!result.candidate;
          if (result.status==="suppressed") onSuppressed();
          if (result.wake) {
            wakeRef.current(useLock && result.candidate?[result.candidate,...faces.filter(f=>f!==result.candidate)]:faces,result.arrivalAt);
          }
        }
      };
      current.deadline = window.setTimeout(() => {
        if (runtime.current === current) stop();
      }, 30000);
      if(early.event) worker.onmessage.call(worker,early.event);
    } catch {
      pendingStream?.getTracks().forEach(track => track.stop());
      if (attempt.current !== id) return;
      arming.current = false;
      if (video.current) {
        video.current.pause();
        video.current.srcObject = null;
      }
      stop();
    }
  }, [lock22, enabled, stop, mic, nextMode, nextVision, gate, onSuppressed, gaze, presence]);
  useEffect(() => {
    if (!enabled) { stop(); return; }
    let revision = 0;
    const pause = () => { revision++; nextMode.current = null; nextVision.current = null; stop(); };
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
        nextVision.current = isVisionSettings(data.vision) && data.vision.enabled ? data.vision : null;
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
  }, [enabled, arm, stop, preferences, nextMode, nextVision]);
  return enabled ? <video ref={video} muted playsInline autoPlay aria-hidden="true"
    style={{ position: "fixed", width: 1, height: 1, opacity: 0, pointerEvents: "none", left: -10, top: -10 }} /> : null;
}

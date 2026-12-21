"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { DeskLipClock, type DeskAvatarFeed } from "@/lib/nubo-v5-timing";

import type { DeskAvatarSettings } from "@/lib/nubo-desk-avatar";

import type { DeskGaze } from "@/lib/nubo-desk-gaze";
type Props = {
  visualTrial?: string;
  toolOnly?: boolean;
  onVisualReady?: (status:"ready"|"failed") => void;
  gaze?: DeskGaze;
  x1?: boolean;
  legacyAudio?: boolean;
  onChecking: (value:boolean) => void;
  preferences: RefObject<DeskAvatarSettings>;
  player: RefObject<HTMLAudioElement | null>;
  feed: RefObject<DeskAvatarFeed | null>;
  children: ReactNode;
};

export function NuboDeskAvatar({ gaze, player, feed, children, preferences, onChecking, visualTrial, onVisualReady, toolOnly = false, x1 = false, legacyAudio = false }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const failures = useRef(0);
  const [clip, setClip] = useState<string>();
  const [decoded,setDecoded] = useState(false);
  const clipReady = useRef(false);
  const [looking,setLooking] = useState(false);
  const show = !x1 && looking && decoded;
  const [state,setState] = useState<"init"|"loading"|"ready"|"fallback">("init");
  useEffect(() => {
    if (state==="fallback") onVisualReady?.("failed");
    if (state==="ready" && decoded) onVisualReady?.("ready");
  },[state,decoded,onVisualReady]);
  useEffect(() => {
    // The desk has an explicit rollback URL. A paired room always requests V5.
    const preferOrb = !x1 && new URLSearchParams(location.search).get("avatar") === "orb";
    setState(preferOrb ? "fallback" : "loading");
    return () => { if (x1) delete document.documentElement.dataset.nuboAvatar; };
  }, [x1]);

  useEffect(() => {
    if (!x1 || state !== "fallback") return;
    document.documentElement.dataset.nuboAvatar = "retry";
    const retry = () => {
      if (!document.hidden && navigator.onLine !== false) setState("loading");
    };
    const timer = window.setInterval(retry, Math.min(60000, 3000 * 2 ** Math.min(failures.current++,5)));
    window.addEventListener("online",retry);
    document.addEventListener("visibilitychange",retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online",retry);
      document.removeEventListener("visibilitychange",retry);
    };
  }, [state,x1]);

  const active = state === "ready" || state === "loading";
  useEffect(() => {
    if (!active) return;
    if (x1) document.documentElement.dataset.nuboAvatar = "loading";
    const iframe = frame.current;
    if (!iframe || typeof MessageChannel !== "function") { setState("fallback"); return; }
    const {port1,port2} = new MessageChannel();
    const url = x1 ? "/api/desk-avatar/v5?surface=x1" : "/api/desk-avatar/v5";
    const clock = new DeskLipClock(!x1,toolOnly);
    const ctl = new AbortController();
    let clipURL = "";
    const trial = (asset:string) => fetch("/desk-lookup/preview",{
      method:"POST", headers:{"X-Nubo-Asset":asset,"X-Nubo-Desk-Trial":visualTrial || ""},
      redirect:"error",credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store",signal:ctl.signal,
    });
    let raf = 0, closed = false, lastFrame = -Infinity, lastMeter = -Infinity, level = 0;
    let openingLevel = 0, lastOpening = -Infinity;
    let context: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let analyser: AnalyserNode | null = null;
    let remote: MediaStream | null = null;
    let receivedAudio = false;
    const samples = new Float32Array(1024);
    const release = () => {
      source?.disconnect();
      analyser?.disconnect();
      if (context) void context.close().catch(()=>{});
      source = analyser = context = remote = null;
      receivedAudio = false;
    };
    let checking = false;
    let endNearby: (() => void) | undefined;
    // Both the voice tool and the touch shortcut publish the same map events.
    const nearby = (event: Event) => {
      endNearby?.();
      endNearby = (event as CustomEvent).detail?.state === "loading"
        ? clock.beginLookup("search_nearby") : undefined;
    };
    const post = (now: number, rms: number, playing: boolean) => {
      const prefs = preferences.current;
      const pose = clock.sample(now,rms,playing,prefs.laptop);
      // Show the desk badge and headphones from the same frame decision.
      // The V5 stream keeps receiving mouth and gaze updates underneath.
      const pending = x1 ? prefs.laptop && clock.pending : pose.mode==="check";
      if (checking !== pending) {
        checking = pending;
        if (!x1) setLooking(checking);
        onChecking(checking);
      }
      const target = !x1 && gaze && !document.hidden && pose.mode !== "check" ? gaze.sample(now) : null;
      // While fading in the headset, keep V5 in front view. Sending the
      // original seated pose even once flashes a second, unmasked laptop.
      const display = !x1 && pending && clipReady.current ? {...pose,mode:"listen"} : pose;
      port1.postMessage({...display,...(target ? {target} : {}),mouthSpeed:prefs.mouthSpeed,mouthAmount:prefs.mouthAmount,gestures:prefs.gestures});
    };
    const reset = () => {
      endNearby = undefined;
      clock.reset(); level = 0; lastMeter = -Infinity;
      release();
      if (!closed) post(performance.now(),0,false);
    };
    const fallback = () => { if (!closed) setState("fallback"); };
    const timeout = window.setTimeout(fallback, 15000);
    // This branch observes only the received track. It has no destination,
    // never requests the microphone and never replaces the original player.
    function readRemote(stream: MediaStream, now: number) {
      if (stream !== remote) {
        release();
        remote = stream;
        try {
          context = new AudioContext();
          source = context.createMediaStreamSource(stream);
          analyser = context.createAnalyser();
          analyser.fftSize = samples.length;
          source.connect(analyser);
          if (context.state === "suspended") void context.resume().catch(()=>{});
        } catch { analyser = null; }
      }
      if (analyser && context?.state === "running") {
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const x of samples) sum += x*x;
        const rms = Math.sqrt(sum/samples.length);
        if (rms > .002) receivedAudio = true;
        if (receivedAudio) return rms;
      }
      return now - lastMeter < 175 ? level : 0;
    }
    // On the legacy PCM path only the assistant's output meter drives the lips.
    // A room never needs a camera, a second player, or microphone access for V5.
    const output = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.source !== "output" || !Number.isFinite(detail.level)) return;
      level = detail.level / 4.6;
      lastMeter = performance.now();
    };
    const stopLegacy = (event: Event) => {
      const phase = (event as CustomEvent).detail?.phase;
      if (phase === "idle" || phase === "error") reset();
    };
    function update(now: number) {
      if (closed) return;
      try {
        const audio = player.current ?? (legacyAudio ?
          document.querySelector<HTMLAudioElement>('audio[data-nubo-voice-output="true"]') : null);
        const stream = audio?.srcObject;
        const playing = !!audio && !audio.paused && !audio.muted && audio.volume > 0 &&
          stream instanceof MediaStream && stream.active && audio.readyState >= 2 && !document.hidden;
        const local = !document.hidden && openingLevel>0 && now-lastOpening<125;
        if (now-lastFrame >= (playing || local ? 24 : 80)) {
          lastFrame = now;
          const rms = playing ? readRemote(stream,now) : 0;
          if (!stream && remote) release();
          const pcm = legacyAudio && !stream && !document.hidden && now-lastMeter<175 && level>0;
          post(now,local ? openingLevel : pcm ? level : rms,playing || pcm || local);
        }
        raf = requestAnimationFrame(update);
      } catch { fallback(); }
    }
    feed.current = {
      opening: value => { openingLevel=value; lastOpening=performance.now(); },
      beginLookup: name => clock.beginLookup(name),
      segment: (text,start,end) => clock.caption(text,start,end,performance.now()),
      guest: () => clock.guest(),
      level: (value,playable) => { lastMeter = performance.now(); level = playable ? value ?? 0 : 0; },
      reset: () => { openingLevel=0; reset(); },
    };
    port1.onmessage = ({data}) => {
      if (closed) return;
      if ((data === "ready" || data === "canvas-ready") && !raf) {
        if (x1) document.documentElement.dataset.nuboAvatar = data === "ready" ? "webgl" : "canvas";
        failures.current = 0;
        clearTimeout(timeout); setState("ready");
        raf = requestAnimationFrame(update);
      } else if (data === "failed") fallback();
    };
    const connect = () => {
      if (closed || (visualTrial ? !iframe.hasAttribute("srcdoc") : iframe.getAttribute("src") !== url)) return;
      try { iframe.contentWindow?.postMessage("desk-v5-bind","*",[port2]); }
      catch { fallback(); }
    };
    // Use a new document for every mount. No guest audio, identity or session
    // credentials cross the channel to this isolated renderer.
    if (!x1) {
      // Fetch once while the normal portrait loads. On a failure, leave the
      // native seated V5 visible. Never silence or delay a call for an image.
      const asset = visualTrial ? trial("lookup") : fetch("/api/desk-avatar/lookup",{
        cache:"no-store",credentials:"same-origin",redirect:"error",signal:ctl.signal});
      void asset.then(async res=>{
        if(!res.ok || res.headers.get("content-type")!=="image/gif") throw Error();
        const blob=await res.blob();
        if (!closed) {
          clipURL=URL.createObjectURL(blob);
          setClip(clipURL);
        }
      }).catch(()=>{if(!closed) onVisualReady?.("failed");});
    }
    if (visualTrial && !x1) {
      void trial("portrait").then(async res=>{
        if(!res.ok || !res.headers.get("content-type")?.startsWith("text/html")) throw Error();
        const doc = await res.text();
        if (closed) return;
        iframe.addEventListener("load",connect,{once:true});
        iframe.srcdoc = doc;
      }).catch(fallback);
    } else {
      iframe.addEventListener("load",connect,{once:true});
      iframe.src = url;
    }
    if (legacyAudio) {
      window.addEventListener("nubo:voice-level", output);
      window.addEventListener("nubo-voice-phase", stopLegacy);
    }
    window.addEventListener("nubo:nearby-results",nearby);
    window.addEventListener("pagehide",reset);
    return () => {
      closed = true;
      ctl.abort();
      if(clipURL) URL.revokeObjectURL(clipURL);
      clipReady.current=false;setDecoded(false);setClip(undefined);setLooking(false);
      feed.current = null;
      if (checking) onChecking(false);
      window.removeEventListener("nubo:nearby-results",nearby);
      window.removeEventListener("pagehide",reset);
      window.removeEventListener("nubo:voice-level",output);
      window.removeEventListener("nubo-voice-phase",stopLegacy);
      iframe.removeEventListener("load",connect);
      clearTimeout(timeout); cancelAnimationFrame(raf);
      port1.close(); port2.close(); release();
    };
  },[active,feed,player,preferences,onChecking,x1,legacyAudio,gaze,visualTrial,onVisualReady,toolOnly]);
  return <>
    {state !== "ready" && (x1
      ? <span style={{display:"grid",placeItems:"center",height:"100%",color:"#c3cfde",fontSize:15}}>
          {state === "fallback" ? "人形重新連線中，語音仍可使用" : "NUBO 載入中…"}
        </span>
      : children)}
    {active && <iframe title="NUBO Avatar V5" ref={frame} sandbox="allow-scripts"
      tabIndex={-1} data-avatar={state} referrerPolicy="no-referrer"
      style={{display:"block",position:"absolute",inset:0,width:"100%",height:"100%",
        colorScheme:"normal",background:"transparent",border:0,pointerEvents:"none",
        maskImage:"linear-gradient(to bottom, black 80%, transparent 100%)",
        WebkitMaskImage:"linear-gradient(to bottom, black 80%, transparent 100%)",
        transition:x1 ? undefined : "opacity 110ms ease-out",
        opacity:state === "ready" && !show ? 1 : 0}} />}
    {active && !x1 && clip && <img src={clip} draggable={false} alt="" aria-hidden="true"
      data-nubo-look={show?"checking":"standby"}
      onLoad={()=>{clipReady.current=true;setDecoded(true);}}
      onError={()=>{clipReady.current=false;setDecoded(false);onVisualReady?.("failed");}}
      style={{position:"absolute",display:"block",inset:0,height:"100%",width:"100%",objectFit:"contain",
        background:"#08090d",pointerEvents:"none",opacity:show?1:0,transition:"opacity 110ms ease-out",
        maskImage:"linear-gradient(to bottom,black 87%,transparent 100%)",
        WebkitMaskImage:"linear-gradient(to bottom,black 87%,transparent 100%)"}}/>}
  </>;
}

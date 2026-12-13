"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { roomIntro } from "@/lib/nubo-room-intro";
import { bindRoomYouTube, roomYouTube, type MediaCommand, type MediaResult } from "@/lib/nubo-room-youtube";
import type { NuboTextLanguage } from "@/lib/nubo-kiosk-language";
import styles from "./NuboRoomYouTube.module.css";

type Player = {
  playVideo(): void; pauseVideo(): void; destroy(): void; unMute(): void;
  isMuted(): boolean; getVolume(): number; setVolume(n: number): void;
};
type API = { Player: new(el: HTMLElement, options: object) => Player };
type Track = { videoId: string; title: string };
type Status = "idle" | "searching" | "loading" | "playing" | "paused" | "tap" | "failed" | "ended" | "notFound" | "stalled";

const labels = {
  zh: ["歌名、歌手或影片", "播放", "暫停", "繼續", "停止", "搜尋中…", "影片載入中…", "播放中", "已暫停", "請點播放開啟聲音", "無法在此播放", "播放完畢", "找不到可播放的影片，請換個名稱", "在 YouTube 開啟", "載入較久，可重試或在 YouTube 開啟"],
  en: ["Song, artist or video", "Play", "Pause", "Resume", "Stop", "Searching…", "Loading…", "Playing", "Paused", "Tap Play for sound", "Playback unavailable", "Ended", "No video found. Try another title.", "Open in YouTube", "Taking longer than usual. Retry or open in YouTube."],
  ja: ["曲名・歌手・動画", "再生", "一時停止", "再開", "停止", "検索中…", "読み込み中…", "再生中", "一時停止中", "再生をタップしてください", "再生できません", "終了", "別の名前で検索してください", "YouTube で開く", "読み込みに時間がかかっています。再試行するか、YouTube で開いてください。"],
  ko: ["곡명, 가수, 동영상", "재생", "일시정지", "계속", "중지", "검색 중…", "불러오는 중…", "재생 중", "일시정지됨", "재생을 눌러 주세요", "재생할 수 없습니다", "재생 종료", "다른 이름으로 검색해 주세요", "YouTube에서 열기", "로딩이 지연되고 있습니다. 다시 시도하거나 YouTube에서 여세요."],
  vi: ["Bài hát, nghệ sĩ hoặc video", "Phát", "Tạm dừng", "Tiếp tục", "Dừng", "Đang tìm…", "Đang tải…", "Đang phát", "Đã tạm dừng", "Chạm Phát để bật tiếng", "Không thể phát", "Đã hết", "Hãy thử tên khác", "Mở YouTube", "Đang tải chậm. Thử lại hoặc mở YouTube."],
};
const messages = {idle:0,searching:5,loading:6,playing:7,paused:8,tap:9,failed:10,ended:11,notFound:12,stalled:14};

// Reuse the script preloaded by NuboAudioPrimeGuard without replacing its callbacks.
async function youtubeAPI(signal: AbortSignal) {
  const url = "https://www.youtube.com/iframe_api";
  const api = () => (window as Window & { YT?: API }).YT;
  let script = document.querySelector<HTMLScriptElement>('script[src="'+url+'"]');
  if (!api()?.Player && !script) {
    script = document.createElement("script");
    script.src = url;
    script.async = true;
    document.head.appendChild(script);
  }
  for (let attempt=0; attempt<100 && !api()?.Player && !signal.aborted; attempt++) {
    await new Promise(resolve => window.setTimeout(resolve,80));
  }
  if (!api()?.Player && !signal.aborted) script?.remove();
  return api();
}

type Props = { room:string; language:NuboTextLanguage; inCall:boolean; hangUp?:()=>void };

export function NuboRoomYouTube({room,language,inCall,hangUp}:Props) {
  const call = useRef({inCall,hangUp});
  const stateChanged = useRef<(active:boolean)=>void>(()=>{});
  useLayoutEffect(()=>{
    call.current={inCall,hangUp};
    stateChanged.current(inCall);
  },[inCall,hangUp]);
  const [query,setQuery] = useState("");
  const [track,setTrack] = useState<Track|null>(null);
  const [status,setStatus] = useState<Status>("idle");
  const [miss,setMiss] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const copy = labels[language];

  useEffect(() => {
    let job: AbortController|undefined, player: Player|undefined;
    let pending: AbortController|undefined, channel="";
    let recent: Track[]=[];
    function cancelSearch() {
      pending?.abort();
      pending=undefined;
    }
    let talking=call.current.inCall, playWhenIdle=false, title="";
    const intro=roomIntro(()=>{
      if(talking && playWhenIdle && job) call.current.hangUp?.();
    });
    let watchdog = 0, ready = false, pauseRequested = false;
    let state: Status = "idle", lastQuery = "", started = 0;
    const show = (value:Status) => {
      state=value;
      if(["failed","notFound","ended","idle"].includes(value)){
        intro.cancel();
        playWhenIdle=false;
      }
      setStatus(value);
    };
    function clear() {
      cancelSearch();
      setMiss(false);
      recent=[]; channel="";
      job?.abort(); job=undefined;
      window.clearTimeout(watchdog);
      ready=false; pauseRequested=false; title="";
      try { player?.destroy(); } catch { /* A blocked iframe may already be gone. */ }
      player=undefined;
      host.current?.replaceChildren();
      setTrack(null);
      show("idle");
    }
    function resume(p:Player) {
      p.unMute();
      if (p.getVolume()===0) p.setVolume(50);
      p.playVideo();
    }
    // The player outlives voice calls. Never start or resume the iframe until
    // the console has released its microphone and rendered the idle state.
    function playIfIdle() {
      if (!playWhenIdle || talking || !ready || !player || !job) return;
      playWhenIdle=false;
      if (document.hidden || pauseRequested) {show("paused");return;}
      window.clearTimeout(watchdog);
      watchdog=window.setTimeout(()=>show("stalled"),14000);
      try { resume(player); } catch { window.clearTimeout(watchdog); show("tap"); }
    }
    function schedule(byVoice:boolean) {
      playWhenIdle=true;
      intro.cancel();
      if (!talking) playIfIdle();
      else if (byVoice) intro.request();
      else call.current.hangUp?.();
    }
    function enterCall() {
      if(talking) return;
      talking=true;
      // A search from a previous call must not hang up this new one.
      if (pending) {
        cancelSearch();
        if (!player) { clear();return; }
      }
      if (job && !pauseRequested && (state==="playing" || state==="loading")) {
        playWhenIdle=true;
        try { if(ready) player?.pauseVideo(); } catch { clear(); }
      }
    }
    stateChanged.current=(active)=>{
      if(active) {enterCall();return;}
      if(!talking) return;
      talking=false;
      intro.cancel();
      playIfIdle();
    };
    const phase=(event:Event)=>{
      const next=(event as CustomEvent).detail?.phase;
      if(next==="connecting") enterCall();
      if(talking) intro.phase(next);
    };
    window.addEventListener("nubo-voice-phase",phase);
    async function receive(cmd:MediaCommand,byVoice=false):Promise<MediaResult> {
      if(cmd.action==="stop"){
        const active=!!(job || pending);
        clear(); setQuery("");
        return {ok:active,status:active?"stopped":"inactive"};
      }
      if(cmd.action!=="play" && cmd.action!=="next"){
        cancelSearch();
        setMiss(false);
        if(!job || state==="failed" || state==="notFound") return {ok:false,status:"inactive"};
        pauseRequested=cmd.action==="pause";
        try {
          if (pauseRequested) {
            intro.cancel();
            playWhenIdle=false;
            if (ready && player) player.pauseVideo();
          } else if (player) schedule(byVoice);
        } catch { return {ok:false,status:"unavailable"}; }
        return {ok:true,status:pauseRequested?"pause_requested":"resume_requested",title};
      }
      const next=cmd.action==="next";
      if(next && !recent.length) return {ok:false,status:"inactive"};
      const query=cmd.action==="play" ? cmd.query :
        ((channel.replace(/\s*-\s*Topic$/i,"").trim() || lastQuery) + " 熱門歌曲").slice(0,160);
      if (!next && lastQuery===query && Date.now()-started<2200 &&
          (state==="searching" || state==="loading" || state==="playing")) {
        return {ok:true,status:state,...(title ? {title} : {})};
      }
      // Keep the paused iframe and its exact position until a replacement is available.
      cancelSearch();
      setMiss(false);
      intro.cancel();
      const previous=next ? recent : undefined;
      const current=pending=new AbortController();
      const {signal}=current;
      if(!player) {lastQuery=query;started=Date.now();show("searching");}
      function missed(){
        if (pending!==current) return;
        cancelSearch();
        if(player) setMiss(true);
        else show("notFound");
      }
      const timeout=window.setTimeout(missed,26000);
      signal.addEventListener("abort",()=>window.clearTimeout(timeout),{once:true});
      try {
        const response=await fetch("/api/room-youtube",{
          method:"POST",cache:"no-store",credentials:"same-origin",signal,
          headers:{"Content-Type":"application/json","X-Nubo-Voice-Room":room},
          body:JSON.stringify({query,previous}),
        });
        const item=await response.json();
        if (!response.ok || !item.ok || !/^[\w-]{11}$/.test(item.videoId)) throw Error();
        if(signal.aborted) return {ok:false,status:"cancelled"};
        const yt=await youtubeAPI(signal);
        if(signal.aborted || !host.current) return {ok:false,status:"cancelled"};
        if(!yt?.Player && player) throw Error("player_unavailable");
        window.clearTimeout(timeout);
        pending=undefined;
        clear();
        job=current;
        lastQuery=query; started=Date.now();
        title=String(item.title || query).slice(0,180);
        channel=String(item.channel||"").slice(0,100);
        const picked={videoId:item.videoId,title};
        recent=[picked,...(previous??[])].slice(0,8);
        setTrack(picked);
        show("loading");
        if(!yt?.Player) { show("failed");return {ok:false,status:"use_video_link"}; }
        const node=document.createElement("div");
        host.current.replaceChildren(node);
        const update=(next:Status)=>{
          if(signal.aborted) return;
          window.clearTimeout(watchdog);
          show(next);
        };
        const watchBuffer = () => {
          window.clearTimeout(watchdog);
          watchdog=window.setTimeout(()=>update(ready?"stalled":"failed"),14000);
        };
        watchBuffer();
        player=new yt.Player(node,{
          width:"100%",height:"100%",videoId:item.videoId,
          playerVars:{playsinline:1,controls:1,autoplay:0,origin:location.origin,rel:0},
          events:{
            onReady:()=>{
              if(signal.aborted) return;
              ready=true;
              window.clearTimeout(watchdog);
              if (pauseRequested || document.hidden) { playWhenIdle=false; update("paused"); return; }
              playIfIdle();
            },
            onStateChange:({data,target}:{data:number;target:Player})=>{
              if(signal.aborted) return;
              if(data===1) {
                if(document.hidden || talking) {
                  target.pauseVideo();
                  if(talking && !document.hidden && !playWhenIdle) {
                    pauseRequested=false;
                    schedule(false);
                  }
                  return;
                }
                pauseRequested=false;
                update(target.isMuted() || !target.getVolume() ? "tap":"playing");
              }
              if(data===3 && state!=="tap") { show("loading"); watchBuffer(); }
              if(data===2) update("paused");
              if(data===0) update("ended");
            },
            onAutoplayBlocked:()=>update("tap"),
            onError:()=>update("failed"),
          }
        });
        if(!pauseRequested && state!=="failed") schedule(byVoice);
        return {ok:true,status:"loading",title};
      } catch {
        if(signal.aborted) return {ok:false,status:"cancelled"};
        window.clearTimeout(timeout);
        if(pending===current) missed();
        else show("failed");
        return {ok:false,status:"unavailable"};
      }
    }
    const unbind=bindRoomYouTube(room,receive,()=>!!player && !!job && state!=="failed" && state!=="ended");
    const hidden=()=>{if(document.hidden) { if(job) void receive({action:"pause"}); else if(pending) clear(); }};
    document.addEventListener("visibilitychange",hidden);
    window.addEventListener("pagehide",clear);
    return ()=>{
      stateChanged.current=()=>{};
      window.removeEventListener("nubo-voice-phase",phase);
      unbind(); clear();
      document.removeEventListener("visibilitychange",hidden);
      window.removeEventListener("pagehide",clear);
    };
  },[room]);

  useEffect(()=>{
    if(track) host.current?.scrollIntoView({block:"nearest"});
  },[track]);
  const play=(action:string)=>void roomYouTube("control_youtube",{action},false);
  return <section className={styles.panel} data-room-youtube="true" aria-label="YouTube">
    <form onSubmit={e=>{
      e.preventDefault();
      if(query.trim()) { void roomYouTube("open_youtube",{query},false);setQuery(""); }
    }}>
      <span className={styles.brand} lang="en"><svg viewBox="0 0 28 20" width="24" height="18" aria-hidden="true">
        <rect x="0" width="28" height="20" rx="6" fill="#ff0033"/><path d="M11 5.5L19 10 11 14.5Z" fill="white"/>
      </svg>YouTube</span>
      <input aria-label={copy[0]} placeholder={copy[0]} type="search" value={query} maxLength={160} autoComplete="off"
        onChange={e=>setQuery(e.target.value)}/>
      <button type="submit" disabled={!query.trim()}>{copy[1]}</button>
    </form>
    {miss && <span role="status">{copy[messages.notFound]}</span>}
    {track && <strong dir="auto">{track.title}</strong>}
    <div ref={host} hidden={!track} className={styles.video} />
    {status!=="idle" && <div className={styles.controls}>
      <span role="status">{copy[messages[status]]}</span>
      {track && ["failed","tap","stalled"].includes(status) && <a target="_blank" rel="noopener noreferrer"
        href={"https://www.youtube.com/watch?v="+track.videoId} onClick={e=>{
          // Only a guest tap can leave the kiosk. Release the embed to avoid two audio sources.
          const url=e.currentTarget.href;
          play("stop");
          try {
            const bridge=(window as Window & {NuboNative?:{openExternalApp?:(url:string,label:string)=>boolean}}).NuboNative;
            if(bridge?.openExternalApp?.(url,"YouTube")===true) e.preventDefault();
          } catch { /* Use the standard link in Chrome and older WebViews. */ }
        }}>{copy[13]}</a>}
      {track && status==="playing" && <button type="button" onClick={()=>play("pause")}>{copy[2]}</button>}
      {track && ["paused","ended","tap","stalled"].includes(status) && <button type="button" onClick={()=>play("resume")}>{copy[status==="paused"?3:1]}</button>}
      <button type="button" onClick={()=>play("stop")}>{copy[4]}</button>
    </div>}
  </section>;
}

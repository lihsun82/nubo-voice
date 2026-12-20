"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { bridgeName, CounterGuide, counterEvent, nextAction, pageLabels, type GuideView } from "@/lib/jinxin-counter";
import styles from "./JinxinCounter.module.css";

type Props = {
  guide: CounterGuide;
  connected: boolean;
  play?: () => void;
  cue: (v:GuideView) => boolean | undefined;
  hangup: () => void;
  restart: () => void;
  enableVoice?: () => void;
  error?: string;
  demo?: boolean;
  target: string;
  silent?: boolean;
  trial?: boolean;
};
const none = () => null;

export function JinxinCounter(props: Props) {
  const view = useSyncExternalStore(props.guide.subscribe, props.guide.read, none);
  return view ? <Panel {...props} view={view}/> : null;
}

function Panel({view, guide, connected, cue, hangup, restart, enableVoice, play, error, demo, silent, trial, target}: Props & {view: GuideView}) {
  const panel = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [seconds, setSeconds] = useState(180);
  const [retry, setRetry] = useState(0);
  const [again, setAgain] = useState(0);
  const [withoutVoice, setWithoutVoice] = useState(false);
  useEffect(()=>{if (!view.stopped) setWithoutVoice(false);}, [view.stopped]);
  const [pending, setPending] = useState(true);
  const [present,setPresent]=useState(false);
  const [cueFailed, setCueFailed] = useState(false);
  const latest = useRef(cue);
  useEffect(() => { latest.current = cue; },[cue]);
  useEffect(() => {
    const dialog = panel.current!;
    dialog.showModal();
    return () => { dialog.close(); };
  },[]);
  useEffect(() => {
    const box = frame.current!;
    const origin = demo ? location.origin : new URL(target).origin;
    if(view.stopped)return;
    let nonce="";
    let pulse = 0, deadline = 0, retryFast=0;
    let lastSignal = 0;
    function transmit(type:"connect"|"disconnect"){
      if(!nonce || !box.contentWindow)return;
      box.contentWindow.postMessage({protocol:bridgeName,type,nonce},origin);
    }
    function connect() {
      clearTimeout(deadline);
      clearTimeout(retryFast);
      clearInterval(pulse);
      lastSignal=0;
      setPending(true);setPresent(false);setCueFailed(false);
      guide.screen(null,false);
      nonce=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,"0")).join("");
      const request=()=>{if(guide.active() && !document.hidden)transmit("connect");};
      request();
      retryFast=window.setTimeout(()=>{if(!lastSignal)request();},450);
      deadline=window.setTimeout(()=>setPending(false),6000);
      pulse=window.setInterval(()=>{
        if(!guide.active() || document.hidden)return;
        if(lastSignal && Date.now()-lastSignal>10500) {
          lastSignal=0;setPresent(false);setPending(false);guide.screen(null,false);
        }
        request();
      },3000);
    }
    function receive(e:MessageEvent) {
      const msg=counterEvent(e,box.contentWindow,origin,nonce);
      if(!msg || document.hidden || !guide.active())return;
      if(msg==="action"){guide.action();return;}
      if(msg==="present"){setPresent(true);return;}
      lastSignal=Date.now();clearTimeout(deadline);clearTimeout(retryFast);
      setPending(false);setPresent(true);guide.screen(msg);
    }
    window.addEventListener("message",receive);
    box.addEventListener("load",connect);
    connect();
    return ()=>{
      window.removeEventListener("message",receive);
      box.removeEventListener("load",connect);
      clearTimeout(deadline);clearTimeout(retryFast);clearInterval(pulse);
      transmit("disconnect");
    };
  },[guide,demo,retry,target,view.stopped]);
  useEffect(() => {
    const tick = () => setSeconds(Math.ceil(guide.remaining()/1000));
    tick();
    const id = window.setInterval(tick, 500);
    return () => clearInterval(id);
  }, [guide, view.stopped]);
  useEffect(() => {
    if (!connected || silent || view.stopped || !view.synced || !view.step || pending) return;
    // Let rapidly changing screens settle. The speech channel accepts only
    // the current allowlisted action and coalesces duplicates.
    const timer = window.setTimeout(() => {
      if (guide.active() && guide.read() === view) setCueFailed(!latest.current(view));
    },350);
    return () => clearTimeout(timer);
  },[guide, view, connected, pending, again, silent]);

  function exit() {
    if (guide.active()) hangup();
    guide.close();
  }
  function gesture(e: React.SyntheticEvent) {
    if (e.isTrusted && !("repeat" in e && e.repeat)) guide.action();
  }
  const idle = seconds < 31;
  const label = view.stopped ? "語音已關閉" : silent ? "僅看畫面 · 未收音" : connected ? "收音中" : "語音連線中";
  return <dialog ref={panel} className={styles.panel} aria-label="錦新館自助服務"
    onCancel={e=>{e.preventDefault(); if(guide.active()) hangup();}}
    onPointerDownCapture={gesture} onKeyDownCapture={gesture} onClickCapture={gesture}>
    <header className={styles.bar}>
      <strong>NUBO {trial && <small>{demo ? "模擬" : "測試"}</small>}</strong>
      <span role="status" className={styles.state} data-live={connected && !view.stopped && !silent}>{label}</span>
      {(trial || idle) && !view.stopped && <span className={styles.time} data-warn={idle}>閒置剩 {seconds} 秒</span>}
      <span className={styles.space}/>
      {enableVoice && !view.stopped && view.synced && <button onClick={enableVoice}>啟動語音引導</button>}
      {play && !view.stopped && <button onClick={play}>開啟聲音</button>}
      {view.stopped && withoutVoice && <button onClick={restart}>啟動語音</button>}
      {!view.stopped && !silent && <button onClick={hangup}>關閉收音</button>}
      <button onClick={exit}>結束並返回</button>
    </header>
    <div className={styles.content}>
      <iframe ref={frame} key={retry} title="錦新館自助機" referrerPolicy="no-referrer"
        allow="microphone 'none'; camera 'none'; geolocation 'none'"
        src={demo ? "/desk-guide/demo" : target}/>
      {view.stopped && !withoutVoice && <div className={styles.cover}>
        <strong>{error || (silent?"畫面測試已暫停":"已停止收音")}</strong>
        <p>操作進度以自助機為準。請勿重複付款或領卡。</p>
        <button onClick={restart}>{silent?"繼續畫面測試":"繼續語音引導"}</button>
        {!silent && <button onClick={()=>setWithoutVoice(true)}>只操作自助機</button>}
        <button onClick={exit}>返回 NUBO</button>
      </div>}
    </div>
    {!view.stopped && <footer className={styles.controls}>
      <div className={styles.cue} aria-live="polite">
        <b data-ok={view.synced && view.step!=="other"}>{view.synced && view.step ? (view.step==="other" ? "已連線 · 待辨識" : "已同步 · "+pageLabels[view.step]) : pending ? "正在連接自助機" : present ? "已連線 · 等待機台就緒" : "未同步 · 自動引導暫停"}</b>
        <span>{view.synced ? nextAction(view) : pending ? "等待自助機回報目前步驟…" : present ? "機台尚未顯示可辨識的步驟。請確認畫面已完成載入。" : "請確認館內網路與測試元件。連線恢復後會自動同步。"}</span>
        {cueFailed && <small>語音提示暫無法播放，請參考文字或直接詢問。</small>}
      </div>
      {!view.synced && !pending && <>
        <button onClick={()=>{if(confirm("只在畫面空白且尚未操作時重載。確定要重新開啟自助機？"))setRetry(x=>x+1)}}>重新載入</button>
      </>}
      {connected && view.synced && !silent && <button onClick={()=>setAgain(x=>x+1)}>再說一次</button>}
    </footer>}
  </dialog>;
}

"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { bridgeName, CounterGuide, counterEvent, isStep, nextAction, type GuideView } from "@/lib/jinxin-counter";
import styles from "./JinxinCounter.module.css";

type Props = {
  guide: CounterGuide;
  connected: boolean;
  play?: () => void;
  cue: (v:GuideView) => boolean | undefined;
  hangup: () => void;
  restart: () => void;
  error?: string;
  demo?: boolean;
  target: string;
  silent?: boolean;
  trial?: boolean;
};
const steps = [
  ["standby","待機"], ["home","選擇服務"], ["walkin","現場訂房"], ["checkin","入住"],
  ["scan","掃描入住 QR"], ["manual","手動查單"], ["order","住宿資料"], ["policy","住宿須知"],
  ["documents","選擇證件"], ["upload","上傳證件"], ["payment","確認房費"], ["invoice","發票"],
  ["contact","聯絡方式"], ["cardScan","領卡前掃碼"], ["cards","領取房卡"],
  ["dispensing","出卡中"], ["complete","入住完成"], ["help","需要協助"]
] as const;
const none = () => null;

export function JinxinCounter(props: Props) {
  const view = useSyncExternalStore(props.guide.subscribe, props.guide.read, none);
  return view ? <Panel {...props} view={view}/> : null;
}

function Panel({view, guide, connected, cue, hangup, restart, play, error, demo, silent, trial, target}: Props & {view: GuideView}) {
  const panel = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [seconds, setSeconds] = useState(180);
  const [retry, setRetry] = useState(0);
  const [again, setAgain] = useState(0);
  const [withoutVoice, setWithoutVoice] = useState(false);
  useEffect(()=>{if (!view.stopped) setWithoutVoice(false);}, [view.stopped]);
  const [pending, setPending] = useState(true);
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
    let nonce = "";
    let timer: number;
    let fallback: number;
    function connect() {
      clearTimeout(timer);
      clearInterval(fallback);
      setPending(true);
      guide.screen(null, false);
      nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2,"0")).join("");
      box.contentWindow?.postMessage({protocol:bridgeName,type:"connect",nonce},origin);
      timer = window.setTimeout(() => setPending(false), 5000);
      // Older SCI builds cannot report steps. A trusted action inside a
      // focused frame can still briefly activate its embedding window.
      fallback = window.setInterval(() => {
        if (document.activeElement === box && !document.hidden && navigator.userActivation?.isActive &&
            !guide.read()?.synced) guide.action();
      }, 350);
    }
    function receive(e:MessageEvent) {
      const msg = counterEvent(e, box.contentWindow, origin, nonce);
      if (!msg || document.hidden) return;
      if (msg === "action") { guide.action(); return; }
      clearTimeout(timer);
      clearInterval(fallback);
      setPending(false);
      guide.screen(msg);
    }
    window.addEventListener("message", receive);
    box.addEventListener("load", connect);
    connect();
    return () => {
      window.removeEventListener("message", receive);
      box.removeEventListener("load", connect);
      clearTimeout(timer);
      clearInterval(fallback);
    };
  }, [guide, demo, retry, target]);
  useEffect(() => {
    const tick = () => setSeconds(Math.ceil(guide.remaining()/1000));
    tick();
    const id = window.setInterval(tick, 500);
    return () => clearInterval(id);
  }, [guide, view.stopped]);
  useEffect(() => {
    if (!connected || silent || view.stopped || (!view.step && pending)) return;
    // Let rapidly changing screens settle. The speech channel accepts only
    // the current allowlisted action and coalesces duplicates.
    const timer = window.setTimeout(() => {
      if (guide.active() && guide.read() === view) setCueFailed(!latest.current(view));
    },400);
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
        <strong>{error || (silent?"模擬操作已暫停":"已停止收音")}</strong>
        <p>操作進度以自助機為準。請勿重複付款或領卡。</p>
        <button onClick={restart}>{silent?"繼續模擬操作":"繼續語音引導"}</button>
        {!silent && <button onClick={()=>setWithoutVoice(true)}>只操作自助機</button>}
        <button onClick={exit}>返回 NUBO</button>
      </div>}
    </div>
    {!view.stopped && <footer className={styles.controls}>
      <div className={styles.cue} aria-live="polite">
        <b>{view.synced ? "操作提示" : pending ? "正在連接自助機" : "未同步畫面 · 可選目前步驟"}</b>
        <span>{nextAction(view)}</span>
        {cueFailed && <small>語音提示暫無法播放，請參考文字或直接詢問。</small>}
      </div>
      {!view.synced && !pending && <>
        <select aria-label="我目前看到的畫面" value={view.step ?? ""} onChange={e=>{
          const step=e.currentTarget.value;
          if(isStep(step)) {guide.action(); guide.screen(step,false);}
        }}>
          <option value="" disabled>選擇目前步驟</option>
          {steps.map(([value, label])=><option key={value} value={value}>{label}</option>)}
        </select>
        <button onClick={()=>{if(confirm("只在畫面空白且尚未操作時重載。確定要重新開啟自助機？"))setRetry(x=>x+1)}}>畫面空白</button>
      </>}
      {connected && !silent && <button onClick={()=>setAgain(x=>x+1)}>再說一次</button>}
    </footer>}
  </dialog>;
}

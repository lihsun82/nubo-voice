"use client";

import { useEffect, useRef, useState } from "react";
import { DEFAULT_DELIVERY, DELIVERY, levelText, LIVE_MODEL, LIVE_OPTIONS, LIVE_SLIDERS, WEB_DEFAULTS, type WebVoiceSettings } from "@/lib/nubo-web-voice";
import { STUDIO, MANNER, CURVES, STYLE, SYLLABLES, NOTES, TIMBRES, type Studio, type Motif } from "@/lib/nubo-web-voice";
import { playMotif } from "@/lib/nubo-signature-tone";
import styles from "./WebVoice.module.css";

export default function WebVoice() {
  const [settings, setSettings] = useState<WebVoiceSettings | null>(null);
  const [saved, setSaved] = useState<WebVoiceSettings | null>(null);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const player=useRef<AbortController|null>(null);
  const [sample,setSample]=useState("zh");
  const [phase,setPhase]=useState("");
  const [message,setMessage]=useState("");
  const [previous,setPrevious]=useState<WebVoiceSettings|null>(null);
  useEffect(()=>{
    const hidden=()=>{if(document.hidden)player.current?.abort();};
    document.addEventListener("visibilitychange",hidden);
    return ()=>{document.removeEventListener("visibilitychange",hidden);player.current?.abort();};
  },[]);
  async function preview(choice:string) {
    if(!settings||!settings.enabled||player.current||saving)return;
    const controller=player.current=new AbortController();
    const signal=controller.signal;
    setMessage("");
    let ctx:AudioContext|undefined;
    try{
      if(choice==="motif"){
        setPhase("播放撥號旋律");
        await playMotif((settings.studio??STUDIO).motif,signal);
      } else {
        setPhase("生成試聽音訊…");
        ctx=new AudioContext({latencyHint:"playback"});
        const stop=()=>{if(ctx?.state!=="closed")void ctx?.close().catch(()=>{});};
        signal.addEventListener("abort",stop,{once:true});
        await ctx.resume();
        const r=await fetch("/api/admin/web-voice/preview",{method:"POST",cache:"no-store",redirect:"error",
          headers:{"Content-Type":"application/json","x-nubo-admin-action":"1"},
          body:JSON.stringify({settings,sample:choice}),signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])});
        if(!r.ok){setMessage((await r.json()).error||"未能試聽，請再試一次。");return;}
        const buffer=await ctx.decodeAudioData(await r.arrayBuffer());
        if(signal.aborted)return;
        const source=ctx.createBufferSource();
        source.buffer=buffer;
        source.connect(ctx.destination);
        setPhase(choice==="hum"?"播放即興哼唱":"播放迎賓語");
        await new Promise<void>(resolve=>{
          const done=()=>{source.disconnect();signal.removeEventListener("abort",done);resolve();};
          source.onended=done;signal.addEventListener("abort",done,{once:true});source.start();
        });
        signal.removeEventListener("abort",stop);
      }
      if(!signal.aborted)setMessage(choice==="hum"?"試聽完成。即興哼唱每次可能不同。":"試聽完成。");
    }catch{if(!signal.aborted)setMessage("無法播放，請確認音訊權限或稍後重試。");}
    finally {
      if(ctx && ctx.state!=="closed")void ctx.close().catch(()=>{});
      if(player.current===controller){player.current=null;setPhase("");if(signal.aborted)setMessage("已停止。");}
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    setStatus("");
    void fetch("/api/admin/web-voice", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok || !data.settings) throw new Error();
        setSaved(data.settings);
        setSettings(data.settings);
      }).catch(() => {
        if (!controller.signal.aborted) setStatus("無法讀取共用語音設定，請重新載入。");
      });
    return () => controller.abort();
  }, [attempt]);

  const dirty = JSON.stringify(settings) !== JSON.stringify(saved);

  // A second, open administrator screen should follow changes without
  // overwriting a local draft or racing a save in progress.
  useEffect(() => {
    if (dirty || saving || !saved) return;
    const controller = new AbortController();
    let busy = false;
    const refresh = async () => {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const response = await fetch("/api/admin/web-voice", { cache: "no-store", signal: controller.signal });
        if (!response.ok) return;
        const { settings: next } = await response.json();
        if (!controller.signal.aborted && next && JSON.stringify(next) !== JSON.stringify(saved)) {
          player.current?.abort();setPrevious(null);
          setSettings(next);
          setSaved(next);
          setStatus("已載入其他裝置儲存的設定。");
        }
      } catch { /* Keep the last confirmed values until the connection returns. */ }
      finally { busy = false; }
    };
    const timer = window.setInterval(refresh, 10_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [dirty, saved, saving]);

  async function save() {
    if (!settings || saving) return;
    setSaving(true);
    setStatus("");
    try {
      const response = await fetch("/api/admin/web-voice", {
        method: "PUT", headers: { "Content-Type": "application/json", "x-nubo-admin-action": "1" },
        body: JSON.stringify(settings), cache: "no-store", redirect: "error",
      });
      const data = await response.json();
      if (!response.ok || !data.settings) throw new Error(data.error || "儲存失敗。");
      setPrevious(saved);
      setSettings(data.settings);
      setSaved(data.settings);
      setStatus("已同步至 X1 與網頁版，下一通生效。");
    } catch (error) {
      setStatus(error instanceof Error && error.message.includes("。") ? error.message : "設定未儲存，請再試一次。");
    } finally { setSaving(false); }
  }

  if (!settings || !saved) return <div className={styles.panel}>
    <p role="status">{status || "正在讀取共用語音設定…"}</p>
    {status && <button type="button" onClick={() => setAttempt(n => n + 1)}>重新載入</button>}
  </div>;

  function change(patch: Partial<WebVoiceSettings>) {
    player.current?.abort();setMessage('');
    setSettings(old => old && ({ ...old, ...patch }));
    setStatus("");
  }

  const studio=settings.studio??STUDIO;
  const {hum,motif}=studio;
  const adjust=(p:Partial<Studio>)=>change({studio:{...studio,...p}});
  const tune=(p:Partial<Motif>)=>adjust({motif:{...motif,...p}});
  const sing=(p:Partial<Studio["hum"]>)=>adjust({hum:{...hum,...p}});
  const choices=(labels:Record<string,string>)=>Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>);
  const previewControl=(cmd:string,label:string)=>phase
    ? <button type="button" onClick={()=>player.current?.abort()}>■　停止試聽</button>
    : <button className={styles.listen} type="button" disabled={saving} onClick={()=>void preview(cmd)}>▶　{label}</button>;
  const feedback=<p className={styles.feedback} role="status">{phase||message}</p>;
  return <div className={styles.panel}>
    <div className={styles.heading}>
      <div><small>目前生效</small>
        <p className={styles.current}>{saved.enabled ? "GPT-Live 1.1　"+LIVE_OPTIONS[saved.voice] : "原有語音設定"}</p>
      </div>
      <span className={dirty?styles.pending:styles.synced}>{dirty?"尚未儲存":"已同步"}</span>
    </div>
    <p>櫃檯與客房共用聲線。先在本機試聽，儲存後從下一通開始套用，進行中的通話不受影響。</p>
    <fieldset disabled={saving} className={styles.grid}>
      <label>共用語音核心
        <select aria-label="共用語音核心" value={settings.enabled?LIVE_MODEL:"original"}
          onChange={e=>change({enabled:e.target.value===LIVE_MODEL})}>
          <option value={LIVE_MODEL}>GPT-Live 1.1</option><option value="original">沿用原有語音設定</option>
        </select>
      </label>
      {settings.enabled && <label>聲線 · {Object.keys(LIVE_OPTIONS).length} 款
        <select aria-label="共用聲線" value={settings.voice} onChange={e=>change({voice:e.target.value as WebVoiceSettings["voice"]})}>
          {choices(LIVE_OPTIONS)}
        </select></label>}
    </fieldset>
    {settings.enabled && <>
      <div className={styles.monitor}>
        <div className={styles.presets}>
          <label>說話風格
            <select value={studio.manner} onChange={e=>adjust({manner:e.target.value as Studio["manner"]})} disabled={saving}>{choices(MANNER)}</select>
          </label>
          <label>品牌讀音
            <select disabled={saving} value={studio.brand} onChange={e=>adjust({brand:e.target.value as Studio["brand"]})}>
              {choices({auto:"沿用原讀音",syllables:"Nu-bo（努波）",spell:"逐字母 N U B O"})}
            </select>
          </label>
          <label>迎賓試聽語言
            <select value={sample} onChange={e=>{player.current?.abort();setSample(e.target.value);setMessage("");}}>
              {choices({zh:"國語",nan:"台語",en:"英語",ja:"日語",ko:"韓語",vi:"越南語"})}
            </select>
          </label>
        </div>
        <div className={styles.player}>{previewControl(sample,"試聽迎賓語")}
          <p>只在本機播放，不收音、不儲存。語音和哼唱試聽會使用 API 額度。語言選擇只影響試聽。</p>
        </div>
        {feedback}
      </div>
      <fieldset disabled={saving} className={styles.tuning}>
        <h3>聲音微調</h3>
        <p>語速、音高與語氣透過指令引導。數值代表相對聽感，實際音高與速度會隨內容變化。</p>
        <div className={styles.grid}>
          {LIVE_SLIDERS.map(({key,label,min,max,step})=>
            <label key={key}><span>{label}<output>{key==="speed"?settings[key].toFixed(2)+" ×":settings[key]}</output></span>
              <input type="range" min={min} max={max} step={step} value={settings[key]} aria-label={label}
                onChange={e=>change({[key]:e.target.valueAsNumber})}/>
            </label>)}
        </div>
      </fieldset>
      <details className={styles.advanced} data-block="delivery">
        <summary>語氣與口音　<small>8 項</small></summary>
        <fieldset className={styles.tuning} disabled={saving}>
          <p>中央沿用原設定。台灣口音只影響華語。</p>
          <div className={styles.grid}>
            {DELIVERY.map(item=><Level key={item.key} item={item} value={settings.delivery[item.key]}
              change={value=>change({delivery:{...settings.delivery,[item.key]:value}})}/>)}
          </div>
          <div className={styles.actions}><button type="button" onClick={()=>change({delivery:DEFAULT_DELIVERY})}>重設進階語氣</button></div>
        </fieldset>
      </details>
      <details className={styles.advanced}>
        <summary>音色與語調　<small>10 項</small></summary>
        <fieldset className={styles.tuning} disabled={saving}>
          <p>發聲力度調整說話方式，裝置喇叭音量維持不變。</p>
          <div className={styles.grid}>
            {STYLE.map(item=><Level key={item.key} item={item} value={studio.style[item.key]}
              change={value=>adjust({style:{...studio.style,[item.key]:value}})}/>)}
          </div>
          <div className={styles.actions}><button type="button" onClick={()=>adjust({style:STUDIO.style})}>重設音色與語調</button></div>
        </fieldset>
      </details>
      <details className={styles.advanced}>
        <summary>接話時機　<small>櫃檯與客房分開設定</small></summary>
        <fieldset className={styles.tuning} disabled={saving}>
          <p>快速接話可能打斷尚未說完的旅客。原設定為櫃檯多等一下，客房標準。</p>
          <div className={styles.grid}>
            {(["desk","room"] as const).map(key=><label key={key}>{key==="desk"?"櫃檯":"客房與管理員"}
              <select value={studio[key]} onChange={e=>adjust({[key]:e.target.value})}>
                {choices({low:"多等一下",medium:"標準",high:"快速接話"})}
              </select></label>)}
          </div>
        </fieldset>
      </details>
      <details className={styles.advanced}>
        <summary>即興哼唱與短歌　<small>{hum.enabled?"旅客提出要求時":"未啟用"} · 實驗功能</small></summary>
        <fieldset disabled={saving} className={styles.tuning}>
          <p>開啟後，旅客說「唱首歌」時試唱一句原創短歌，說「哼一段」時才使用下方音節。試聽只示範哼唱。迎賓不主動唱，實際音高、節拍和長度可能有差異。</p>
          <div className={styles.grid}>
            <label>旅客通話
              <select value={+hum.enabled} onChange={e=>sing({enabled:e.target.value==="1"})}>
                <option value="0">不加入哼唱或短歌指令</option><option value="1">旅客明確要求時才哼唱或唱短歌</option>
              </select></label>
            <label>旋律走向<select value={hum.shape} onChange={e=>sing({shape:e.target.value as typeof hum.shape})}>{choices(CURVES)}</select></label>
            <label>哼唱音節<select value={hum.syllable} onChange={e=>sing({syllable:e.target.value as typeof hum.syllable})}>{choices(SYLLABLES)}</select></label>
            <label>目標長度<select value={hum.seconds} onChange={e=>sing({seconds:Number(e.target.value)})}>{[1,2,3,4,5].map(n=><option value={n} key={n}>約 {n} 秒</option>)}</select></label>
          </div>
        </fieldset>
        <div className={styles.player}>{previewControl("hum","試聽即興哼唱")}{feedback}</div>
      </details>
      <details className={styles.advanced}>
        <summary>品牌旋律　<small>{motif.enabled?"手動撥號音":"保留原撥號音"} · 本機合成</small></summary>
        <fieldset className={styles.tuning} disabled={saving}>
          <p>編排 2 至 8 個八分音符，試聽不使用 API。啟用後取代手動撥號時的兩聲鈴響。鏡頭迎賓與語音喚醒不播放。</p>
          <div className={styles.grid}>
            <label>手動撥號音<select value={+motif.enabled} onChange={e=>tune({enabled:e.target.value==="1"})}>
              <option value="0">保留原本兩聲鈴響</option><option value="1">使用下方旋律</option>
            </select></label>
            <label>樂器音色<select value={motif.timbre} onChange={e=>tune({timbre:e.target.value as Motif["timbre"]})}>{choices(TIMBRES)}</select></label>
          </div>
          <div className={styles.notes}>{motif.notes.map((note,i)=><label key={i}>音 {i+1}
            <select aria-label={"第 "+(i+1)+" 個音"} value={note} onChange={e=>tune({notes:motif.notes.map((n,j)=>j===i?+e.target.value:n)})}>
              {NOTES.map((name,k)=><option key={name} value={k}>{name}</option>)}
            </select></label>)}</div>
          <div className={styles.actions}>
            <button type="button" disabled={motif.notes.length>=8} onClick={()=>tune({notes:[...motif.notes,7]})}>＋ 加一音</button>
            <button type="button" disabled={motif.notes.length<=2} onClick={()=>tune({notes:motif.notes.slice(0,-1)})}>－ 減一音</button>
            <button type="button" onClick={()=>tune({...STUDIO.motif,enabled:motif.enabled})}>重設旋律</button>
          </div>
          <div className={styles.grid}>
            <label><span>速度<output>{motif.bpm} 拍／分</output></span><input type="range" min={80} max={180} value={motif.bpm} aria-label="旋律速度" onChange={e=>tune({bpm:e.target.valueAsNumber})}/></label>
            <label><span>音量<output>{motif.volume}%</output></span><input type="range" min={1} max={100} value={motif.volume} aria-label="旋律音量" onChange={e=>tune({volume:e.target.valueAsNumber})}/></label>
          </div>
        </fieldset>
        <div className={styles.player}>{previewControl("motif","試聽品牌旋律")}{feedback}</div>
      </details>
    </>}
    <div className={styles.footer}>
      <p role="status">{status || (dirty?"草稿僅在本頁。儲存後會同步套用到櫃檯和客房。":"已載入儲存的設定。")}</p>
      <button type="button" className={styles.save} disabled={!dirty||saving||!!phase} onClick={()=>void save()}>{saving?"儲存中…":"儲存並同步至 X1 和網頁版"}</button>
      <div className={styles.actions}>
        <button type="button" disabled={saving||!dirty} onClick={()=>change(saved)}>捨棄草稿</button>
        {previous && <button type="button" disabled={saving} onClick={()=>change(previous)}>載入前一次設定</button>}
        <button type="button" disabled={saving} onClick={()=>change(WEB_DEFAULTS)}>載入預設值</button>
        <a href="/">開啟 NUBO 首頁</a>
      </div>
    </div>
  </div>;
}

function Level({item,value,change}:{item:{label:string;low:string;high:string};value:number;change:(v:number)=>void}) {
  const text=levelText(value,item.low,item.high);
  return <label><span>{item.label}<output>{text}</output></span>
    <input aria-label={item.label} aria-valuetext={text} type="range" min={-2} max={2} value={value} onChange={e=>change(e.target.valueAsNumber)}/>
    <span className={styles.ends}><small>{item.low}</small><small>{item.high}</small></span>
  </label>;
}

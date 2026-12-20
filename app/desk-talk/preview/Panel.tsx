"use client";
import {useVoicePreview} from "./app/admin/VoicePreview";
import {sampleSettings} from "./settings";
import styles from "./app/admin/WebVoice.module.css";
export default function Panel(){
  const preview=useVoicePreview(sampleSettings,false,(_,id,signal)=>location.search==="?empty=1"?
    Promise.resolve(new Response(new Uint8Array(0),{headers:{"Content-Type":"audio/pcm"}})):fetch("/desk-talk/preview/audio",{
    method:"POST",cache:"no-store",credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",signal,
    headers:{"X-Nubo-Desk-Trial":location.hash.slice(1),"X-Nubo-Web-App":"1","X-Nubo-Preview":id,Accept:"audio/pcm"}
  }));
  return <main style={{background:"#0b1427",minHeight:"100dvh",color:"#f6faff",padding:"44px 20px",fontFamily:"system-ui"}}>
    <section className={styles.panel} style={{maxWidth:720,margin:"0 auto"}}>
      <h1 style={{fontSize:24,margin:0}}>NUBO 語音試聽</h1>
      <p>GPT-Live 1.1　Sol 風格 · Gleam 女聲</p>
      <div className={styles.monitor}>
        <h3>迎賓語 · 國語</h3>
        <div className={styles.player}>{preview.control("zh","試聽迎賓語")}</div>
        {preview.feedback("zh")}
      </div>
      <div className={styles.monitor}>
        <h3>即興哼唱 · 高低交替</h3>
        <div className={styles.player}>{preview.control("hum","試聽即興哼唱")}</div>
        {preview.feedback("hum")}
      </div>
      <p>試聽不開啟鏡頭或麥克風。新音訊會使用語音額度，重播只使用本頁暫存。</p>
    </section>
  </main>;
}

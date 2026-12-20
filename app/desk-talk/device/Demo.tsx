"use client";
import Panel from "./DeskFaceAutoWakeSwitch";
import { PAIRING_EVENT } from "./DeskVisionStatus";
import {simulatePair,type State} from "./sim";
export default function Demo(){
 function select(state:State){simulatePair(state);window.dispatchEvent(new Event(PAIRING_EVENT));}
 return <main style={{maxWidth:840,background:"#152039",color:"#e3f0f4",margin:"auto",padding:20,display:"grid",gap:12}}>
 <h1>櫃檯配對顯示測試</h1><small>使用模擬資料，不會配對、存檔或開啟鏡頭及麥克風。</small>
 <div style={{display:"flex",gap:12,flexWrap:"wrap"}} id="pairing">
 <button onClick={()=>select("unpaired")}>模擬未配對</button>
 <button onClick={()=>select("desk")}>模擬配對完成</button>
 <button onClick={()=>select("room")}>模擬客房</button>
 <button onClick={()=>select("unknown")}>模擬讀取失敗</button>
 </div>
 <Panel/>
 </main>
}
"use client";
import {createContext,useContext,useEffect,useMemo,useState,type ReactNode} from "react";
import {useNuboKioskLanguage} from "@/lib/nubo-kiosk-language";

type Display=(s:string)=>string;
const unchanged:Display=s=>s;
const DeskText=createContext<Display>(unchanged);
export function useDeskText(){return useContext(DeskText)}

// Work on the current full caption so a word split across deltas still has
// context. The source, booking links and original tool arguments stay intact.
export function deskDisplay(language:string,convert:Display):Display{
  if(language!=="zh")return unchanged;
  return s=>s.replace(/https?:\/\/[^\s，。！？、]+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}々ー]+/gu,
    part=>/^https?:|[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(part)?part:convert(part));
}

export function NuboDeskText({children}:{children:ReactNode}){
  const {voiceLanguage}=useNuboKioskLanguage();
  const [convert,setConvert]=useState<Display|null>(null);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let live=true,retry=0;
    function load(attempt:number){
      void import("@/lib/nubo-zh-tw").then(m=>{
        if(live){setConvert(()=>m.toTraditional);setFailed(false)}
      }).catch(()=>{
        if(!live)return;
        if(attempt<2)retry=window.setTimeout(()=>load(attempt+1),800*(attempt+1));
        else setFailed(true);
      });
    }
    load(0);
    return ()=>{live=false;clearTimeout(retry)};
  },[]);
  const display=useMemo(()=>deskDisplay(voiceLanguage,convert??(()=>failed?"繁體字幕載入失敗，請重新整理":"…")),[voiceLanguage,convert,failed]);
  return <DeskText.Provider value={display}>{children}</DeskText.Provider>;
}

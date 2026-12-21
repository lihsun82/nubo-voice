// Temporary integration test for this trial. Only two pre-generated speech
// samples are accepted. No arbitrary destination, user recording, or staff access.
import {chromium,type Browser} from "playwright-core";
import chrome,{inflate} from "@sparticuz/chromium";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {createHash} from "node:crypto";
import {writeFile,mkdtemp,rm} from "node:fs/promises";
import {gunzipSync} from "node:zlib";
import {allow,budget,headers,empty} from "../access";
export const runtime="nodejs";
const digest=(input:string|Buffer)=>createHash("sha256").update(input).digest("hex");
const permitted=budget(3,3600_000,45000);
const target="https://nubo-jinxin-voice-test-testing.up.railway.app/desk-lookup/live";
export async function POST(req:Request){
  if(!allow(req,840000) || Date.now()>Date.parse("2026-12-21T14:55:00+08:00") ||
    digest(req.headers.get("x-trial-qa")||"")!=="12f439eee1f407891385ab883f9e4369cdd6a603f521a6118803830d63134d12")return empty(403);
  const body=await req.json().catch(()=>null);
  if(typeof body?.clip!=="string"||body.clip.length>800000)return empty(400);
  const audio=Buffer.from(body.clip,"base64");
  if(!["13cbb36f1e2c571b83e99e303a8070a518bffd31d6a85a6b90a90d10844f42dd","702a9fe466c21cdf0a84c3d8b38dde734d4beacd8cc46c09380daf595e75f654"].includes(digest(audio)))return empty(400);
  if(!permitted())return empty(429);
  const dir=await mkdtemp(join(tmpdir(),"guest-qa-"));
  const file=join(dir,"voice.wav");
  let browser:Browser|undefined;
  const close=()=>{void browser?.close().catch(()=>{});};
  const outcomes=new Set<string>();
  const events:string[]=[];
  try {
    await writeFile(file,gunzipSync(audio,{maxOutputLength:5100000}),{mode:0o600});
    const [executablePath,root]=await Promise.all([chrome.executablePath(),inflate(
      join(process.cwd(),"node_modules","@sparticuz","chromium","bin","al2023.tar.br"))]);
    browser=await chromium.launch({executablePath,timeout:7000,headless:true,env:{LANG:"en_US.UTF-8",LD_LIBRARY_PATH:join(root,"lib")},
      args:["--disable-gpu","--disable-dev-shm-usage","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--use-file-for-fake-audio-capture="+file+"%noloop"]});
    req.signal.addEventListener("abort",close,{once:true});
    const tab=await browser.newPage({viewport:{width:414,height:875},serviceWorkers:"block"});
    tab.on("response",res=>{
      const url=new URL(res.url());
      if(url.pathname.startsWith("/desk-lookup/"))events.push(url.pathname+" "+res.status());
    });
    tab.on("pageerror",()=>events.push("pageerror"));
    await tab.goto(target+"#"+req.headers.get("x-nubo-desk-trial"),{waitUntil:"domcontentloaded",timeout:12000});
    if(tab.url().split("#")[0]!==target)return empty(502);
    await tab.getByRole("button",{name:"開始語音查房"}).click({timeout:15000});
    const start=Date.now();
    let previous="",spoken="",confirmedAt=0;
    while(!req.signal.aborted && Date.now()-start<39300){
      const state=await tab.evaluate(()=>{
        const voice=document.querySelector("audio");
        return {actor:document.querySelector("img[data-nubo-look]")?.getAttribute("data-nubo-look"),
          status:document.querySelector("[role=status]")?.textContent,
          ok:!!document.querySelector("[data-confirmed=true]"),
          words:document.querySelector("main section div + div:not([data-confirmed]):not([data-check]) + div:not([data-confirmed])")?.textContent||"",
          output:!!voice && !voice.paused && voice.currentTime>0,
          text:(document.querySelector("main")?.textContent||"").slice(0,450)};
      });
      if(previous!==state.status){events.push(Math.round((Date.now()-start)/100)+"ds "+state.status);previous=state.status||"";}
      if(state.output)outcomes.add("remote-audio");
      if(state.text.includes("您　"))outcomes.add("guest-speech");
      if(state.actor==="checking")outcomes.add("headset");
      if(state.ok){outcomes.add("fresh-pms");if(!confirmedAt)confirmedAt=Date.now();if(state.words.includes("NUBO"))spoken=state.words.slice(-100);}
      if(state.ok && state.actor==="standby")outcomes.add("front-again");
      if(state.ok && state.status==="NUBO 正在回覆" && state.output)outcomes.add("spoken-answer");
      if((outcomes.has("spoken-answer") && state.status==="麥克風已開啟" && Date.now()-confirmedAt>8500 && /(?:智享|臻選|智選|雙人|雙床|double|available|符合)/i.test(spoken)) ||
         (Date.now()-start>2500 && state.status==="麥克風未開啟"))break;
      await tab.waitForTimeout(110);
    }
    const last=(await tab.locator("main").textContent()||"").slice(0,430);
    const stop=tab.getByRole("button",{name:/結束語音|取消連線/});
    if(await stop.count())await stop.click({timeout:1500});
    return Response.json({events,outcomes:[...outcomes],last,spoken},{headers});
  }catch{return Response.json({events,outcomes:[...outcomes],interrupted:true},{headers,status:502});}
  finally{
    req.signal.removeEventListener("abort",close);
    await browser?.close().catch(()=>{});
    await rm(dir,{recursive:true,force:true});
  }
}

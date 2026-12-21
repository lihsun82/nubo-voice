// Temporary synthetic integration run. Fixed destination, no guest device,
// camera, microphone signal, uploaded media or arbitrary input accepted.
import {chromium,type Browser} from "playwright-core";
import chrome,{inflate} from "@sparticuz/chromium";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {authorized,headers,empty} from "../access";
export const runtime="nodejs";
const target="https://nubo-jinxin-voice-test-testing.up.railway.app/desk-start";
let left=6,busy=false;
export async function POST(req:Request){
  if(!authorized(req) || Date.now()>Date.parse("2026-12-22T05:30:00+08:00") ||
     createHash("sha256").update(req.headers.get("x-trial-qa")||"").digest("hex")!=="e0292af6a27270232686e8d35440dc400e93cfcd173e60dfe21dbd7ab8df5e3e")return empty(403);
  if(busy||left<=0)return empty(429);
  busy=true;--left;
  let browser:Browser|undefined;
  const events:string[]=[];
  const close=()=>{void browser?.close().catch(()=>{});};
  try{
    const [executablePath,root]=await Promise.all([chrome.executablePath(),inflate(
      join(process.cwd(),"node_modules","@sparticuz","chromium","bin","al2023.tar.br"))]);
    browser=await chromium.launch({executablePath,timeout:9000,headless:true,env:{LANG:"en_US.UTF-8",LD_LIBRARY_PATH:join(root,"lib")},
      args:["--disable-gpu","--disable-dev-shm-usage","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]});
    req.signal.addEventListener("abort",close,{once:true});
    const tab=await browser.newPage({viewport:{width:390,height:840},serviceWorkers:"block"});
    tab.on("response",res=>{
      const p=new URL(res.url()).pathname;
      if(p==="/desk-start/session"||p==="/desk-start/portrait"||p.startsWith("/desk-face/"))events.push(p.split("/").pop()+" "+res.status()+" "+Math.round(res.request().timing().responseStart));
    });
    tab.on("pageerror",()=>events.push("page-error"));
    const url=target+(req.headers.get("x-check-variant")==="reference"?"?baseline=1":"");
    const mock=false;
    // A fixed network profile for paired cold-load comparisons, same browser,
    // origin, camera and real voice. Never used by a guest tab.
    const network=await tab.context().newCDPSession(tab);
    await network.send("Network.enable");
    await network.send("Network.emulateNetworkConditions",{offline:false,latency:120,downloadThroughput:-1,uploadThroughput:-1});
    await tab.goto(url+"#"+req.headers.get("x-nubo-desk-trial"),{waitUntil:"domcontentloaded",timeout:13000});
    if(tab.url().split("#")[0]!==url)return empty(502);
    await tab.locator("button:enabled").first().waitFor({timeout:10000});
    await tab.waitForTimeout(1700);
    // The test tab's own V5 renderer is the only synthetic subject. Data
    // stays in this browser process and is discarded when the test ends.
    const png=await tab.locator(".ns-portrait iframe").screenshot({timeout:3000});
    await tab.evaluate(async ({src})=>{
      const pic=new Image();pic.src=src;await pic.decode();
      const canvas=document.createElement("canvas");canvas.width=320;canvas.height=240;
      const ctx=canvas.getContext("2d")!;
      const draw=()=>{ctx.fillStyle="#263337";ctx.fillRect(0,0,320,240);
        ctx.drawImage(pic,-20+Math.sin(performance.now()/240)*12,0,360,360);};
      draw();window.setInterval(draw,65);
      const gum=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia=async c=>{
        if(c?.video)return canvas.captureStream(12);
        const s=await gum(c);
        s.getAudioTracks().forEach(t=>{t.enabled=false;});
        return s;
      };
      const Base=window.RTCPeerConnection;
      window.RTCPeerConnection=class extends Base{
        constructor(...args:ConstructorParameters<typeof Base>){
          super(...args);
          document.body.dataset.peers=String(1+Number(document.body.dataset.peers||0));
        }
      };
    },{src:"data:image/png;base64,"+png.toString("base64")});
    await tab.getByRole("button",{name:"開始迎賓測試"}).click({timeout:3500});
    await tab.locator(".ns-metrics[data-sound]").waitFor({timeout:13500}).catch(()=>{});
    const state=await tab.evaluate(()=>{
      const audio=document.querySelector("audio");
      return {status:document.querySelector('[role="status"]')?.textContent,
        times:{...document.querySelector<HTMLElement>(".ns-metrics")?.dataset},
        peers:document.body.dataset.peers,output:!!audio && !audio.paused && !audio.muted && audio.currentTime>0,
        narrow:document.documentElement.scrollWidth<=innerWidth,
        workerMs:Math.round(performance.getEntriesByType("resource").find(r=>r.name.includes("/engine/start-v1.js"))?.duration||0)};
    });
    const stop=tab.getByRole("button",{name:"結束測試"});
    if(await stop.count())await stop.click({timeout:2000});
    const stopped=await tab.evaluate(()=>!document.querySelector("audio")?.srcObject && !document.querySelector("video")?.srcObject);
    return Response.json({events,state,stopped,mock},{headers});
  }catch{return Response.json({events,interrupted:true},{headers,status:502});}
  finally{req.signal.removeEventListener("abort",close);await browser?.close().catch(()=>{});busy=false;}
}

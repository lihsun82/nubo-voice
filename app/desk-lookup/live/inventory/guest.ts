import {join} from "node:path";
import type {Query} from "./model";
import type {Browser} from "playwright-core";

// One private, unpaired browser per trial query. Use the hotel's public
// guest view only. The browser handles Origin, Fetch Metadata and TLS.
// No account cookies, PMS secrets, device identity or links from the model.
const home="https://nubo.ainubo.com/";
const view="application/vnd.nubosci.room-types.v1+json";
let runtime:Promise<{executablePath:string;lib:string}>|undefined;
async function prepare(){
  const {default:chrome,inflate}=await import("@sparticuz/chromium");
  const [executablePath,folder]=await Promise.all([chrome.executablePath(),inflate(
    join(process.cwd(),"node_modules","@sparticuz","chromium","bin","al2023.tar.br")
  )]);
  return {executablePath,lib:join(folder,"lib")};
}

export async function guestInventory(query:Query,signal:AbortSignal):Promise<unknown>{
  const endpoint=home+(query.kind==="stay"?"api/pms/v1/availability":"api/pms/v1/rest-availability");
  let browser:Browser|undefined;
  let stage="prepare";
  const close=()=>{void browser?.close().catch(()=>{});};
  try {
    signal.throwIfAborted();
    runtime??=prepare().catch(err=>{runtime=undefined;throw err;});
    const [{executablePath,lib},{chromium}]=await Promise.all([runtime,import("playwright-core")]);
    signal.throwIfAborted();
    stage="launch";
    browser=await chromium.launch({executablePath,headless:true,timeout:7000,
      env:{LD_LIBRARY_PATH:lib,LANG:"en_US.UTF-8",TZ:"Asia/Taipei"},
      args:["--disable-gpu","--disable-dev-shm-usage"]});
    signal.addEventListener("abort",close,{once:true});
    signal.throwIfAborted();
    const ctx=await browser.newContext({permissions:[],serviceWorkers:"block",acceptDownloads:false});
    const page=await ctx.newPage();
    let opened=false,read=false;
    const payload=JSON.stringify(query.body);
    await ctx.route("**/*",route=>{
      const r=route.request();
      if(!opened && r.url()===home && r.method()==="GET" && r.isNavigationRequest()){
        opened=true;
        return route.continue();
      }
      if(opened && !read && r.url()===endpoint && r.method()==="POST" && r.postData()===payload &&
          r.headers().accept===view && !r.headers().authorization){
        read=true;
        return route.continue();
      }
      return route.abort();
    });
    stage="guest";
    const nav=await page.goto(home,{waitUntil:"domcontentloaded",timeout:6500});
    if(!nav?.ok() || page.url()!==home || !await page.locator("main.nubo-guest-shell").count())return null;
    stage="availability";
    const result=await page.evaluate(async ({endpoint,view,payload})=>{
      const res=await fetch(endpoint,{method:"POST",cache:"no-store",credentials:"omit",redirect:"error",
        headers:{"Content-Type":"application/json",Accept:view},body:payload,signal:AbortSignal.timeout(8500)});
      if(!res.ok || !res.headers.get("content-type")?.includes("application/json") ||
          Number(res.headers.get("content-length"))>65536)return {status:res.status,raw:""};
      return {status:res.status,raw:(await res.text()).slice(0,65537)};
    },{endpoint,view,payload});
    if(!read || !result.raw || result.raw.length>65536){
      console.warn("[inventory-trial] guest view",result.status);
      return null;
    }
    return JSON.parse(result.raw);
  }catch{
    if(!signal.aborted)console.warn("[inventory-trial] guest view unavailable",stage);
    return null;
  }finally{
    signal.removeEventListener("abort",close);
    await browser?.close().catch(()=>{});
  }
}

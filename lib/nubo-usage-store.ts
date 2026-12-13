import {createHash} from "node:crypto";
import path from "node:path";
import type { UsageSource } from "./nubo-device-info.ts";
import {taipeiTime,topics,type Daily,type Measure} from "./nubo-usage.ts";
import {readJson,writeJson} from "./json-store.ts";

const dir=process.env.NUBO_DATA_DIR||path.join(process.cwd(),"data");
const counts=path.join(dir,"nubo-usage-days.json");
const labels=path.join(dir,"nubo-equipment.json");
const day=86400000;
export function sourceKey(id:string) {
  return createHash("sha256").update("nubo-usage-v1:"+id).digest("hex").slice(0,16);
}
export function parseReport(raw:unknown) {
  if(!raw || typeof raw!=="object" || Array.isArray(raw) || Object.keys(raw).length!==2) return null;
  const {event,metric}=raw as Record<string,unknown>;
  if(typeof event!=="string" || !/^[a-f0-9]{32}$/.test(event) || typeof metric!=="string" ||
      (metric!=="call" && !Object.hasOwn(topics,metric))) return null;
  return {event,metric:metric as Measure};
}
type Stored = {days:Daily[]; recent:{hash:string; until:number}[]};
const fresh = (rows:Daily[],now:number) => {
  const first=taipeiTime(now-29*day).date;
  return rows.filter(row=>row.date>=first && row.date<=taipeiTime(now).date);
};
export async function readDays(now=Date.now()){
  return fresh((await readJson<Stored>(counts,{days:[],recent:[]})).days,now);
}
// The app has a single writer replica and a persistent volume. Serialize read/modify/write,
// including retries, and never hold up a voice response on this queue.
let queue=Promise.resolve();
function enqueue<T>(job:()=>Promise<T>) {
  const task=queue.then(job);
  queue=task.then(()=>{},()=>{});
  return task;
}
export function recordMetric(src:UsageSource,event:string,metric:Measure,now=Date.now()){
  return enqueue(async()=>{
    const key=sourceKey(src.id);
    const hash=sourceKey(key+event);
    const {date,hour}=taipeiTime(now);
    const store=await readJson<Stored>(counts,{days:[],recent:[]});
    const days=fresh(store.days,now);
    const recent=store.recent.filter(row=>row.until>now);
    if(recent.some(row=>row.hash===hash)) return "duplicate";
    let item=days.find(row=>row.key===key && row.date===date);
    if(!item) {
      item={key,role:src.role,room:src.roomNumber,date,counts:{},hourly:Array(24).fill(0)};
      days.push(item);
    }
    const n=item.counts[metric]??0;
    if(n>=5000) return "limited";
    item.counts[metric]=n+1;
    if(metric!=="call") item.hourly[hour]++;
    recent.push({hash,until:now+90000});
    await writeJson(counts,{days,recent:recent.slice(-1500)});
    return "saved";
  });
}

type Label = {brand:string;model:string};
export function readLabels(){return readJson<Record<string,Label>>(labels,{});}
export function changeLabel(key:string, brand:string,model:string) {
  return enqueue(async()=>{
    const data=await readLabels();
    if(!brand&&!model) delete data[key];
    else data[key]={brand,model};
    await writeJson(labels,data);
  });
}

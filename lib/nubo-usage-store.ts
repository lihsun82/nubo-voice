import {createHash, randomBytes} from "node:crypto";
import {chmodSync,existsSync,mkdirSync,readFileSync,readdirSync,statfsSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import path from "node:path";
import type {UsageSource} from "./nubo-device-info.ts";
import {taipeiTime,topics,type Daily,type Measure,type Monthly} from "./nubo-usage.ts";

const day=86400000;
const dir=process.env.NUBO_DATA_DIR||path.join(process.cwd(),"data");
const filename=path.join(dir,"nubo-usage-v2.sqlite");
export function sourceKey(id:string) {
  return createHash("sha256").update("nubo-usage-v1:"+id).digest("hex").slice(0,16);
}
export function parseReport(raw:unknown) {
  if(!raw || typeof raw!=="object" || Array.isArray(raw) || Object.keys(raw).length!==2) return null;
  const {event,metric}=raw as Record<string,unknown>;
  if(typeof event!=="string" || !/^[a-f0-9]{32}$/.test(event) || typeof metric!=="string" ||
      (metric!=="call" && metric!=="heard" && metric!=="deskQuiet" && metric!=="deskBlocked" && !Object.hasOwn(topics,metric))) return null;
  return {event,metric:metric as Measure};
}
function atomic<T>(db:DatabaseSync,job:()=>T) {
  db.exec("BEGIN IMMEDIATE");
  try {const result=job(); db.exec("COMMIT");return result;}
  catch(e){try{db.exec("ROLLBACK");}catch{} throw e;}
}
function legacy<T>(name:string,fallback:T):T{
  const file=path.join(dir,name);
  return existsSync(file)?JSON.parse(readFileSync(file,"utf8")):fallback;
}
const keyPattern=/^[0-9a-f]{16}$/;
type Label={brand:string;model:string};
function initialize(db:DatabaseSync){
  db.exec("PRAGMA busy_timeout=1200; PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON; PRAGMA foreign_keys=ON;");
  const [major,minor,patch]=String(db.prepare("SELECT sqlite_version() AS version").get()!.version).split(".").map(Number);
  // Keep the rollback journal on older SQLite builds without the WAL reset fix.
  const safeWal=major>3 || (major===3 && (minor>51 || (minor===51 && patch>=3) || (minor===50 && patch>=7) || (minor===44 && patch>=6)));
  db.exec(safeWal?"PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=384;":"PRAGMA journal_mode=DELETE;");
  db.exec("PRAGMA synchronous=FULL; PRAGMA journal_size_limit=4194304; PRAGMA max_page_count=49152;");
  const migrated=atomic(db,()=>{
    db.exec("CREATE TABLE IF NOT EXISTS meta(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,started INTEGER NOT NULL)");
    db.exec("CREATE TABLE IF NOT EXISTS months(month TEXT PRIMARY KEY, counts TEXT NOT NULL) WITHOUT ROWID");
    if(db.prepare("SELECT 1 FROM meta WHERE id=1").get())return;
    db.exec("CREATE TABLE stats(dt TEXT, device TEXT, role TEXT NOT NULL, room TEXT NOT NULL, counts TEXT NOT NULL, hourly TEXT NOT NULL, updated INTEGER, PRIMARY KEY(dt,device)) WITHOUT ROWID;"+
      "CREATE TABLE receipts(hash TEXT PRIMARY KEY, expiry INTEGER NOT NULL) WITHOUT ROWID; CREATE INDEX expiry ON receipts(expiry);"+
      "CREATE TABLE hardware(device TEXT PRIMARY KEY, seen INTEGER NOT NULL, payload TEXT NOT NULL) WITHOUT ROWID;"+
      "CREATE TABLE labels(device TEXT PRIMARY KEY, brand TEXT NOT NULL,model TEXT NOT NULL) WITHOUT ROWID;");
    const now=Date.now();
    const prior=legacy<{days:Daily[];recent:{hash:string;until:number}[]}>("nubo-usage-days.json",{days:[],recent:[]});
    const save=db.prepare("INSERT INTO stats VALUES(?,?,?,?,?,?,NULL)");
    for(const row of prior.days){
      if(!keyPattern.test(row.key)||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||!["admin","desk","room"].includes(row.role)||
        row.hourly.length!==24||row.hourly.some(n=>!Number.isSafeInteger(n)||n<0)||
        Object.entries(row.counts).some(([k,v])=>!(k==="call"||Object.hasOwn(topics,k))||!Number.isSafeInteger(v)||v<0))
        throw Error("Invalid legacy usage data");
      if(row.date>=taipeiTime(now-29*day).date)save.run(row.date,row.key,row.role,row.room,JSON.stringify(row.counts),JSON.stringify(row.hourly));
    }
    for(const {hash,until} of prior.recent)if(until>now&&keyPattern.test(hash))
      db.prepare("INSERT OR IGNORE INTO receipts VALUES(?,?)").run(hash,until);
    for(const {id,...device} of legacy<({id:string;lastSeenAt:string}&Record<string,unknown>)[]>("nubo-room-devices.json",[])){
      if(!id||!Number.isFinite(Date.parse(device.lastSeenAt)))continue;
      db.prepare("INSERT OR IGNORE INTO hardware VALUES(?,?,?)").run(sourceKey(id),Date.parse(device.lastSeenAt),JSON.stringify(device));
    }
    for(const [key,v] of Object.entries(legacy<Record<string,Label>>("nubo-equipment.json",{}))){
      if(keyPattern.test(key))db.prepare("INSERT INTO labels VALUES(?,?,?)").run(key,v.brand,v.model);
    }
    db.prepare("INSERT INTO meta VALUES(1,1,?)").run(now);
    return true;
  });
  if(migrated){
    const totals=db.prepare("SELECT COUNT(*) AS groups, SUM(COALESCE(json_extract(counts,'$.call'),0)) AS calls, SUM(CASE WHEN role='admin' THEN COALESCE(json_extract(counts,'$.call'),0) ELSE 0 END) AS previews FROM stats").get()!;
    const needs=db.prepare("SELECT SUM(value) AS n FROM stats,json_each(stats.hourly)").get()!;
    console.info("[nubo-analytics] migration committed groups=%d confirmations=%d previews=%d needs=%d",
      totals.groups,totals.calls||0,totals.previews||0,needs.n||0);
  }
}
let active:DatabaseSync|undefined;
let nextCleanup=0;
export function database(now=Date.now()){
  if(!active){
    mkdirSync(dir,{recursive:true,mode:0o700});
    if(process.env.NUBO_USAGE_BACKUP_KEY && !existsSync(filename) &&
       ["nubo-usage-days.json","nubo-room-devices.json","nubo-equipment.json"].some(name=>existsSync(path.join(dir,name))) &&
       !existsSync(path.join(dir,"usage-checkpoints","before-194.nubo")))throw Error("Awaiting protected migration");
    const db=new DatabaseSync(filename);
    try{chmodSync(filename,0o600);initialize(db);active=db;}
    catch(err){db.close();throw err;}
  }
  const db=active;
  if(now>=nextCleanup){
    atomic(db,()=>{
      db.prepare("DELETE FROM receipts WHERE expiry<=?").run(now);
      // Fold expired property counts into calendar months in the same transaction
      // as deletion. No room, hardware key or test sessions survive in this table.
      const cutoff=taipeiTime(now-29*day).date;
      const expired=db.prepare("SELECT dt,counts FROM stats WHERE dt<? AND role<>'admin'").all(cutoff);
      if(expired.length){
        const grouped=new Map<string,Daily["counts"]>();
        for(const row of expired){
          const month=String(row.dt).slice(0,7);
          if(!grouped.has(month)){
            const saved=db.prepare("SELECT counts FROM months WHERE month=?").get(month);
            grouped.set(month,saved?JSON.parse(String(saved.counts)):{});
          }
          merge(grouped.get(month)!,JSON.parse(String(row.counts)));
        }
        for(const [month,counts] of grouped)db.prepare("INSERT OR REPLACE INTO months VALUES(?,?)").run(month,JSON.stringify(counts));
      }
      const removed=db.prepare("DELETE FROM stats WHERE dt<?").run(cutoff);
      const month=new Date(now+8*3600000);
      month.setUTCMonth(month.getUTCMonth()-11,1);
      db.prepare("DELETE FROM months WHERE month<?").run(month.toISOString().slice(0,7));
      if(removed.changes) db.exec("UPDATE meta SET revision=revision+1 WHERE id=1");
      db.prepare("DELETE FROM hardware WHERE seen<?").run(now-180*day);
      db.exec("DELETE FROM labels WHERE device NOT IN (SELECT device FROM hardware)");
    });
    nextCleanup=now+60000;
  }
  return db;
}
function merge(sum:Daily["counts"],part:Daily["counts"]){
  for(const key of Object.keys(part) as Measure[])sum[key]=(sum[key]||0)+(part[key]||0);
}
export function readMonths(days:Daily[],now=Date.now()):Monthly[]{
  const groups=new Map<string,Daily["counts"]>();
  for(const row of database(now).prepare("SELECT * FROM months").all())groups.set(String(row.month),JSON.parse(String(row.counts)));
  for(const d of days)if(d.role!=="admin"){
    const k=d.date.slice(0,7);
    if(!groups.has(k))groups.set(k,{});
    merge(groups.get(k)!,d.counts);
  }
  return [...groups].map(([month,counts])=>({month,counts})).sort((a,b)=>b.month.localeCompare(a.month));
}
function lastBackup(){
  try{return readdirSync(path.join(dir,"usage-checkpoints")).filter(f=>/^\d{4}-\d{2}-\d{2}\.nubo$/.test(f)).sort().at(-1)?.slice(0,10)||"";}
  catch{return "";}
}
export function usageHealth(now=Date.now()){
  const db=database(now);
  const info=db.prepare("SELECT revision,started FROM meta WHERE id=1").get()!;
  const pageCount=Number(db.prepare("PRAGMA page_count").get()!.page_count);
  const pageSize=Number(db.prepare("PRAGMA page_size").get()!.page_size);
  const maxPages=Number(db.prepare("PRAGMA max_page_count").get()!.max_page_count);
  const fs=statfsSync(dir);
  return {backup:lastBackup(),protected:!!process.env.NUBO_USAGE_BACKUP_KEY,revision:String(info.started)+"-"+String(info.revision)+"-"+taipeiTime(now).date,started:Number(info.started),
    usedMB:Math.ceil(pageCount*pageSize/1048576),limitMB:Math.floor(maxPages*pageSize/1048576),
    freeMB:Math.floor(fs.bavail*fs.bsize/1048576)};
}
export async function readDays(now=Date.now()):Promise<Daily[]>{
  const db=database(now);
  return db.prepare("SELECT * FROM stats WHERE dt BETWEEN ? AND ? ORDER BY dt DESC").all(taipeiTime(now-29*day).date,taipeiTime(now).date)
    .map(r=>({key:String(r.device),role:r.role as Daily["role"],room:String(r.room),date:String(r.dt),
      counts:JSON.parse(String(r.counts)),hourly:JSON.parse(String(r.hourly)),updated:r.updated?Number(r.updated):undefined}));
}
export function pilotConnections(now=Date.now()) {
  const date=taipeiTime(now).date;
  const counts={date,voice:0,button:0};
  const rows=database(now).prepare("SELECT counts FROM stats WHERE dt=? AND role='room' AND room='201'").all(date);
  for(const row of rows){
    const data=JSON.parse(String(row.counts));
    counts.voice+=data.pilotVoice||0;
    counts.button+=data.pilotButton||0;
  }
  return counts;
}
export async function recordMetric(src:UsageSource,event:string,metric:Measure,now=Date.now(),pilot?:string|null,trigger?:string|null){
  if ((metric==="deskQuiet" || metric==="deskBlocked") && src.role!=="desk") throw Error("Desk only");
  const db=database(now), key=sourceKey(src.id),hash=sourceKey(key+event);
  const {date,hour}=taipeiTime(now);
  return atomic(db,()=>{
    const receipt=db.prepare("INSERT INTO receipts VALUES(?,?) ON CONFLICT(hash) DO UPDATE SET expiry=excluded.expiry WHERE expiry<=?").run(hash,now+1800000,now);
    if(!receipt.changes)return "duplicate";
    const saved=db.prepare("SELECT counts,hourly,role,room FROM stats WHERE dt=? AND device=?").get(date,key);
    if(saved && (saved.role!==src.role||saved.room!==src.roomNumber)) throw Error("Device binding mismatch");
    const counts=saved?JSON.parse(String(saved.counts)):{};
    const hourly=saved?JSON.parse(String(saved.hourly)):Array(24).fill(0);
    counts[metric]=(counts[metric]||0)+1;
    // Same receipt and transaction as the connection. Retries cannot add a second call.
    if(metric==="call"){
      const kind=src.role==="desk" ? (trigger==="face"?"deskFace":trigger==="button"?"deskButton":null)
        : src.role==="room" ? (trigger==="voice"?"roomVoice":trigger==="button"?"roomButton":null) : null;
      if(kind) counts[kind]=(counts[kind]||0)+1;
    }
    if(metric==="call" && src.role==="room" && src.roomNumber==="201" && (pilot==="button"||pilot==="voice")){
      const kind=pilot==="voice"?"pilotVoice":"pilotButton";
      counts[kind]=(counts[kind]||0)+1;
    }
    if(Object.hasOwn(topics,metric))hourly[hour]++;
    db.prepare("INSERT INTO stats VALUES(?,?,?,?,?,?,?) ON CONFLICT(dt,device) DO UPDATE SET counts=excluded.counts,hourly=excluded.hourly,updated=excluded.updated")
      .run(date,key,src.role,src.roomNumber,JSON.stringify(counts),JSON.stringify(hourly),now);
    db.exec("UPDATE meta SET revision=revision+1 WHERE id=1");
    return "saved";
  });
}
export async function recordServerMetric(src:UsageSource,metric:"offer"|"failedOffer"|"lookup"|"failedLookup") {
  try {await recordMetric(src,randomBytes(16).toString("hex"),metric);}
  catch {console.warn("[nubo-analytics] server counter unavailable");}
}
export function savedHardware<T>(key:string):T|undefined{
  const row=database().prepare("SELECT payload FROM hardware WHERE device=?").get(key);
  return row?JSON.parse(String(row.payload)):undefined;
}
export function updateHardware(key:string,seen:number,payload:object){
  database().prepare("INSERT INTO hardware VALUES(?,?,?) ON CONFLICT(device) DO UPDATE SET seen=excluded.seen,payload=excluded.payload WHERE hardware.seen<=excluded.seen")
    .run(key,seen,JSON.stringify(payload));
}
export function hardwareList<T>():Array<T&{deviceKey:string}>{
  return database().prepare("SELECT device,payload FROM hardware ORDER BY seen DESC").all()
    .map(r=>({...JSON.parse(String(r.payload)),deviceKey:r.device}));
}
export async function readLabels():Promise<Record<string,Label>>{
  const result:Record<string,Label>={};
  for(const row of database().prepare("SELECT * FROM labels").all())result[String(row.device)]={brand:String(row.brand),model:String(row.model)};
  return result;
}
export async function changeLabel(key:string,brand:string,model:string){
  const db=database();
  if(!brand&&!model)db.prepare("DELETE FROM labels WHERE device=?").run(key);
  else db.prepare("INSERT OR REPLACE INTO labels VALUES(?,?,?)").run(key,brand,model);
}

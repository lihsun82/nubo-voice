import {gunzipSync} from "node:zlib";
import {database} from "./nubo-usage-store.ts";
import {services,outcomes,localMidnight,dayMs,hourMs,type ServiceRow,type ServiceSnapshot} from "./nubo-service-report.ts";
import {z} from "zod";

const number=z.number().int().nonnegative().safe();
const schema=z.object({
  version:z.literal(1),from:number,to:number,
  rows:z.array(z.tuple([number,number.max(services.length-1),number.max(outcomes.length-1),number.min(1).max(1e8)])).max(24000),
}).strict();

function importData(now:number){
  const encoded=process.env.NUBO_SERVICE_HISTORY_V1;
  if(!encoded)return null;
  if(encoded.length>100000)throw Error("oversize report");
  const seed=schema.parse(JSON.parse(gunzipSync(Buffer.from(encoded,"base64"),{maxOutputLength:900000}).toString("utf8")));
  if(seed.from%hourMs || seed.from>=seed.to || seed.to>now || seed.to-seed.from>30*dayMs ||
    seed.rows.some(([h])=>h*hourMs<seed.from||h*hourMs>=seed.to))throw Error("invalid timeline");
  return seed;
}
let ready=false,cleanedBefore=0;
const cutoff=(now:number)=>(localMidnight(now)-29*dayMs)/hourMs;
export function serviceStore(now=Date.now()){
  const db=database(now);
  const first=cutoff(now);
  if(!ready){
    db.exec("BEGIN IMMEDIATE");
    try{
      db.exec("CREATE TABLE IF NOT EXISTS traffic(hour INTEGER, service INTEGER, outcome INTEGER, n INTEGER NOT NULL, PRIMARY KEY(hour,service,outcome)) WITHOUT ROWID;"+
        "CREATE TABLE IF NOT EXISTS traffic_start(id INTEGER PRIMARY KEY CHECK(id=1), since INTEGER NOT NULL, imported INTEGER NOT NULL, started INTEGER NOT NULL)");
      if(!db.prepare("SELECT 1 FROM traffic_start WHERE id=1").get()){
        const seed=importData(now);
        const insert=db.prepare("INSERT INTO traffic VALUES(?,?,?,?)");
        let calls=0,checks=0,errors=0;
        for(const [hour,s,o,n] of seed?.rows||[]){
          if(hour<first)continue;
          insert.run(hour,s,o,n);
          if(s===0&&o===0)calls+=n;
          if(s===5&&o===0)checks+=n;
          if(s===5&&o===2)errors+=n;
        }
        db.prepare("INSERT INTO traffic_start VALUES(1,?,?,?)").run(seed?.from??now,seed?.to??0,now);
        db.exec("COMMIT");
        console.info("[nubo-report] initialized calls=%d availability=%d unavailable=%d",calls,checks,errors);
      }else db.exec("COMMIT");
      ready=true;
    }catch(err){try{db.exec("ROLLBACK");}catch{}throw err;}
  }
  if(first>cleanedBefore){
    db.prepare("DELETE FROM traffic WHERE hour<?").run(first);
    cleanedBefore=first;
  }
  return db;
}
export function countService(service:number,status:number,now=Date.now()){
  if(!Number.isInteger(service)||service<0||service>=services.length)return;
  const outcome=status>=200&&status<300?0:status===499?1:status>=500&&status<600?2:3;
  serviceStore(now).prepare("INSERT INTO traffic VALUES(?,?,?,1) ON CONFLICT(hour,service,outcome) DO UPDATE SET n=n+1")
    .run(Math.floor(now/hourMs),service,outcome);
}
export function serviceSnapshot(previous:string|null,now=Date.now()):ServiceSnapshot{
  const db=serviceStore(now);
  const first=cutoff(now);
  const info=db.prepare("SELECT * FROM traffic_start WHERE id=1").get()!;
  const last=Math.floor(now/hourMs);
  const total=db.prepare("SELECT COALESCE(SUM(n),0) AS n FROM traffic WHERE hour BETWEEN ? AND ?").get(first,last)!;
  const revision=[info.started,first,total.n].join("-");
  const unchanged=previous===revision;
  const rows:ServiceRow[]=unchanged?[]:db.prepare("SELECT * FROM traffic WHERE hour BETWEEN ? AND ? ORDER BY hour,service,outcome").all(first,last)
    .map(r=>[Number(r.hour),Number(r.service),Number(r.outcome),Number(r.n)]);
  return {now,since:Math.max(first*hourMs,Number(info.since)),importedUntil:Number(info.imported),started:Number(info.started),revision,unchanged,rows};
}

// The order of services and outcomes is the version 1 aggregate wire format.
export const services=[
  "建立語音連線","店家與地點","YouTube 選曲","即時資訊",
  "天氣查詢","空房查詢","訂單查詢","房務通知",
] as const;
export const outcomes=["成功","取消","異常","其他"] as const;
export type ServiceRow=[hour:number,service:number,outcome:number,count:number];
export type ServiceSnapshot={
  now:number; since:number; importedUntil:number; started:number;
  revision:string; unchanged:boolean; rows:ServiceRow[];
};
export const hourMs=3600000;
export const dayMs=24*hourMs;
export function localMidnight(at:number){
  return Math.floor((at+8*hourMs)/dayMs)*dayMs-8*hourMs;
}
export function localDate(at:number){
  return new Date(at+8*hourMs).toISOString().slice(0,10);
}
export function combine(rows:ServiceRow[],from:number,to:number){
  const stats=services.map(()=>[0,0,0,0]);
  const hourly=Array<number>(24).fill(0);
  const days=new Map<number,{at:number;calls:number;failed:number;checks:number;requests:number}>();
  for(let d=localMidnight(from);d<to;d+=dayMs)days.set(d,{at:d,calls:0,failed:0,checks:0,requests:0});
  for(const [hour,service,outcome,count] of rows){
    const at=hour*hourMs;
    if(at<from || at>=to)continue;
    const day=days.get(localMidnight(at))!;
    stats[service][outcome]+=count;
    day.requests+=count;
    if(service===0 && outcome===0){
      hourly[(hour+8)%24]+=count;
      day.calls+=count;
    }
    if(service===5 && (outcome===0||outcome===2)){
      day.checks+=count;
      if(outcome===2)day.failed+=count;
    }
  }
  const checks=stats[5][0]+stats[5][2];
  return {stats,hourly,checks,failed:stats[5][2],days:[...days.values()],total:stats.flat().reduce((s,n)=>s+n,0)};
}

// Values are block RMS in dBFS, not sound pressure levels. Keep no audio here.
// Quantize to 3 dB steps. A short max holds a syllable across two-second polls.
// The lower fifth of the last six seconds estimates the ambient floor.
export function createWakeMeter() {
  const levels: {at:number; db:number}[]=[];
  function push(data: Float32Array, now: number) {
    let sum=0;
    for (const x of data) sum+=x*x;
    const power=sum/Math.max(1,data.length);
    const db=power>0 ? Math.max(-90,Math.min(0,3*Math.round(10*Math.log10(power)/3))) : -90;
    levels.push({at:now,db});
    while(levels.length>180 || levels[0].at<now-6000) levels.shift();
  }
  function sample(now:number) {
    const recent=levels.filter(v=>v.at>=now-6000);
    if (!recent.length || now-recent[recent.length-1].at>1200) return;
    const peak=Math.max(...recent.filter(v=>now-v.at<=2200).map(v=>v.db));
    const ordered=recent.map(v=>v.db).sort((a,b)=>a-b);
    const floor=now-recent[0].at>=2000 ? ordered[Math.floor(ordered.length*.2)] : undefined;
    return {peak,floor};
  }
  return {push,sample};
}

// One signed room page can have only one active standby stream. The token
// prevents an older teardown from dropping a newly started meter.
let current:ReturnType<typeof createWakeMeter>|undefined;
export function startWakeMeter(){
  const meter=current=createWakeMeter();
  return {push:meter.push,stop(){if(current===meter)current=undefined;}};
}
export function pilotHealth(level:string|null,state:string|undefined) {
  const head=level+"."+state+".v21";
  if (state!=="ready" && state!=="silent") return head;
  const m=current?.sample(performance.now());
  return m ? head+"."+(-m.peak)+(m.floor===undefined ? "" : "."+(-m.floor)) : head;
}

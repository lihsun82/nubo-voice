export function percentile(values, q) {
  if (!values.length) return null;
  const sorted = [...values].sort((a,b)=>a-b);
  return sorted[Math.max(0,Math.ceil(sorted.length*q)-1)];
}
function correlation(a,b) {
  if (a.length<5) return 0;
  const ma=a.reduce((x,y)=>x+y,0)/a.length, mb=b.reduce((x,y)=>x+y,0)/b.length;
  let ab=0,aa=0,bb=0;
  for(let i=0;i<a.length;i++){const x=a[i]-ma,y=b[i]-mb;ab+=x*y;aa+=x*x;bb+=y*y;}
  return ab/Math.max(1e-8,Math.sqrt(aa*bb));
}
export function mouthSignal(samples,key) {
  const rows=samples.filter(s=>Number.isFinite(s[key])&&Number.isFinite(s.audio));
  if(rows.length<6) return null;
  const gaps=rows.map(s=>s[key]), amps=rows.map(s=>s.audio);
  const motion=gaps.slice(1).map((v,i)=>Math.abs(v-gaps[i]));
  const sync=Math.max(correlation(gaps,amps),correlation(gaps.slice(1),amps.slice(0,-1)),correlation(gaps.slice(0,-1),amps.slice(1)));
  return {span:percentile(gaps,.9)-percentile(gaps,.1),motion:percentile(motion,.75),sync};
}

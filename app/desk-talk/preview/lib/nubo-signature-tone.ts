import type { Motif } from "./nubo-web-voice.ts";

// Eighth notes, C4..C6. Pre-render a short mono clip so the preview and
// manual call use the same envelopes, tuning, duration and peak level.
const hz=24000;
export function renderMotif(m:Motif) {
  if(!Number.isFinite(m.bpm)||m.bpm<80||m.bpm>180||!Array.isArray(m.notes)||
    m.notes.length<2||m.notes.length>8||!Number.isFinite(m.volume)||m.volume<1||m.volume>100)
    throw Error("Invalid melody");
  const step=Math.round(30*hz/m.bpm);
  const samples=new Float32Array(step*m.notes.length+Math.round(hz*.20));
  const [decay,second,third,attack]={
    pure:[3,0,0,.028],bell:[6,.20,.14,.009],wood:[13,.34,.18,.006],felt:[5,.26,.07,.018],
  }[m.timbre];
  m.notes.forEach((n,i)=>{
    if(!Number.isInteger(n)||n<0||n>14)throw Error("Invalid note");
    const midi=60+Math.floor(n/7)*12+[0,2,4,5,7,9,11][n%7];
    const rate=2*Math.PI*440*Math.pow(2,(midi-69)/12)/hz;
    const end=Math.min(samples.length-i*step,step+4800);
    for(let j=0;j<end;j++) {
      const t=j/hz,x=j*rate;
      const env=Math.min(1,t/attack,(end-1-j)/2000)*Math.exp(-decay*t);
      const harmonic=second*Math.sin(2*x)+third*Math.sin((m.timbre==="bell"?3.01:3)*x);
      samples[i*step+j]+=.32*(m.volume/100)*env*(Math.sin(x)+Math.exp(-8*t)*harmonic);
    }
  });
  return samples;
}

export async function playMotif(m:Motif, signal:AbortSignal, first?:()=>void) {
  if(signal.aborted)return;
  const ctx=new AudioContext({latencyHint:"playback"});
  try {
    await new Promise<void>((resolve,reject)=>{
      let source:AudioBufferSourceNode|undefined, midpoint:number|undefined, finished=false;
      const finish=(err?:Error)=>{
        if(finished)return;
        finished=true;clearTimeout(timer);clearTimeout(midpoint);
        signal.removeEventListener("abort",cancel);
        if(source){source.onended=null;try{source.stop();}catch{}source.disconnect();}
        if(err)reject(err);else resolve();
      };
      const cancel=()=>finish();
      const timer=window.setTimeout(()=>finish(Error("Audio timeout")),4000);
      signal.addEventListener("abort",cancel,{once:true});
      void ctx.resume().then(()=>{
        if(finished)return;
        const samples=renderMotif(m);
        const buffer=ctx.createBuffer(1,samples.length,hz);
        buffer.copyToChannel(samples,0);
        source=ctx.createBufferSource();
        source.buffer=buffer;
        source.connect(ctx.destination);
        source.onended=cancel;
        source.start();
        if(first)midpoint=window.setTimeout(first,Math.round(buffer.duration*500));
      }).catch(()=>finish(Error("Audio unavailable")));
    });
  } finally {void ctx.close().catch(()=>{});}
}

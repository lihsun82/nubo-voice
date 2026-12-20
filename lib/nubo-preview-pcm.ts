// Signed little-endian, 24 kHz mono PCM. Both the WAV endpoint and local
// replay use this format. Streaming chunks may split even a single sample.
export const previewRate=24000;
export const maxPreviewBytes=previewRate*2*12;
export function previewWav(pcm:Uint8Array) {
  if(!pcm.length||pcm.length%2||pcm.length>maxPreviewBytes)throw Error("Invalid preview");
  const bytes=new Uint8Array(44+pcm.length);
  const view=new DataView(bytes.buffer);
  const label=(offset:number,value:string)=>bytes.set(new TextEncoder().encode(value),offset);
  label(0,"RIFF");view.setUint32(4,36+pcm.length,true);label(8,"WAVEfmt ");
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
  view.setUint32(24,previewRate,true);view.setUint32(28,previewRate*2,true);
  view.setUint16(32,2,true);view.setUint16(34,16,true);label(36,"data");
  view.setUint32(40,pcm.length,true);
  bytes.set(pcm,44);
  return bytes;
}

export function previewBuffer(){
  const bytes=new Uint8Array(maxPreviewBytes);
  let length=0,used=0,voiced=0;
  return {
    push(chunk:Uint8Array){
      if(length+chunk.length>bytes.length)throw Error("Oversized preview");
      bytes.set(chunk,length);
      length+=chunk.length;
      // Batch tiny network fragments before handing them to the audio graph.
      const size=(length-used)>>1;
      if(size<960)return;
      return this.drain();
    },
    drain(){
      const size=(length-used)>>1;
      if(!size)return;
      const out=new Float32Array(size);
      const v=new DataView(bytes.buffer,used,size*2);
      for(let i=0;i<size;i++){
        const sample=v.getInt16(i*2,true);
        if(Math.abs(sample)>64)voiced++;
        out[i]=sample/32768;
      }
      used+=2*size;
      return out;
    },
    finish(){
      if(used!==length||length<4800||voiced<100)throw Error("Missing audio");
      return previewWav(bytes.subarray(0,length));
    }
  };
}

// These two fixed AI samples contain no guest audio. Never substitute
// another voice, language, syllable or melody preset for the selected one.
export function previewBackup(voice:string,id:string,hum:{shape:string;syllable:string;seconds:number}){
  if(voice!=="gleam")return;
  if(id==="zh")return "/voice-preview/gleam-zh.mp3";
  if(id==="hum"&&hum.shape==="wave"&&hum.syllable==="mm"&&hum.seconds===4)
    return "/voice-preview/gleam-hum.mp3";
}

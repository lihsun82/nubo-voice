// Ambient microphone never connects to speaker output.
class Capture extends AudioWorkletProcessor{
 constructor(){
  super();this.buf=new Float32Array(1280);this.pos=this.phase=this.sum=this.n=0;
 }
 process(inputs){
  const mono=inputs[0]?.[0];
  if(mono)for(const v of mono){
   this.sum+=v;this.n++;this.phase+=16000;
   if(this.phase>=sampleRate){
    this.phase-=sampleRate;this.buf[this.pos++]=this.sum/this.n;this.sum=this.n=0;
    if(this.pos===1280){this.port.postMessage(this.buf,[this.buf.buffer]);this.buf=new Float32Array(1280);this.pos=0;}
   }
  }
  return true;
 }
}
registerProcessor("desk-capture",Capture);

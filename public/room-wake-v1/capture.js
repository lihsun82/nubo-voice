// Only mono blocks go to the keyword model. The audio output is silent.
class WakeBlocks extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer=new Float32Array(2048);
    this.position=0;
  }
  process(inputs) {
    const input=inputs[0]?.[0];
    if(input) for(let i=0;i<input.length;i++){
      this.buffer[this.position++]=Math.max(-1,Math.min(1,input[i]));
      if (this.position===this.buffer.length) {
        this.port.postMessage(this.buffer,[this.buffer.buffer]);
        this.buffer=new Float32Array(2048);
        this.position=0;
      }
    }
    return true;
  }
}
registerProcessor("nubo-room-wake",WakeBlocks);

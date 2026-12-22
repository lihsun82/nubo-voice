// NUBO lab. VoxLock v2 int8, 16 kHz mono, stream synthesis via overlap-add.
// Graph interface: https://github.com/arbazsiddiqui/voxlock (Apache-2.0).
importScripts("ort/ort.wasm.min.js");
ort.env.wasm.wasmPaths=new URL("ort/",location.href).href;
ort.env.wasm.numThreads=1;
const tensor=(x,d=[1,x.length])=>new ort.Tensor("float32",x,d);
let enc,net,voice,h,c,history,add,weight,trim,frames,sent,elapsed;
const win=Float32Array.from({length:512},(_,i)=>Math.sin(i*Math.PI/512)**4);
function clear(){
 voice=h=c=null;history=new Float32Array(256);add=new Float32Array(384);weight=new Float32Array(384);
 trim=256;frames=sent=elapsed=0;
}
async function load(){
 const open=async name=>{
  const r=await fetch((name==="enroll"?"enroll.onnx":"chunk_int8.onnx"),{cache:"force-cache"});
  if(!r.ok)throw Error("模型下載失敗");
  return ort.InferenceSession.create(new Uint8Array(await r.arrayBuffer()),{executionProviders:["wasm"],graphOptimizationLevel:"all"});
 };
 enc=await open("enroll");postMessage({type:"loading"});
 net=await open("chunk");clear();postMessage({type:"loaded"});
}
async function enroll(samples){
 clear();
 const t=performance.now();
 const {enroll_n,k,v}=await enc.run({enroll:tensor(samples)});
 voice={enroll_n,k,v};
 const state=()=>tensor(new Float32Array(6*32*256),[6,32,256]);
 h=state();c=state();samples.fill(0);
 postMessage({type:"ready",ms:performance.now()-t});
}
async function audio(samples,end){
 if(!voice)throw Error("請先建立聲線");
 const t=performance.now();
 frames+=samples.length;
 const x=new Float32Array(history.length+samples.length+(end?640:0));
 x.set(history);x.set(samples,history.length);
 const n=Math.floor((x.length-384)/128);
 if(n<=0){history=x;return;}
 const len=n*128;
 history=x.slice(len);
 const r=await net.run({wav:tensor(x.slice(0,len+384)),...voice,h,c});
 h=r.h_out;c=r.c_out;
 const y=new Float32Array(len+384),w=new Float32Array(len+384);
 y.set(add);w.set(weight);
 const f=r.frames.data;
 if(f.length!==512*n)throw Error("模型輸出長度異常");
 for(let j=0;j<n;j++)for(let k=0;k<512;k++){
  const p=j*128+k;y[p]+=f[512*j+k];w[p]+=win[k];
 }
 add=y.slice(len);weight=w.slice(len);
 const out=y.slice(trim,Math.min(len,trim+frames-sent));
 for(let i=0;i<out.length;i++){
  out[i]/=Math.max(1e-9,w[i+trim]);
  if(!Number.isFinite(out[i]))throw Error("輸出異常");
 }
 trim=Math.max(0,trim-len);sent+=out.length;elapsed+=performance.now()-t;
 postMessage({type:"part",out,elapsed,sent},[out.buffer]);
 if(end){
  if(sent!==frames)throw Error("音訊不完整");
  postMessage({type:"done",elapsed});clear();
 }
}
let queue=Promise.resolve();
self.onmessage=({data:d})=>{
 queue=queue.then(()=>d.type==="load"?load():d.type==="enroll"?enroll(d.samples):audio(d.samples,d.type==="end"))
 .catch(e=>{clear();postMessage({type:"error",message:String(e.message).slice(0,120)})});
};

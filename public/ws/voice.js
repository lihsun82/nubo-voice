// WeSpeaker CAM++ VoxCeleb, https://huggingface.co/Wespeaker/wespeaker-voxceleb-campplus
// Original weights unchanged. Local 16kHz Kaldi-compatible 80-band log filterbanks.
importScripts('/voice-lab/ort/ort.wasm.min.js');
ort.env.wasm.wasmPaths=location.origin+'/voice-lab/ort/';
ort.env.wasm.numThreads=1;
const win=Float64Array.from({length:400},(_,i)=>(.5-.5*Math.cos(2*Math.PI*i/399))**.85);
const mel=f=>1127*Math.log1p(f/700);
const filters=Array.from({length:80},(_,b)=>{
 const row=[];
 for(let i=1;i<256;i++){
  const w=1-Math.abs((mel(i*31.25)-mel(20))*81/(mel(8000)-mel(20))-b-1);
  if(w>0)row.push([i,w]);
 }
 return row;
});
const cos=win.slice(0,256).map((_,i)=>Math.cos(Math.PI*i/256)),sin=cos.map((_,i)=>-Math.sin(Math.PI*i/256));
function features(pcm){
 const T=1+Math.floor((pcm.length-400)/160),data=new Float32Array(T*80);
 const re=new Float64Array(512),im=new Float64Array(512),mean=new Float64Array(80);
 for(let t=0;t<T;t++){
  let dc=0;
  for(let i=0;i<400;i++)dc+=pcm[t*160+i]/400;
  re.fill(0);im.fill(0);
  let prev=pcm[t*160]-dc;
  for(let i=0;i<400;i++){
   const v=pcm[t*160+i]-dc;
   re[i]=(v-.97*prev)*32768*win[i];prev=v;
  }
  for(let i=1,j=0;i<512;i++){
   let k=256;while(j&k){j^=k;k>>=1}j^=k;
   if(i<j){const v=re[j];re[j]=re[i];re[i]=v}
  }
  for(let h=1;h<512;h*=2)for(let i=0;i<512;i+=2*h)for(let j=0;j<h;j++){
   const a=i+j,b=a+h,k=j*256/h;
   const r=cos[k]*re[b]-sin[k]*im[b],q=sin[k]*re[b]+cos[k]*im[b];
   re[b]=re[a]-r;im[b]=im[a]-q;re[a]+=r;im[a]+=q;
  }
  for(let i=0;i<256;i++)re[i]=re[i]**2+im[i]**2;
  for(let b=0;b<80;b++){
   let sum=0;for(const [i,w] of filters[b])sum+=re[i]*w;
   mean[b]+=(data[t*80+b]=Math.log(Math.max(1.192e-7,sum)))/T;
  }
 }
 for(let i=0;i<data.length;i++)data[i]-=mean[i%80];
 return new ort.Tensor('float32',data,[1,T,80]);
}
let model,ref;
onmessage=async({data:{pcm,kind}})=>{
 try{
  if(kind==='init'){
   model=await ort.InferenceSession.create('/voice-lab/cam.onnx',{executionProviders:['wasm']});
   postMessage({kind:'ready'});return;
  }
  const t=performance.now();
  const x=(await model.run({feats:features(pcm)})).embs.data;
  const norm=Math.hypot(...x);
  if(!Number.isFinite(norm)||!norm)throw Error('embedding');
  const v=x.map(a=>a/norm);
  if(kind==='enroll')ref=v;
  postMessage({kind,score:v.reduce((s,a,i)=>s+a*ref[i],0),ms:Math.round(performance.now()-t)});
 }catch(e){postMessage({kind:'error',reason:String(e)})}
};

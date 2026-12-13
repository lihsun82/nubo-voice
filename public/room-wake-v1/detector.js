import { initKWSModule, createKeywordSpotter } from "./runtime/core.js";

let detector;
let generation = -1;
async function prepare(matches) {
  const model={encoder:"encoder.onnx",decoder:"decoder.onnx",joiner:"joiner.onnx",tokens:"tokens.txt"};
  const [runtime,files]=await Promise.all([
    initKWSModule(),
    Promise.all(Object.values(model).map(async file=>{
      const r=await fetch(new URL(file,import.meta.url),{credentials:"omit",cache:"force-cache"});
      if (!r.ok) throw Error("Model missing");
      return [file,new Uint8Array(await r.arrayBuffer())];
    })),
  ]);
  for(const [path,data] of files) runtime.FS.writeFile(path,data);
  detector=createKeywordSpotter(runtime,{model,maxActivePaths:8,keywords:[{
    label:"wake",score:2,threshold:0.15,matches:matches.map(tokens=>({tokens})),
  }]});
  self.postMessage({state:"ready"});
}
self.onmessage=async ({data})=>{
  try {
    if (data.matches) return await prepare(data.matches);
    if (data.reset) {
      generation=data.id;
      detector.reset();
      return;
    }
    if (data.id!==generation) return;
    const hit=detector.processAudio(data.samples,data.rate).length>0;
    if (hit) generation=-1;
    self.postMessage({state:hit?"hit":"next",id:data.id});
  } catch {
    self.postMessage({state:"error"});
  }
};

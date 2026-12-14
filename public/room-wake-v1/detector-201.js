import { initKWSModule, createKeywordSpotter } from "./runtime/core.js";
import { keywordOptions, verifyCandidate } from "./pilot-201.mjs";

let detector, matches;
let generation = -1;
async function prepare(data) {
  const model={encoder:"encoder.onnx",decoder:"decoder.onnx",joiner:"joiner.onnx",tokens:"tokens.txt"};
  const [runtime,files]=await Promise.all([
    initKWSModule(),
    Promise.all(Object.values(model).map(async file=>{
      const r=await fetch(new URL(file,import.meta.url),{credentials:"omit",cache:"force-cache"});
      if (!r.ok) throw Error("Model missing");
      return [file,new Uint8Array(await r.arrayBuffer())];
    })),
  ]);
  for(const [path,bytes] of files) runtime.FS.writeFile(path,bytes);
  matches=data.matches;
  const maxActivePaths=32;
  detector=createKeywordSpotter(runtime,{model,maxActivePaths,keywords:[keywordOptions(matches,data.level)]});
  self.postMessage({state:"ready",paths:maxActivePaths});
}
self.onmessage=async ({data})=>{
  try {
    if (data.matches) return await prepare(data);
    if (data.reset) {
      generation=data.id;
      detector.reset();
      return;
    }
    if (data.id!==generation) return;
    const hit=detector.processAudio(data.samples,data.rate).some(result=>verifyCandidate(result,matches));
    if (hit) generation=-1;
    self.postMessage({state:hit?"hit":"next",id:data.id});
  } catch {
    self.postMessage({state:"error"});
  }
};

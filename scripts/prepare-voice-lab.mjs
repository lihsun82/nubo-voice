// Test branch only. Bundle pinned, hash-checked data and runtime before Next compiles.
import {createHash} from 'node:crypto';
import {writeFile,mkdir} from 'node:fs/promises';
const root="public/voice-lab/";
const hf="https://huggingface.co/arbazsiddiqui/voxlock/resolve/1df3074af3359070ec1c08d9627f3a28d711b9b9/onnx/v2/";
const src="https://raw.githubusercontent.com/arbazsiddiqui/voxlock/ece71a250e31c13b9a02700d51f65c0b8a8eae1e/demo/";
const assets={
 "cam.onnx":"b50810498b5bcf5773d086f6993d344476bd0c88b566a41e8d801aaf8461efad",
 "ort/ort-wasm-simd-threaded.mjs":"745eb7c0ce6f18a6aa521971b2877babc7ffb27eecb58ab3bc6e5ef4692672e8",
 "ort/ort-wasm-simd-threaded.wasm":"207d02be4591c156b0a98f024f3d58005b5b04c92274d759fb390338c63559ea",
 "ort/ort.wasm.min.js":"e66568724f8848e57cc2a56e4bea3a5b86ce3ff81b2da11eac8ed7ab02b27bd4",
 "chunk_int8.onnx":"c50ffdc8d723fd4f91cb08889f3d0143491f95967b705f35c444a0b4afe88172",
 "enroll.onnx":"81f305c9b7a32f13d1401f53bb4c6301826a607c9e807e60912f36ef1b9fae29"
};
await mkdir(root+"ort",{recursive:true});
await Promise.all(Object.entries(assets).map(async ([name,hash])=>{
 for(let attempt=0;attempt<3;attempt++){
  try{
   const url=name==="cam.onnx"?"https://huggingface.co/Wespeaker/wespeaker-voxceleb-campplus/resolve/acf623ad8ca746e50baa432255cf8fc57c669c45/voxceleb_CAM%2B%2B.onnx":(name.startsWith("ort/")?src:hf)+name;
   const res=await fetch(url,{signal:AbortSignal.timeout(90000)});
   if(!res.ok)throw Error(String(res.status));
   const bytes=new Uint8Array(await res.arrayBuffer());
   if(createHash("sha256").update(bytes).digest("hex")!==hash)throw Error("hash mismatch");
   await writeFile(root+name,bytes);
   console.log("Verified",name,bytes.length);return;
  }catch(e){console.warn(name,e.message);if(attempt===2)throw Error("Missing "+name);}
 }
}));

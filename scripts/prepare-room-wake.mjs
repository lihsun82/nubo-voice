// Ship the standalone Apache-2.0 runtime from the pinned lockfile, never a CDN.
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
const require = createRequire(import.meta.url);
const core = require.resolve("@sherpaw/kws/core");
const destination = "public/room-wake-v1";
const stem = readFileSync(core, "utf8").match(/from "\.\/(wasm-[\w-]+\.js)"/)?.[1];
if (!stem) throw Error("Unexpected KWS package");
for(const [file,digest] of Object.entries({
  "encoder.onnx":"408bbd740838c42d5bf6d1c5b80b3c88b616c7860b92d980328b5b068c76ae48",
  "decoder.onnx":"63a22dd60f40fff082ac3e09afa507f6787da36df76ded2fbe145fa233e22c21",
  "joiner.onnx":"190d4067b4cc20b72a42a1916e69d92052000fb7051a427ebb1bc72a69207dc1",
  "tokens.txt":"2d3f32311f9b692b964da3c90e830258d3e78e013cb0c992dbfb15cd5a1a71b0",
})){
  if(createHash("sha256").update(readFileSync(join(destination,file))).digest("hex") !== digest) throw Error("Invalid KWS asset "+file);
}
mkdirSync(join(destination,"runtime","prebuilt"),{recursive:true});
for(const file of ["core.js",stem,"prebuilt/kws.wasm","../LICENSE"]) {
  const name = file === "../LICENSE" ? "LICENSE.txt" : file;
  copyFileSync(join(dirname(core),file),join(destination,"runtime",name));
}
console.log("[room-wake] verified offline keyword model and runtime");

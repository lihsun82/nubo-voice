// Regenerate only from the approved, private AinuboX1_V5 directory outside the checkout.
// No voice, recording, audio, or demo UI is included in the kiosk bundle.
import {readFileSync, writeFileSync} from "node:fs";
import {resolve, join} from "node:path";
import {createHash, createCipheriv, randomBytes} from "node:crypto";
import {gzipSync} from "node:zlib";
const root = resolve(process.argv[2]);
if (root.startsWith(process.cwd()+"/")) throw Error("Use an external private source directory");
const read = name => readFileSync(join(root,name));
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
if (sha(read('deliver/NUBO_V5.html')) !== "88d1e93d465ba9ad08eba61f0cb51a2785051bbbe55d9ea2544e94eb7167545e") throw Error("Unexpected V5 release");
const raw = name => read(name).toString("utf8");
const images = { mainTex: "full.webp", duo: "duo.webp", maskTex: "masks.png" };
const player = raw("player.js");
const render = player.slice(player.indexOf("async function loadRenderer"),player.indexOf("// A local 10 ms envelope"));
const imageUrls = Object.fromEntries(Object.entries(images).map(([slot,name])=>[slot,
  "data:image/"+name.split(".").pop()+";base64,"+read(name).toString("base64")]));
const template = raw("page.tpl").split("<script>")[1].split("</script>")[0];
const original = {vertex:JSON.stringify(raw('pose.vert')),fragment:JSON.stringify(raw('pose.frag')),
  mainTex:read('full.webp').toString('base64'),duo:read('duo.webp').toString('base64'),
  maskTex:read('masks.png').toString('base64'),preview:read('mini.mp4').toString('base64'),
  motion:['pron.js','motion.js','mandarin.js'].map(raw).join('\n'),player};
if (raw("page.tpl").replace(/@@(\w+)@@/g,(_,k)=>original[k]) !== raw("deliver/NUBO_V5.html") || !template) throw Error("V5 verification failed");
const program = [
  '"use strict";const canvas=document.getElementById("avatar"),zoom=false;',
  "const vs="+original.vertex+",fs="+original.fragment+";",
  "const images="+JSON.stringify(imageUrls)+";",original.motion,render,
].join("\n");
if (!render || /<\/script|speechSynthesis|new Audio|getUserMedia|fetch\(/i.test(program)) throw Error("Invalid renderer");
const key = Buffer.from(process.env.NUBO_DESK_V5_KEY || "", "hex");
const nonce = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", key, nonce);
cipher.setAAD(Buffer.from("ainubo/desk-v5/1"));
const data = Buffer.concat([cipher.update(gzipSync(program)),cipher.final()]);
writeFileSync("assets/desk-v5.sealed", Buffer.concat([nonce,cipher.getAuthTag(),data]));
console.log("V5 renderer sealed",data.length);

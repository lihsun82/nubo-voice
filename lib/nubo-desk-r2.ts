import { avatarCanvas } from "./nubo-avatar-canvas.ts";
import { createDecipheriv } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { withSeatedSpeech } from "./nubo-desk-seated-speech.ts";
import { deskRenderer } from "./nubo-desk-renderer.ts";
let program: string | undefined;

export async function unseal() {
  if (program) return program;
  const key = Buffer.from(process.env.NUBO_DESK_V5_KEY || "", "hex");
  const file = await readFile(path.join(process.cwd(), "assets", "desk-v5.sealed"));
  const decipher = createDecipheriv("aes-256-gcm", key, file.subarray(0,12));
  decipher.setAAD(Buffer.from("ainubo/desk-v5/1"));
  decipher.setAuthTag(file.subarray(12,28));
  const bytes = Buffer.concat([decipher.update(file.subarray(28)),decipher.final()]);
  program = withSeatedSpeech(gunzipSync(bytes, {maxOutputLength: 3_000_000}).toString("utf8"));
  return program;
}


const rigidHead = String.raw`
  // Treat both spectacle rims and the facial triangle as a single rigid part.
  // No nose/brow displacement from a depth peak. Contour falloff only in hair.
  if(following>0.0 && !profile && !farShot){
   vec2 pivot=vec2(9.,-216.);
   vec2 rel=local-pivot;
   float side=smoothstep(181.,310.,abs(rel.x));
   float crown=smoothstep(213.,325.,abs(rel.y));
   float depth=149.-72.*side-41.*crown;
   vec3 model=vec3(rel,depth);
   float cY=cos(yaw),sY=sin(yaw),cP=cos(pitch),sP=sin(pitch);
   vec3 turned=vec3(cY*model.x+sY*model.z,model.y,cY*model.z-sY*model.x);
   turned.yz=vec2(cP*turned.y+sP*turned.z,cP*turned.z-sP*turned.y);
   newpos=pivot+turned.xy;
   headMask=(1.-smoothstep(5.,216.,local.y))*(1.-smoothstep(252.,458.,abs(rel.x)));
  }
`;
const iris = String.raw`
 if(following>0. && part<.5){
  // Only reveal the translated iris inside a stationary eye opening.
  // This leaves the eyelids, lashes, glasses and corners in their own frame.
  float inside=smoothstep(high+.2,high+3.4,pt.y)*(1.-smoothstep(low-3.3,low+.1,pt.y));
  inside*=1.-smoothstep(.48,.86,abs(u));
  vec2 delta=vec2(gaze*4.35,down*2.3);
  delta.y+=slope*delta.x*.6;
  inner=mix(col,hero(pt-delta).rgb,inside*(1.-smoothstep(.25,.85,blink)));
 }
`;
const rig = String.raw`
function gazeRig(){
 let hx=0,hy=0,vx=0,vy=0,ex=0,ey=0,gain=0,prior=0;
 function reset(t=0){hx=hy=vx=vy=ex=ey=gain=0;prior=t}
 function apply(base,mode,t,target,enabled=true){
  // Run AFTER the voice engine has advanced. No writes to its blend history.
  if(!enabled||mode==='check'||base.shot!=='front'){reset(t);return base}
  let dt=clamp(t-prior,0,.09);prior=t;
  const visible=target&&Number.isFinite(target.x)&&Number.isFinite(target.y);
  const dx=visible?clamp(target.x,-1,1):0,dy=visible?clamp(target.y,-1,1):0;
  const w=visible?11.7:8.5;
  gain=mix(gain,visible?1:0,1-Math.exp(-dt/(visible? .19:.45)));
  // Eyes acquire first. Critically damped head motion has no overshoot.
  ex=mix(ex,dx,1-Math.exp(-dt/(visible? .067:.30)));
  ey=mix(ey,dy,1-Math.exp(-dt/(visible? .084:.30)));
  const decay=Math.exp(-dt*w);
  const ax=vx+w*(hx-dx),ay=vy+w*(hy-dy);
  hx=dx+(hx-dx+ax*dt)*decay;vx=(vx-w*ax*dt)*decay;
  hy=dy+(hy-dy+ay*dt)*decay;vy=(vy-w*ay*dt)*decay;
  if(!visible&&gain<.002)return base;
  const H=base.H.slice(),E=base.E.slice(),M=base.M.slice(),K=base.K.slice();
  // A diagonal drag shares one motion budget between both axes.
  const hLen=Math.max(1,Math.hypot(hx,hy)),eLen=Math.max(1,Math.hypot(ex,ey));
  const x=hx/hLen,y=hy/hLen;
  H[0]=clamp(H[0]*(1-.88*gain)+5.1*x,-5.5,5.5);
  H[1]=clamp(H[1]*(1-.71*gain)+3.15*y,-3.6,3.6);
  H[2]+=x*.78;H[3]+=y*1.1;
  K[2]+=x*2.5;K[3]+=x*3.3;
  E[2]=clamp(E[2]*(1-.95*gain)+.92*ex/eLen+.085*(ex-hx),-1,1);
  M[2]=clamp(M[2]*(1-.78*gain)+.62*ey/eLen+.035*(ey-hy),-.7,.7);
  return {...base,H,E,M,K,following:true};
 }
 return {reset,apply};
}

`;
let cached: {source: string; result: {code:string; renderer:string} | null} | undefined;

// Apply after the seated voice patch. The encrypted V5 file stays untouched.
// All four shader hooks and the draw call have to match together.
export function addDeskGaze(source: string) {
  if (cached?.source === source) return cached.result;
  const table = [
    ["  newpos=rot(newpos,H.z);",rigidHead],
    [" float skinY=high",iris],
  ] as const;
  const boundary = source.indexOf("const images=");
  const uniform = "uniform float part;";
  const draw = "gl.uniform4fv(U.camera,crop);";
  const access = "['part','camera'";
  const head = source.slice(0,boundary);
  if (boundary<0 || head.split(uniform).length!==3 ||
      table.some(([anchor])=>head.split(anchor).length!==2) ||
      !source.includes(access) || !source.includes(draw) ||
      !deskRenderer.includes("render(current);")) {
    cached = { source, result:null };
    console.warn("[desk-r2] incompatible V5 build, using original movements");
    return null;
  }
  let patched = head.replaceAll(uniform,"uniform float part,following;");
  for (const [anchor,block] of table) {
    patched = patched.replace(anchor,()=>JSON.stringify(block).slice(1,-1)+anchor);
  }
  const code = (patched+source.slice(boundary))
    .replace(access,"['part','following','camera'")
    .replace(draw,draw+"gl.uniform1f(U.following,v.following?1:0);");
  const renderer = deskRenderer
    .replace("loadRenderer().catch(async () => {",'loadRenderer().catch(async error => { console.warn("[desk-r2] GL fallback", String(error?.message || "unavailable").slice(0,100));')
    .replace("let surface=canvas;",()=>rig+"\nconst gaze=gazeRig();\nlet surface=canvas;")
    .replace("render(current);","render(gaze.apply(current,mode,t,lag<420 ? state.target : null));");
  const result = {code,renderer:withDeskFallback(avatarCanvas)+"\n"+renderer};
  cached = {source,result};
  return result;
}

// Only used on the test desk if the original GL context cannot be created.
// Preserve the existing seated renderer. On the front view, confine the eye
// shift to the eye opening and leave the rims and the face outline untouched.
function withDeskFallback(canvasCode: string) {
  return canvasCode.replace("      blinkAt(474,", () => String.raw`      if (p.following) {
        function irisShift(x,y,tilt,blink) {
          if(blink>.4)return;
          ctx.save();
          ctx.translate(x,y);ctx.rotate(tilt);
          ctx.beginPath();ctx.ellipse(0,0,23,7.5,0,0,2*Math.PI);ctx.clip();
          ctx.rotate(-tilt);ctx.translate(-x,-y);
          ctx.globalAlpha=Math.max(0,1-blink*2.5);
          const dx=4.2*p.E[2],dy=2*p.M[2]+dx*tilt*.6;
          ctx.drawImage(front,x-34,y-17,68,34,x-34+dx,y-17+dy,68,34);
          ctx.restore();
        }
        irisShift(474,289,.17,p.E[0]);
        irisShift(614,295,-.04,p.E[1]);
      }
      blinkAt(474,`);
}

// Compatibility renderer for WebViews without a working GL context. It consumes
// the same sealed textures, pose clock and phoneme envelope as the GL renderer.
// No second media stream or unprotected image URL is needed.
export const avatarCanvas = String.raw`
async function loadV5Canvas(target) {
  const ctx=target.getContext("2d",{alpha:true});
  if (!ctx) throw Error("No canvas");
  const [front,desk]=await Promise.all([images.mainTex,images.duo].map(src=>new Promise((ok,no)=>{
    const img=new Image();
    img.onload=()=>ok(img); img.onerror=no; img.src=src;
  })));
  target.width=target.height=480;
  ctx.imageSmoothingEnabled=true;
  const src=document.createElement("canvas");
  src.width=192; src.height=116;
  const sampler=src.getContext("2d",{willReadFrequently:true});
  // Resting portrait has a toothy smile. Keep the original lip and cheek
  // texture, bringing each lower lip column up to the closed speech seam.
  sampler.drawImage(front,-437,-383);
  const original=sampler.getImageData(0,0,192,116);
  const mouths=new Map();
  function mouthImage(step,round) {
    const key=step*4+round;
    if (mouths.has(key)) return mouths.get(key);
    const patch=document.createElement("canvas");
    patch.width=192; patch.height=116;
    const p=patch.getContext("2d");
    const out=p.createImageData(192,116);
    for (let x=0;x<192;x++) {
      const u=Math.max(-1,Math.min(1,(x-96)/71.45)), arch=1-u*u;
      const edge=42.3-12.5*u*u+3.8*u;
      const originalGap=22.15*arch;
      const seam=edge+arch*(4-step*.32);
      const depth=step*2.35*Math.pow(arch,1.15+round*.5);
      for (let y=0;y<116;y++) {
        let from=y;
        if (y<seam) from=y+(edge-seam)*ease(0,seam,y);
        else if (y>=seam+depth)
          from=y+(edge+originalGap-seam-depth)*(1-ease(seam+depth,115,y));
        else from=edge+originalGap*(y-seam)/Math.max(.01,depth);
        const iy=Math.min(114,Math.max(0,Math.floor(from)));
        const j=(iy*192+x)*4, i=(y*192+x)*4, f=from-iy;
        for(let c=0;c<3;c++) out.data[i+c]=original.data[j+c]*(1-f)+original.data[j+768+c]*f;
        out.data[i+3]=255;
      }
    }
    p.putImageData(out,0,0);
    mouths.set(key,patch);
    return patch;
  }
  function blinkAt(x,y,w,h,tilt,amount) {
    if(amount<.06)return;
    ctx.save();
    ctx.globalAlpha=amount;
    ctx.translate(x,y); ctx.rotate(tilt);
    ctx.beginPath(); ctx.ellipse(0,-h*.34,w+2,h*.84,0,0,Math.PI*2); ctx.clip();
    const gradient=ctx.createLinearGradient(0,-h*1.18,0,h*.52);
    gradient.addColorStop(0,"#af6c54"); gradient.addColorStop(.66,"#e3a483");
    gradient.addColorStop(1,"#efbc99");
    ctx.fillStyle=gradient;
    ctx.fillRect(-w-3,-2*h,2*w+6,h*3);
    ctx.beginPath(); ctx.moveTo(-w,-.16*h); ctx.quadraticCurveTo(0,.64*h,w,-.15*h);
    ctx.strokeStyle="#4c241c"; ctx.lineWidth=h*.20; ctx.stroke();
    ctx.restore();
  }
  return function draw(p) {
    const atDesk=p.shot==="desk",img=atDesk?desk:front;
    const [x,y,width]=framing[atDesk?"desk":"front"];
    const k=target.width/width;
    ctx.clearRect(0,0,target.width,target.height);
    ctx.save();
    ctx.scale(k,k); ctx.translate(-x,-y);
    const moving=atDesk?0.32:1;
    ctx.translate(p.H[0]*1.8*moving,(p.H[3]+p.B[3]*5)*moving);
    const cx=atDesk?825:540, cy=atDesk?900:810;
    ctx.translate(cx,cy); ctx.rotate((p.H[2]+.7)*.008*moving); ctx.translate(-cx,-cy);
    if (atDesk) ctx.drawImage(img,435,0,819,1254,435,0,819,1254);
    else ctx.drawImage(img,0,0);
    const open=clamp(p.E[3]), rounded=clamp(Math.max(p.M[1],p.V[1]));
    if (atDesk) {
      blinkAt(813,278,23,11,.16,p.E[0]); blinkAt(896,291,18,8,0,p.E[1]);
      const gap=16*open;
      if (gap>0.4) {
        ctx.save(); ctx.translate(821,370); ctx.rotate(.26);
        ctx.scale(1-.33*rounded,1);
        ctx.beginPath(); ctx.moveTo(-31,-8);
        ctx.quadraticCurveTo(0,8-gap*.4,31,-8);
        ctx.quadraticCurveTo(0,8+gap*1.6,-31,-8);
        ctx.fillStyle="#661f1c";ctx.fill();ctx.clip();
        ctx.drawImage(front,484,425,99,14,-24,-gap*.2,48,Math.min(5,gap*.5));
        ctx.restore();
      }
      for(let n=0;n<3;n++) {
        const fx=860+22*n,fy=944-4*n,dy=2.7*Math.sin(p.K[1]+2*n);
        ctx.save();ctx.beginPath();ctx.ellipse(fx,fy,17,29,-.6,0,2*Math.PI);ctx.clip();
        ctx.drawImage(img,fx-40,fy-40,80,80,fx-40,fy-40+dy,80,80);
        ctx.restore();
      }
    } else {
      ctx.drawImage(mouthImage(Math.round(open*16),Math.round(rounded*3)),437,383);
      blinkAt(474,295,35,18,.12,p.E[0]);blinkAt(615,301,35,17,-.02,p.E[1]);
    }
    ctx.restore();
  };
}
`;

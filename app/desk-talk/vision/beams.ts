import type {Point,Reading} from "./look.ts";

// Display coordinates only. Looking into the lens has no unique intersection
// with the preview plane, so use a camera glyph as a symbolic forward target.
export function beamTarget([a,b]:Point[], [x,y]:Point, front:boolean, w:number,h:number):Point {
  const bound=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,v));
  if(front)return [w*(.5+.065*bound(x,-1,1)),h*(.113+.042*bound(y,-1,1))];
  const ox=(a[0]+b[0])/2,oy=(a[1]+b[1])/2;
  const k=Math.min(w*.33,w*.43/Math.max(.001,Math.hypot(x,y)));
  // Clip both axes by the same factor, keeping the ray's direction at edges.
  const space=(v:number,origin:number,limit:number)=>
    v===0?Infinity:Math.max(0,v>0?limit-30-origin:origin-30)/Math.abs(v);
  const t=Math.min(k,space(x,ox,w),space(y,oy,h));
  return [ox+x*t,oy+y*t];
}

export function drawBeams(ctx:CanvasRenderingContext2D,eyes:Point[],look:Reading){
  if(!look.vector || eyes.length!==2)return;
  const front=look.label==="正前方", tint=front?"#42e5ff":"#ffb12e";
  const [x,y]=beamTarget(eyes,look.vector,front,ctx.canvas.width,ctx.canvas.height);
  const ring=(cx:number,cy:number,r:number,fill=false)=>{
    ctx.beginPath();ctx.arc(cx,cy,r,0,2*Math.PI);
    if(fill)ctx.fill();else ctx.stroke();
  };
  ctx.save();
  ctx.lineCap="round";
  // One path per iris. A few narrow strokes avoid per-frame blur filters.
  ctx.beginPath();
  for(const [u,v] of eyes){ctx.moveTo(u,v);ctx.lineTo(x,y)}
  ctx.strokeStyle=tint;
  for(const [width,alpha] of [[22,.09],[13,.18],[7,.36],[4,1]]){
    ctx.lineWidth=width;ctx.globalAlpha=alpha;ctx.stroke();
  }
  ctx.strokeStyle=front?"#e5fcff":"#fff8d8";
  ctx.globalAlpha=1;ctx.lineWidth=1.65;ctx.stroke();
  for(const [u,v] of [...eyes,[x,y]]){
    const glow=ctx.createRadialGradient(u,v,1,u,v,22);
    glow.addColorStop(0,tint);glow.addColorStop(.36,tint+"70");glow.addColorStop(1,tint+"00");
    ctx.fillStyle=glow;ring(u,v,22,true);
    ctx.fillStyle="#fff";ring(u,v,3.6,true);
  }
  ctx.strokeStyle=tint;ctx.lineWidth=2.6;
  if(front){
    ctx.fillStyle="#031e2e";ring(x,y,21,true);ring(x,y,21);
    ctx.beginPath();ctx.roundRect(x-12,y-8,24,17,4);ctx.stroke();ring(x,y,4);
  } else {
    // Reticle expands slightly as the direction settles. No distance estimate.
    ring(x,y,10);ctx.globalAlpha=.78;ctx.lineWidth=2;
    ring(x,y,18+Math.min(1,look.seconds)*9);
  }
  ctx.restore();
}

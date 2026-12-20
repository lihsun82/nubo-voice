// MediaPipe 478-point mesh, in the same roll-aligned 256px ROI as the lips.
// Only emit two normalised iris centres and a coarse relative direction.
// No ID or image history. Never guess a direction from head pose alone.
export function readEyes(p, roi, width, height) {
  if (!p || p.length < 478*3 || !roi || !(width>0 && height>0 && roi.side>0)) return;
  const at=i=>[p[3*i],p[3*i+1]];
  const a=at(33), b=at(263);
  const size=Math.hypot(b[0]-a[0],b[1]-a[1]);
  if (!(size>0)) return;
  const u=(b[0]-a[0])/size, v=(b[1]-a[1])/size;
  const s=roi.side/256, cos=Math.cos(roi.angle), sin=Math.sin(roi.angle);
  if (u<.85 || Math.abs(roi.angle+Math.atan2(v,u))>.65) return;
  const xy=i=>{
    const [x,y]=at(i), dx=x-a[0], dy=y-a[1];
    return [dx*u+dy*v, dy*u-dx*v];
  };
  const [nx,ny]=xy(1), yaw=nx/size-.5, pitch=ny/size;
  if (Math.abs(yaw)>.32 || pitch<.18 || pitch>.66) return;
  function eye(left,right,top,bottom,centre) {
    const [lx,ly]=xy(left), [rx,ry]=xy(right);
    const ty=xy(top)[1], by=xy(bottom)[1], [x,y]=xy(centre);
    const w=rx-lx, open=(by-ty)/w;
    const dx=(x-(lx+rx)/2)/w, dy=(y-(ly+ry)/2)/w;
    if (!(w*s>=10 && open>=.16 && open<=.57 && Math.abs(dx)<.34 &&
          Math.abs(dy)<.27 && y>=ty-.035*w && y<=by+.035*w)) return;
    const [px,py]=at(centre);
    const cx=(roi.x+s*((px-128)*cos-(py-128)*sin))/width;
    const cy=(roi.y+s*((px-128)*sin+(py-128)*cos))/height;
    if (!(cx>0 && cx<1 && cy>0 && cy<1)) return;
    return {w,dx,dy,centre:[cx,cy]};
  }
  const l=eye(33,133,159,145,468), r=eye(362,263,386,374,473);
  if (!l || !r || Math.min(l.w,r.w)<.61*Math.max(l.w,r.w) ||
      Math.abs(l.dx-r.dx)>.21 || Math.abs(l.dy-r.dy)>.11) return;
  // Relative, unitless cues, NOT angular coordinates or a screen intersection.
  // The front camera is mirrored once here for horizontal direction only.
  const x=-((l.dx+r.dx)/2+.26*yaw);
  const y=(l.dy+r.dy)/2+.28*(pitch-.405)+.035;
  if (!Number.isFinite(x+y)) return;
  return {x,y,centres:[l.centre,r.centre]};
}

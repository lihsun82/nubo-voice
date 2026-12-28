import type {Tracked} from "./nubo-desk-vision.ts";

// Display only. Never consulted by microphone gates, wake, or handoff.
export class DeskVisualLamps {
  private frame=-Infinity;
  private eyes=-Infinity;
  private mouth=-Infinity;
  reset(){this.frame=this.eyes=this.mouth=-Infinity;}
  observe(guest:Tracked|null|undefined, eyes:boolean, t:number, now:number){
    if(!guest){this.reset();return;}
    if(!Number.isFinite(t)||t<=this.frame||t>now+10||now-t>500)return;
    this.frame=t;
    // Tolerate a brief blink or one missed mesh, not a lost speaker.
    if(eyes)this.eyes=t;
    else if(t-this.eyes>165)this.eyes=-Infinity;
    const p=guest.profile;
    if(Number.isFinite(guest.gap)&&p?.length===5&&p.every(x=>Number.isFinite(x)&&x>=0&&x<=1.25))this.mouth=t;
    else if(t-this.mouth>165)this.mouth=-Infinity;
  }
  read(now:number){
    return [this.frame,this.eyes,this.mouth].map(t=>now>=t && now-t<650);
  }
}

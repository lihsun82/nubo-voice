// The delegated lookup may arrive ahead of the final guest transcript.
// A change of transcript speaker alone is not evidence of new input.
export class InventoryTurn {
  private began=-Infinity;
  private lastSound=-Infinity;
  private onset=-Infinity;
  private sustained=false;
  private lastEnd=-Infinity;
  private revision="";

  lookup(now:number){
    this.began=now;
    this.sustained=false;
    this.revision="";
  }

  level(value:number|undefined,now:number){
    if(value===undefined || value<.025)return;
    if(now-this.lastSound>420)this.onset=now;
    this.lastSound=now;
    if(this.onset>=this.began+80 && now-this.onset>=80)this.sustained=true;
  }

  guest(delta:string,from:number|undefined,to:number|undefined,fresh:boolean,now:number){
    const gap=from!=null && Number.isFinite(this.lastEnd) ? from-this.lastEnd : 0;
    if(to!=null && Number.isFinite(to))this.lastEnd=to;
    if(!Number.isFinite(this.began))return fresh;
    this.revision=(this.revision+delta).slice(-45);
    const changed=/(?:改成|改查|改到|改為|先不要|不要查|不用查|等一下|取消|停止|換一天|instead|change to|cancel|stop|やめて)/iu.test(this.revision);
    if(changed || (fresh || gap>650) && (this.sustained || now-this.began>1800)){
      this.began=-Infinity;
      return true;
    }
    return false;
  }
}

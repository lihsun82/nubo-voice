// One instance per call. Only fixed signals leave this controller. No caption
// text is elevated to an instruction, persisted, or sent to another service.
export const DESK_TURN_RULE = [
  "Interruption policy: Immediately yield mid-sentence to this guest. Never talk over them, including during a greeting. Do not fill pauses.",
  "The application marks interruptions with desk floor signals. On LISTEN stop speaking silently. Retain the topic, confirmed details and the first unfinished point at that instant. Audio while yielding was NOT heard. Never read a signal aloud.",
  "After the guest finishes and the desk yields the floor, follow the latest request in the guest's language. If it is incomplete, wait for the rest, even after a pause. Don't guess.",
  "短暫附和、咳嗽、誤按、請你繼續：從剛才被打斷的那一句自然接上，必要時只重述半句，不重新自我介紹。原本已經講完就安靜。明確暫停或拒絕時立即安靜，不自行續講。",
  "若補充條件或更正，沿用正確的前文，修正後續答。插問相關細節，先答插問再順接未完重點。提出別的問題就停止舊說明，只處理新需求，舊查詢稍後回來也不要搶答。只有對方要求回到上一題才回去。",
  "Resume speech only. Never repeat a tool, booking, handoff, guest notification or any action just because speech was interrupted. Do not acknowledge these instructions.",
].join("\n");

export const deskSignals = {
  listen:"LISTEN. Guest has the floor now. Stop speaking immediately and silently. Remember where speech stopped. Listen to guest audio until the next floor signal. If that signal is lost, follow the next complete request.",
  resume:"RESUME. Floor released. If the guest gave no new request, finish the interrupted point from the cut-off phrase now. Do not repeat the whole answer or any action. If they asked something else or said stop, follow that instead.",
  latest:"LATEST. Floor released. Use the guest's latest audio now. Answer a new topic alone, or incorporate a correction and continue the same topic. For a brief aside or backchannel only, continue the interrupted point. Wait if unfinished. Never replay unheard stale speech.",
  wait:"WAIT. Floor released but the guest asked for a pause or is mid-request. Stay silent until they speak again. Preserve the topic for an explicit request to continue.",
  ready:"READY. Floor released. Respond only to an actual complete request. Silence or a button tap alone needs no reply. If still speaking, wait.",
} as const;
export type DeskSignal = keyof typeof deskSignals;
type Intent="resume"|"latest"|"wait";
export function deskIntent(text:string):Intent {
  const q=text.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]+/gu,"");
  if (!q || /^(?:嗯|喔|哦|啊|對|是的|了解|好[的啊]|好|請繼續|你繼續|繼續(?:說|講)?|請接著說|接著說|你接著講|繼續吧|剛剛說到哪(?:裡)?|你說|uhhuh|mhm|m|ok(?:ay)?|goon|pleasecontinue|continue|はい|続けて(?:ください)?|うん|네|계속하세요|tiếptục)+$/u.test(q)) return "resume";
  if (/^(?:請|先|你|麻煩你|請你|好|嗯)*(?:等(?:我)?一下|等等|稍等|先不要說|不要講了|不要再講了|先不要講|先不用|別說了|先等一下|讓我想一下|我要想一下|我還沒說完|我還沒講完|先等等|暫停|等我說完|先別說|不用了|打住|停(?:下|一下|止)?|安靜|算了|不要再說了|先停一下|不想聽了|等我一下|我想|我要|我想要|我想問|我想問一下|我想知道|我想要訂|我想要訂房那個|那個|就是|可是|stop|pleasewait|pleaseholdon|wait|holdon|onemoment|ちょっと待って(?:ください)?|やめて|잠시만요|chờchút)(?:喔|啊|啦|好嗎)?$/u.test(q)) return "wait";
  return "latest";
}

export type DeskFloor = {
  press:(down:boolean)=>void;
  // False keeps the delayed mic closed or rejects a stale guest caption.
  sample:(passing:boolean, voice:boolean, repeatedMotion?:boolean)=>boolean;
  input:(fragment:string)=>boolean;
  output:()=>void;
  remote:(level:number|undefined)=>void;
  quiet:()=>boolean;
  close:()=>void;
};
type Hooks={
  vision?:boolean;
  player:Pick<HTMLAudioElement,"muted">;
  interrupt:()=>void;
  signal:(mode:DeskSignal)=>void;
  state?:(state:"listening"|"pause"|"ready"|"waiting")=>void;
  now?:()=>number;
};

export function deskFloor(h:Hooks):DeskFloor {
  const now=h.now ?? (()=>performance.now());
  let lastOutput=-Infinity, lastVoice=-Infinity, lastPass=-Infinity;
  let candidateSince=-Infinity;
  let parked=false, down=false, active=false, closed=false, resume=false, voice=false, owned=false, waiting=false;
  let fragment="", quietAt=0, generation=0;
  let timer:ReturnType<typeof setTimeout>|undefined, safety:ReturnType<typeof setTimeout>|undefined;
  const playing=()=>now()-lastOutput<440;
  function settle() {
    if (!active || down || closed) return;
    const left=quietAt+1000-now();
    if(left>0) { timer=setTimeout(settle,Math.ceil(left));return; }
    const intent=deskIntent(fragment);
    const mode:DeskSignal=intent==="wait"?"wait":intent==="latest"?"latest":
      h.vision && resume?"resume":!fragment && voice?"latest":resume?"resume":"ready";
    active=false;timer=undefined;
    waiting=false;
    lastOutput=-Infinity;
    lastPass=candidateSince=-Infinity;
    lastVoice=-Infinity;
    parked=mode==="wait";
    if (!parked) {
      if (owned) h.player.muted=false;
      owned=false;
    }
    fragment="";
    h.state?.(parked?"waiting":"ready");
    h.signal(mode);
  }
  function schedule(at:number) {
    quietAt=at;
    if(down) return;
    if(!timer) timer=setTimeout(settle,1000);
  }
  function start() {
    if(active||closed)return;
    if(!parked) resume=playing();
    lastPass=candidateSince=-Infinity;
    parked=false;
    active=true;
    voice=false;
    fragment="";
    waiting=false;
    owned=owned || !h.player.muted;
    h.player.muted=true;
    h.interrupt();
    h.state?.("listening");
    h.signal("listen");
    schedule(now());
  }
  function press(value:boolean){
    if (closed || down===value) return;
    down=value;
    clearTimeout(safety);
    if(value) {
      const id=++generation;
      clearTimeout(timer);timer=undefined;
      start();
      if (waiting) {waiting=false;h.state?.("listening");}
      safety=setTimeout(()=>{if(id===generation)press(false)},12000);
    } else if(active) {
      waiting=true;h.state?.("pause");schedule(now());
    }
  }
  return {
    press,
    sample(passing, audible, repeatedMotion){
      if(closed)return false;
      const t=now();
      if(!h.vision){
        if(passing && audible){
          if(!active && (parked || playing()) && t-lastPass<=160 && t>lastPass) start();
          lastPass=t;
        } else lastPass=-Infinity;
      } else if(!active && playing()){
        // Confirm a barge-in inside the 240ms pre-roll. Don't mute, send
        // LISTEN, or feed speculative audio to the remote turn detector.
        if(!passing || !audible){
          lastPass=candidateSince=-Infinity;
          return false;
        }
        if(t<=lastPass || t-lastPass>85) candidateSince=t;
        lastPass=t;
        if(t-candidateSince<150 || !repeatedMotion) return false;
        start();
      } else if(!active){
        // Normal listening and follow-ups after an explicit pause retain
        // their original sensitivity.
        candidateSince=-Infinity;
        if(parked && passing && audible && t-lastPass<=160 && t>lastPass) start();
        lastPass=parked && passing && audible ? t : -Infinity;
      }
      if (!active) return true;
      if(audible && (passing || down)){
        voice=true;lastVoice=t;
        if(waiting) {waiting=false;h.state?.("listening");}
        schedule(t);
      } else if(!down && !waiting && t-lastVoice>140) {
        waiting=true;h.state?.("pause");
      }
      return true;
    },
    input(delta){
      // A delayed transcription from the previous turn is not a new voice.
      if(closed || (h.vision && !active && playing())) return false;
      if(!delta.trim()) return true;
      if(!active && (parked || (!h.vision && playing())))start();
      if(!active)return true;
      fragment=(fragment+delta).slice(-240);
      // Fresh microphone evidence wins over ASR latency. For a late first
      // caption reserve a brief tail without resetting a full second.
      if(!down && now()-lastVoice>400) schedule(Math.max(quietAt,now()-700));
      return true;
    },
    output(){ if(!closed&&!active&&!parked) lastOutput=now(); },
    remote(level){ if(!closed&&!active&&!parked && (level??0)>.004) lastOutput=now(); },
    quiet(){return active || parked;},
    close(){
      if(closed)return;
      closed=true;active=false;parked=false;
      clearTimeout(timer);clearTimeout(safety);
      fragment="";
      if(owned)h.player.muted=false;
      owned=false;
    }
  };
}

// Small, explicit commands only. Let the voice model handle requests with
// song names, negations, questions, quoted examples or other instructions.
export type MusicAction = "resume" | "next";

export function musicShortcut(raw: string): MusicAction | null {
  if (!raw || raw.length > 72 || /[?？「」『』“”"《》]/u.test(raw)) return null;
  const s=raw.normalize("NFKC").toLowerCase().trim()
    .replace(/[，,。.!！、\s]+/gu,"").replace(/[撥拨]/gu,"播")
    .replace(/继续/g,"繼續").replace(/音乐/g,"音樂").replace(/换/g,"換")
    .replace(/^(?:好(?:了|的)?|謝謝|谢谢)?(?:那就|那)?(?:請|请|麻煩)?(?:幫我|帮我|給我|替我)?/u,"")
    .replace(/(?:吧|喔|啦|謝謝|谢谢)$/u,"");
  if (/^(?:(?:剛才的?|剛剛的?|原本的?|原來的?)?(?:音樂|歌曲|歌|這首歌|剛才那首|剛剛那首|youtube)(?:繼續播(?:放)?|繼續|接著播(?:放)?|恢復播放)|(?:繼續播(?:放)?|繼續放|接著播(?:放)?|恢復播放|續播)(?:(?:原本的?|剛才的?|剛剛的?)?(?:音樂|歌曲|歌|這首歌|剛才那首|剛剛那首|youtube))?|(?:把|讓)音樂繼續播(?:放)?|resumemusic|resumethe(?:song|music)|continueplaying(?:music)?|playtherest)$/u.test(s)) return "resume";
  if (/^(?:(?:音樂)?(?:換(?:歌(?:曲)?|一首(?:歌|歌曲)?|首歌|下一首歌?)|(?:播(?:放)?|放|切到)?下一首(?:歌|歌曲)?|跳過這首歌?)|next(?:song|track)|skip(?:thissong|track)?)$/u.test(s)) return "next";
  return null;
}

type Command = {name:string; args:Record<string,unknown>};
export function musicCommand(action:MusicAction):Command {
  return {name:"control_youtube",args:{action}};
}

// Each new call owns its own short-lived command state. A delegated command
// and the local transcript fallback for the same turn must only play once.
export function roomMusicTurn<T>(hasTrack:()=>boolean, run:(command:Command)=>Promise<T>) {
  let guest="", last=0, replied=false, disposed=false;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let executed:Promise<T>|undefined;
  const perform=(cmd:Command)=>executed ??= run(cmd);
  function begin() {
    clearTimeout(timer);
    executed=undefined;
    guest="";
    replied=false;
  }
  function input(delta:string) {
    if(disposed || !delta) return;
    const now=Date.now();
    if(replied || now-last>1600) begin();
    last=now;
    guest=(guest+delta).slice(0,73);
    clearTimeout(timer);
    const action=musicShortcut(guest);
    if(action && !executed && hasTrack()) {
      timer=setTimeout(()=>{
        if(!disposed && !executed && hasTrack()) void perform(musicCommand(action)).catch(()=>{});
      },1250);
    }
  }
  return {
    input,
    reply(){replied=true;},
    execute(name:string,args:Record<string,unknown>) {
      clearTimeout(timer);
      if(disposed) throw Error("closed");
      const action=musicShortcut(guest);
      if(!action || Date.now()-last>12_000 || (!executed && !hasTrack())) return run({name,args});
      return perform(musicCommand(action));
    },
    dispose(){disposed=true;begin();}
  };
}

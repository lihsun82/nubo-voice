// Only retry the existing remote player. Never create a second stream,
// resubmit a question, or override a guest-requested pause.
export function replyRecovery(player:Pick<HTMLMediaElement,"paused"|"play">,
  eligible:()=>boolean, blocked:()=>void, restored:()=>void){
  let closed=false, pending=false, limited=false;
  let retry:ReturnType<typeof setTimeout>|undefined;
  let watchdog:ReturnType<typeof setTimeout>|undefined;
  const check=()=>{
    if(closed || !eligible())return;
    if(!player.paused){limited=false;return;}
    if(pending||limited||retry)return;
    const attempt=(last:boolean)=>{
      retry=undefined;
      if(closed||!eligible()||!player.paused)return;
      pending=true;
      watchdog=setTimeout(()=>{if(!closed && pending && eligible() && player.paused)blocked();},1200);
      const fail=(err:unknown)=>{
        pending=false;clearTimeout(watchdog);
        if(closed || !eligible() || !player.paused)return;
        if(last || (err as {name?:string})?.name==="NotAllowedError"){limited=true;blocked();return;}
        retry=setTimeout(()=>attempt(true),180);
      };
      try{
        void player.play().then(()=>{
          if(player.paused){fail(null);return;}
          pending=false;clearTimeout(watchdog);
          if(!closed)restored();
        },fail);
      }catch(e){fail(e);}
    };
    attempt(false);
  };
  return {check,close(){closed=true;clearTimeout(retry);clearTimeout(watchdog);}};
}

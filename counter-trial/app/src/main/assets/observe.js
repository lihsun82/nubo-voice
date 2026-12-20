(function(approvedOrigin,config){
// NUBO Jinxin desk pilot. Read only structural markers in the kiosk frame.
// No network, storage, device access, transaction actions, values or text.
(() => {
  "use strict";
  const recipient = "https://nubo-jinxin-voice-test-testing.up.railway.app";
  const expires = Date.parse("2026-12-27T00:00:00+08:00");
  const protocol = "ainubo.counter.v1";
  const eligible = () => location.origin === approvedOrigin &&
    ["/kiosk/","/kiosk/index.html"].includes(location.pathname) && !location.search && !location.hash &&
    Date.now() < expires && parent !== window && window.top === parent;
  if (!eligible()) return;
  const routeNames = new Map(Object.entries(config.pages));
  let dialogAction="", nonce="", previous="", observer, lease, attached=false;
  let lastSwipe=-Infinity;
  function identify(){
    const root = document.querySelector(config.selectors[0]);
    if (!root || (root.dataset.app && root.dataset.app !== "kiosk")) return "";
    const route = root.dataset.route;
    if(!route) return "";
    const has = s => Boolean(root.querySelector(s));
    const dialog = document.querySelector(config.selectors[1]);
    if (dialog) {
      if (dialog.querySelector("[data-lang]")) return "language";
      if (dialog.querySelector(config.selectors[2])) return dialogAction === "walkin" ? "walkin" : "staff";
      if (dialog.querySelector(config.selectors[3])) return "returned";
      if(dialogAction === "leaving") return "leaving";
      if(dialogAction === "lost") return "lost";
      return "notice";
    }
    dialogAction="";
    const page = routeNames.get(route) || "other";
    if (page === "leaveError") return page;
    if (page === "cards" && has(config.selectors[4])) return "cardReview";
    if (has(config.selectors[5])) {
      if (page==="manual" || page==="scan") return "lookupError";
      if (page==="order") return "blockedOrder";
      if (page==="invoice" || page==="contact") return "formError";
      if (page==="cards") return "cardReview";
      return "help";
    }
    if (page==="order" && has(config.selectors[6])) return "blockedOrder";
    if (page==="documents") {
      if (has(config.selectors[7])) return "documents";
      if (has(config.selectors[8])) return "retake";
      if (has(config.selectors[9])) return "docsReady";
      if (has(config.selectors[10])) return "upload";
    }
    if (page==="payment") {
      if (has(config.selectors[11])) return "balance";
      if (has(config.selectors[12])) return "payWait";
    }
    if (page==="invoice" && has(config.selectors[13])) return "invoiceTax";
    if (page==="cards") {
      if (has(config.selectors[14])) return "cardScan";
      if (has(config.selectors[15])) return "cards";
      if (has(config.selectors[16]) && has(config.selectors[17]) && !has(config.selectors[18])) {
        return has(config.selectors[19]) ? "takeNext" : "takeCard";
      }
      return "dispensing";
    }
    if (page==="restForm" && !has(config.selectors[20])) return "restWait";
    if (page==="returnProgress" && has(config.selectors[21])) return "returnNext";
    return page;
  }
  function send(type,step) {
    if (!nonce || !eligible() || document.hidden) return;
    const message={protocol,nonce,type};
    if (step) message.step=step;
    parent.postMessage(message,recipient);
  }
  function report(force=false) {
    if (!eligible()) return pause();
    if (!nonce || document.hidden) return;
    const code=identify();
    if (code && (force===true || code!==previous)) { previous=code;send("step",code); }
  }
  function action(e) {
    if (!e.isTrusted || e.repeat || !nonce || document.hidden || !eligible()) return;
    if (e.type==="click") {
      const hit = selector => e.target?.closest?.(selector);
      dialogAction = hit(config.selectors[22]) ? "walkin" :
        hit(config.selectors[23]) ? "lost" :
        hit(config.selectors[24]) ? "leaving" : "";
    }
    if(e.type==="touchmove" || e.type==="wheel"){
      const now=performance.now();
      if(now-lastSwipe<120)return;
      lastSwipe=now;
    }
    send("action");
  }
  const events=["pointerdown","pointerup","touchmove","wheel","input","keydown","change","click"];
  function pause(){
    observer?.disconnect();clearTimeout(lease);observer=undefined;
    if (attached) for (const name of events) document.removeEventListener(name,action,true);
    nonce=previous=dialogAction="";attached=false;
  }
  function listen(e){
    if(!eligible() || document.hidden || e.source!==parent || e.origin!==recipient ||
       e.data?.protocol!==protocol || typeof e.data.nonce!=="string" || !/^[a-f0-9]{32}$/.test(e.data.nonce))return;
    if(e.data.type==="disconnect" && nonce===e.data.nonce)return pause();
    if(e.data.type!=="connect")return;
    if(nonce!==e.data.nonce) {if(nonce)pause();nonce=e.data.nonce;}
    if(!attached) {
      attached=true;
      for(const name of events)document.addEventListener(name,action,{capture:true,passive:true});
      observer=new MutationObserver(()=>report());
      observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,
        attributeFilter:["data-route","data-app","data-status","disabled","open"]});
    }
    clearTimeout(lease);
    lease=setTimeout(pause,15000);
    send("present");
    report(true);
  }
  window.addEventListener("message",listen);
  window.addEventListener("pagehide",pause);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)pause()});
})();

})

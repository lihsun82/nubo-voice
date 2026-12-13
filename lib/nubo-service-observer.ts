import {subscribe} from "node:diagnostics_channel";
import type {IncomingMessage,ServerResponse} from "node:http";
import {countService,serviceStore} from "./nubo-service-store.ts";

// Count only the eight POST routes. No body, user, room, query or headers.
const paths=new Map(["web-voice","places/search","room-youtube","current-info","weather",
  "pms/v1/availability","pms/v1/reservation","notify/guest-service"].map((path,i)=>["/api/"+path,i]));
const state=globalThis as typeof globalThis & {nuboServiceObserver?:boolean};
let warned=0;
function warn(){
  if(Date.now()-warned>60000){
    console.warn("[nubo-report] service counter unavailable");
    warned=Date.now();
  }
}
export function registerObserver(){
  if(state.nuboServiceObserver)return;
  try{serviceStore();}catch{warn();}
  subscribe("http.server.request.start",message=>{
    try{
      const {request,response}=message as {request:IncomingMessage;response:ServerResponse};
      if(request.method!=="POST")return;
      const index=paths.get((request.url||"").split("?",1)[0].replace(/\/$/,""));
      if(index===undefined)return;
      const at=Date.now();
      let handled=false;
      function end(status:number){
        if(handled)return;
        handled=true;
        // Never delay sending a service response for an analytics write.
        setImmediate(()=>{try{countService(index!,status,at);}catch{warn();}});
      }
      response.once("finish",()=>end(response.statusCode));
      response.once("close",()=>end(response.writableFinished?response.statusCode:499));
    }catch{warn();}
  });
  state.nuboServiceObserver=true;
  console.info("[nubo-report] service counters ready");
}

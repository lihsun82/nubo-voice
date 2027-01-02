// Test-only, attended handoff. No PMS credentials, order executor or device commands.
// A separate signed-in employee must check the real room and act on the single request.
import {randomInt,randomUUID} from "node:crypto";
type State="waiting"|"paired"|"requested"|"reviewing"|"submitted"|"taken"|"uncertain"|"stopped"|"expired";
type Entry={choices:string[];version:number;ref:string;desk:string;code:string;until:number;beat:number;state:State;tablet?:string;
 room?:string;confirmed?:number;deadline?:number;start?:string;end?:string;cleanup:number};
type Payload=Record<string,unknown>;
const exact=(v:Payload,keys:string)=>Object.keys(v).sort().join(" ")===keys;
const fail=(status:number):never=>{throw Object.assign(Error('unavailable'),{status})};
const present=(v:Entry,s:string)=>s===v.desk;
const fmt=(t:number)=>new Date(t+28800000).toISOString().slice(0,16);
const openState=(s:State)=>s==="waiting"||s==="paired"||s==="requested";
export function newRelay(){
 const entries=new Map<string,Entry>(),attempts=new Map<string,number[]>();
 function expire(v:Entry,now:number){
   if(openState(v.state)&&now>=(v.deadline??v.until))v.state="expired";
   if(v.state==="reviewing"&&now>=(v.deadline??v.until))v.state="uncertain";
   if(v.state==="submitted"&&v.confirmed&&now>v.confirmed+15*60000)v.state="uncertain";
 }
 return function relay(session:string,op:Payload,now=Date.now()){
  if(!session||!op||typeof op!=="object"||Array.isArray(op))return fail(400);
  for(const [ref,x] of entries){
   expire(x,now);
   if(x.cleanup<=now)entries.delete(ref);
  }
  for(const [key,values] of attempts)if(!values.length||values.at(-1)!<now-60000)attempts.delete(key);
  const limit=(id:string,max:number)=>{
    const a=(attempts.get(id)||[]).filter(x=>x>now-60000);
    if(a.length>=max)return fail(429);
    attempts.set(id,[...a,now]);
  };
  const mine=[...entries.values()].find(x=>x.desk===session||x.tablet===session);
  let v:Entry;
  if(op.op==="listen"&&exact(op,"choices op")){
   if(!Array.isArray(op.choices)||!op.choices.length||op.choices.length>34||
     !op.choices.every((n:unknown)=>typeof n==="string"&&/^[1-9][0-9]{2,3}$/.test(n))||
     new Set(op.choices).size!==op.choices.length)return fail(400);
   if(mine){if(!present(mine,session))return fail(409);v=mine}
   else{
    if(entries.size>=32)return fail(429);limit("open",8);
    const code=randomInt(100000000000,1000000000000).toString();
    if([...entries.values()].some(e=>e.code===code))return fail(409);
    v={choices:[...op.choices],version:1,ref:randomUUID(),desk:session,code,until:now+15*60000,beat:now,state:"waiting",cleanup:now+45*60000};
    entries.set(v.ref,v);
   }
  }else if(op.op==="pair"&&exact(op,"code op")&&typeof op.code==="string"&&/^\d{12}$/.test(op.code)){
   limit("pair",30);limit("pair:"+session,5);
   const match=[...entries.values()].find(x=>x.code===op.code);
   if(mine||!match||match.state!=="waiting"||match.desk===session||now-match.beat>90000)return fail(403);
   v=match;v.tablet=session;v.state="paired";v.code="";
  }else{
   if(!mine||typeof op.ref!=="string"||op.ref!==mine.ref)return fail(404);
   v=mine;
   const desk=present(v,session);
   if(op.op==="read"&&exact(op,"op ref")){
    if(desk)v.beat=now;
   }else if(!desk&&op.op==="request"&&exact(op,"attended op ref reserved room single version")&&
     op.attended===true&&op.reserved===true&&op.single===true&&typeof op.room==="string"&&/^[1-9][0-9]{2,3}$/.test(op.room)){
    if(op.version!==v.version)return fail(412);
    if(v.confirmed){if(v.room!==op.room)return fail(409)}
    else{
      if(v.state!=="paired"||now>=v.until)return fail(409);
      if(now-v.beat>90000)return fail(503);
      if(!v.choices.includes(op.room))return fail(422);
      v.state="requested";v.room=op.room;v.confirmed=now;v.deadline=now+180000;
    }
   }else if(op.op==="stop"&&exact(op,"op ref")&&openState(v.state)){
     v.state="stopped";v.code="";
   }else if(desk&&op.op==="review"&&exact(op,"op ref")&&v.state==="requested"){
     v.state="reviewing";v.deadline=now+240000;
   }else if(desk&&op.op==="unavailable"&&exact(op,"op ref version")&&op.version===v.version&&v.state==="reviewing"){
     v.choices=v.choices.filter(n=>n!==v.room);
     v.room=undefined;v.confirmed=undefined;v.deadline=undefined;v.version++;
     v.state=now<v.until&&v.choices.length?"paired":"stopped";
   }else if(desk&&op.op==="reject"&&exact(op,"op ref")&&v.state==="reviewing"){
     v.state="stopped";
   }else if(desk&&op.op==="uncertain"&&exact(op,"op ref")&&["reviewing","submitted"].includes(v.state)){
     v.state="uncertain";
   }else if(desk&&op.op==="submit"&&exact(op,"op ref start")&&v.state==="reviewing"&&
       typeof op.start==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(op.start)){
     const t=Date.parse(op.start+":00+08:00");
     if(!Number.isFinite(t)||fmt(t)!==op.start||t>now||t<Math.floor(v.confirmed!/60000)*60000||now-t>300000)return fail(400);
     v.state="submitted";v.start=op.start;v.end=fmt(t+600000);
   }else if(desk&&op.op==="taken"&&exact(op,"op ref")&&v.state==="submitted"){
     v.state="taken";
   }else return fail(409);
  }
  return {version:v.version,choices:v.state==="paired"?[...v.choices]:[],state:v.state,ref:v.ref,until:v.until,online:now-v.beat<90000,room:v.room,confirmed:v.confirmed,deadline:v.deadline,
    start:v.start,end:v.end,...(v.desk===session&&v.state==="waiting"?{code:v.code}:{})};
 };
}
export const relay=newRelay();

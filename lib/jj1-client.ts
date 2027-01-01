import {confirmation,promptedForChoice,keyName,speechFor,type Intent,type View} from "./jj1-sci.ts";
import {deskFields,practiceCode} from "./desk-order.ts";
const errors:Record<number,string>={
 401:"測試連結已過期或未帶入邀請碼，請重開完整連結。",
 403:"這個分頁無法使用測試站。請用 JJ1 的 Chrome 無痕分頁開啟完整連結。",
 409:"進度已變更，請重新讀取。系統不會自動重送。",
 410:"這筆測試已逾時，請回櫃檯重新開始。",
 422:"無法核對測試資料，請確認單號、姓氏或入住條件。",
 429:"測試次數較多，請稍候一分鐘。"
};
export async function requestJJ1<T>(payload:object,abort?:AbortSignal):Promise<T>{
 let response:Response;
 try{
  const timeout=AbortSignal.timeout(9000);
  response=await fetch("/api/jj1",{method:"POST",headers:{"Content-Type":"application/json","X-JJ1":"T3"},
    redirect:"error",cache:"no-store",credentials:"same-origin",signal:abort?AbortSignal.any([abort,timeout]):timeout,
    body:JSON.stringify(payload)});
 }catch{throw Error("連線中斷，請重新讀取進度。")}
 if(!response.ok)throw Error(errors[response.status]||"SCI 測試服務未回應，請稍後重試。");
 const result=await response.json();
 if(result?.sandbox!=="SCI-JJ1-T3")throw Error("未連到測試環境，已停止。");
 return result as T;
}
export const act=(flow:string,op:string,revision=0,signal?:AbortSignal)=>requestJJ1<View>({flow,op,revision},signal);
export type Notice={offer?:View;message:string;waiting?:boolean};
export const message=(e:unknown)=>e instanceof Error?e.message:"無法取得進度，請重新開始。";
export function enterSCI(flow:string){
 sessionStorage.setItem(keyName,flow);
 location.replace("/jj1/sci");
}
function parseSmall(n:string){return Number(n)||"零一二三四五六七".indexOf(n.replace("兩","二"))}
// Fallback for complete, unambiguous guest sentences, never for partial captions.
export function simpleIntent(words:string):Intent|null{
 const t=words.normalize("NFKC").replace(/[。？！?！!，,、\s]/gu,"");
 if(/取消|不用|改天|不訂|假如|如果|明天|後天|明晚|下週|看看|暫時|舉例|不要/.test(t))return null;
 const m=t.match(/^(?:我(?:有訂房|已經訂好房|在Booking訂好了)?)?(?:來源|平台|測試|Booking)?(?:訂單|訂房)?(?:編號|單號)(?:是)?([0-9零〇一幺二兩三四五六七八九]{8})(?:我)?姓(林|陳)$/iu);
 if(m){
  const f=deskFields({sourceOrderNo:m[1],surname:m[2]});
  if(f)return {kind:"booked",fixture:practiceCode(f)};
 }
 const stay=t.match(/^(?:你好|您好)?(?:我|我們)?(?:想|要|想要|請問)?(?:訂房|住宿|訂)?(?:今晚|今天|今天晚上|現在)(?:有|我們|要|想)?([1-4一二三四兩])(?:個人|個大人|人|位|位大人)(?:要|想|訂)?(?:住|訂)([1-7一二三四五六七兩])(?:晚|夜)(?:有房嗎|有房間嗎|還有房嗎|請問有房嗎|要訂房|雙人房|可以嗎|謝謝)?$/u);
 if(!stay)return null;
 return {kind:"new",arrival:"today",guests:parseSmall(stay[1]),nights:parseSmall(stay[2])};
}

export class JJ1Call {
 private request:AbortController|undefined;
 private offer:View|null=null;
 private readyAtStart:View|null=null;
 private question="";
 private busy=false;
 private timer:ReturnType<typeof setTimeout>|undefined;
 private epoch=0;
 private inTurn=false;
 private lookupThisTurn=false;
 private notify:(v:Notice)=>void;
 private open:(flow:string)=>void;
 constructor(notify:(v:Notice)=>void,open:(flow:string)=>void=enterSCI){this.notify=notify;this.open=open;}
 private invalidate(){
  ++this.epoch;this.request?.abort();this.request=undefined;
  clearTimeout(this.timer);this.offer=null;this.readyAtStart=null;this.question="";this.busy=false;
 }
 reset(){this.invalidate();this.inTurn=false;this.lookupThisTurn=false;this.notify({message:""});}
 begin(){
  if(this.busy)return;
  this.inTurn=true;this.lookupThisTurn=false;
  if(this.request){this.invalidate();this.notify({message:""});}
  this.readyAtStart=this.offer;
 }
 reply(delta:string){if(this.offer)this.question=(this.question+delta).slice(-500)}
 async finish(text:string){
  if(this.busy||!this.inTurn)return;
  this.inTurn=false;
  const prior=this.readyAtStart;
  if(prior&&prior===this.offer&&confirmation(text,prior.order.kind,promptedForChoice(this.question))){
   return this.confirm();
  }
  if(prior&&prior===this.offer){
   this.reset();
   if(/不要|取消|算了|不用|不訂|先等|等一下|cancel|no thanks/iu.test(text)){
    this.notify({message:"已取消，沒有建立訂單。"});return;
   }
  }
  if(!this.lookupThisTurn){
   const fallback=simpleIntent(text);
   if(fallback)await this.propose(fallback);
  }
 }
 async tool(name:string,args:Record<string,unknown>){
  if(this.busy)return {ok:false,speechText:"請看螢幕。"};
  let input:Intent|null=null;
  if(name==="desk_lookup_source_order"){
   const fields=deskFields(args);
   if(fields)input={kind:"booked",fixture:practiceCode(fields)};
  }else if(name==="jj1_quote"&&args.arrival==="today"&&typeof args.guests==="number"&&
    typeof args.nights==="number"&&(!("roomCode" in args)||typeof args.roomCode==="string")){
   input={kind:"new",arrival:"today",guests:args.guests,nights:args.nights,
    ...(typeof args.roomCode==="string"?{roomCode:args.roomCode}:{})};
  }
  if(!input){this.reset();return {ok:false,speechText:"請核對測試資料，僅限今天到店。"};}
  this.lookupThisTurn=true;
  const current=this.offer?.order;
  if(current&&!this.readyAtStart&&input.kind==="new"&&current.kind==="new"&&
    !input.roomCode&&current.guests===input.guests&&current.nights===input.nights && this.offer)
    return {ok:true,speechText:speechFor(this.offer)};
  return this.propose(input);
 }
 async propose(intent:Intent){
  if(this.busy)return {ok:false};
  this.invalidate();
  const seq=this.epoch;
  const controller=this.request=new AbortController();
  this.notify({message:"正在核對測試資料…",waiting:true});
  try{
   const result=await requestJJ1<View>({op:"quote",intent},controller.signal);
   if(seq!==this.epoch||controller.signal.aborted||result.step!=="quote")return {ok:false,superseded:true};
   this.offer=result;
   this.notify({offer:result,message:""});
   this.timer=setTimeout(()=>{if(seq===this.epoch){this.reset();this.notify({message:"報價已逾時，請重新詢問。"})}},120000);
   return {ok:true,speechText:speechFor(result)};
  }catch(e){
   if(seq!==this.epoch)return {ok:false,superseded:true};
   const speechText=message(e);this.notify({message:speechText});return {ok:false,speechText};
  }finally{if(this.request===controller)this.request=undefined;}
 }
 async confirm(){
  const offer=this.offer;
  if(!offer||this.busy)return;
  this.busy=true;clearTimeout(this.timer);
  const seq=this.epoch;
  const controller=this.request=new AbortController();
  this.notify({message:"正在帶入 SCI 測試訂單…",waiting:true});
  try{
   let result:View;
   try{result=await act(offer.flow,"confirm",offer.revision,controller.signal)}
   catch(e){
    if(controller.signal.aborted)throw e;
    result=await act(offer.flow,"read",0,controller.signal);
    if(result.step==="quote")throw e;
   }
   if(seq!==this.epoch||controller.signal.aborted)return;
   if(result.step!=="order"||result.flow!==offer.flow||result.ref!==offer.ref||JSON.stringify(result.order)!==JSON.stringify(offer.order))
    throw Error("訂單有異動，請重新確認。");
   this.open(offer.flow);
  }catch(e){
   if(seq!==this.epoch)return;
   this.reset();this.notify({message:message(e)});
  }finally{if(this.request===controller)this.request=undefined;}
 }
}

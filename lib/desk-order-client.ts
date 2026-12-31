import {deskFields,practiceCode,type DeskAnswer,type DeskOrderMode} from "./desk-order.ts";

export async function submitDeskOrder(input:unknown,mode:DeskOrderMode,signal:AbortSignal,
  send:typeof fetch=fetch):Promise<DeskAnswer>{
  if (signal.aborted || (mode!=="practice"&&mode!=="live"))return {via:"none",outcome:"unavailable"};
  const fields=deskFields(input);
  if(!fields)return {via:"none",outcome:"invalid"};
  const unavailable:DeskAnswer={via:"none",outcome:"unavailable"};
  try{
    const r=await send("/api/desk-live/source-order",{
      method:"POST",credentials:"same-origin",cache:"no-store",redirect:"error",
      headers:{"X-Nubo-Desk-Trial":"1","Content-Type":"application/json"},
      body:JSON.stringify(mode==="practice"?{fixture:practiceCode(fields)}:fields),signal:AbortSignal.any([signal,AbortSignal.timeout(5500)])});
    if (r.status===401||r.status===403) return {via:"none",outcome:"expired"};
    if (r.status===429)return {via:"none",outcome:"limited"};
    if (!r.ok||signal.aborted)return unavailable;
    const result=await r.json();
    if(!signal.aborted && result?.via===(mode==="practice"?"practice":"pms") && (result.outcome==="verified"||result.outcome==="review")
      && typeof result.asOf==="string" && Number.isFinite(Date.parse(result.asOf))){
      return {via:mode==="practice"?"practice":"pms",outcome:result.outcome,asOf:result.asOf};
    }
  }catch{ /* Do not retry with a different order identifier or a cached answer. */ }
  return unavailable;
}

import {randomBytes,randomUUID} from "node:crypto";
import {createSourceOrderReader} from "../integrations/jinxin-pms/source-order.mjs";
import {arrivalDate,hotel,liveOrderQuery,orderConfiguration} from "./desk-order-live.ts";
import type {DeskAnswer} from "./desk-order.ts";

const down=():DeskAnswer=>({outcome:"unavailable",via:"none"});

// Only the enumerated, synthetic fixtures travel between JJ1 and the test app.
// In this path send() is a local function. Never forward a practice input to PMS.
export async function trialRoundTrip(caseId:unknown,signal:AbortSignal):Promise<DeskAnswer>{
  if(orderConfiguration()!=="missing" || signal.aborted)return down();
  const ids=["valid","surname","internal","duplicate","cancelled","checked","tomorrow","unmatched"];
  if(typeof caseId!=="string"||!ids.includes(caseId))return {outcome:"invalid",via:"none"};
  const token=randomBytes(32).toString("hex");
  const today=Date.now();
  const row={propertyId:hotel,sourceOrderNo:"00123456",surname:"林",status:"confirmed",stayStatus:"not_checked_in",
    checkIn:arrivalDate(today),checkOut:arrivalDate(today+86400000)};
  const rows=[row,{...row,sourceOrderNo:"00123457",status:"cancelled"},
    {...row,sourceOrderNo:"00123458"},{...row,sourceOrderNo:"00123458"},
    {...row,sourceOrderNo:"00123459",stayStatus:"checked_in"},
    {...row,sourceOrderNo:"00123460",checkIn:row.checkOut,checkOut:arrivalDate(today+172800000)}];
  const handle=createSourceOrderReader({token,readCurrent:({propertyId,sourceOrderNo,limit})=>
    rows.filter(r=>r.propertyId===propertyId&&r.sourceOrderNo===sourceOrderNo).slice(0,limit)});
  const refs:Record<string,string>={valid:"00123456",surname:"00123456",internal:"JX-5432",cancelled:"00123457",
    duplicate:"00123458",checked:"00123459",tomorrow:"00123460",unmatched:"00000000"};
  const fields={sourceOrderNo:refs[caseId],surname:caseId==="surname"?"陳":"林"};
  const answer=await liveOrderQuery(fields,signal,{
    NUBO_DESK_ORDER_READ_URL:"https://pms.ainubohub.com/api/voice/v1/source-order",
    NUBO_DESK_ORDER_READ_TOKEN:token
  },async(_address,init)=>handle(new Request("https://fixture.invalid/source-order",init)));
  if(signal.aborted||answer.via!=="pms")return down();
  return {...answer,via:"practice"};
}

// A fresh random, non-guest canary. No query is sent until a user explicitly requests this test.
export async function testOrderConnection(signal:AbortSignal){
  const state=orderConfiguration();
  if(state!=="ready")return {connection:state};
  const response=await liveOrderQuery({sourceOrderNo:"JJ1-"+randomUUID(),surname:"測試"},signal);
  if(response.via==="pms"&&response.outcome==="review"&&response.asOf)
    return {connection:"responded",asOf:response.asOf};
  return {connection:"unavailable"};
}

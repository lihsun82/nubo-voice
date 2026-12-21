import {allow,budget,empty,headers} from "../access";
import {makeQuery,verifiedAnswer} from "./model";
import {guestInventory} from "./guest";
import {unavailable} from "../dates";

export const runtime="nodejs";
const available=budget(12,60_000,650);
let busy=0;

export async function POST(req:Request) {
  if(!allow(req,2048))return empty(403);
  const raw=await req.text();
  if(raw.length>2048)return empty(400);
  let input;
  try{input=JSON.parse(raw);}catch{return empty(400);}
  const query=makeQuery(input);
  if(!query)return empty(400);
  if(busy>=2 || !available())return empty(429);
  busy++;
  try{
    const signal=AbortSignal.any([req.signal,AbortSignal.timeout(19000)]);
    const data=await guestInventory(query,signal);
    const answer=signal.aborted?unavailable:verifiedAnswer(query,data);
    return Response.json(answer,{headers,status:answer.inventoryConfirmed?200:503});
  }catch{
    return Response.json(unavailable,{status:503,headers});
  }finally{busy--;}
}

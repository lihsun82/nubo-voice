import {createHmac,randomUUID} from "node:crypto";
export async function sendDeskSales(kind:"price"|"availability"|"booking"){
  const secret=process.env.NUBO_HOTEL_LINE_RELAY_SECRET?.trim();
  if(!secret)throw new Error("Missing relay configuration");
  const body=JSON.stringify({kind,id:randomUUID().replaceAll("-",""),at:Date.now()});
  const signature=createHmac("sha256",secret).update("desk-sales-v1:"+body).digest("hex");
  const response=await fetch("https://nubo-cloud.onrender.com/api/hotel-radar/desk-sales",{
    method:"POST",redirect:"error",cache:"no-store",
    headers:{"content-type":"application/json","x-desk-signature":signature},
    body,signal:AbortSignal.timeout(85000)
  });
  const result=await response.json().catch(()=>({}));
  if(!response.ok || result.status!=="sent" || !Number.isSafeInteger(result.messageId) || result.messageId<=0)
    throw new Error("Group delivery unconfirmed");
  return {succeeded:1,failed:0,via:"telegram" as const};
}

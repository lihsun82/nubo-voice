export type State = "desk"|"room"|"unpaired"|"unknown";
let device:State="unpaired";
export function simulatePair(state:State){device=state;}
export async function simulate(url:string,opts:RequestInit){
 if(url!=="local-pairing"||opts.method==="PUT"||device==="unknown")return new Response(null,{status:503});
 return Response.json({enabled:true,pairedDesk:device==="desk",micMode:"smart",absenceSeconds:15,
 vision:{enabled:true,sensitivity:"normal",suppress:true}},{headers:device==="room"?{"X-Nubo-Room-Device":"1"}:{}});
}
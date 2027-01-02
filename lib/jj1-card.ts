import {createHmac,randomBytes} from "node:crypto";
import {stopAt} from "./jj1-access.ts";
import {sandbox} from "./desk-live-pass.ts";

// A launch ticket conveys neither a room nor a card grant. Employee authentication,
// registered JJ1 device and supervised physical test all belong to the PMS host.
export function cardLaunch(expiresAt:number,now=Date.now()){
 const target=process.env.JJ1_CARD_TEST_ORIGIN??"";
 const key=process.env.JJ1_CARD_LAUNCH_KEY??"";
 if(!sandbox()||process.env.RAILWAY_ENVIRONMENT_NAME!=="testing"||
    !Number.isSafeInteger(expiresAt)||now>=Math.min(stopAt,expiresAt)||
    !/^https:\/\/([a-z0-9-]+-)?jj1-(test|testing)(-[a-z0-9-]+)?\.(ainubohub\.com|ainubo\.com|up\.railway\.app)$/.test(target)||
    !/^[a-f0-9]{64}$/.test(key)||key===process.env.JJ1_SCI_TEST_KEY)return null;
 const launch=[Math.min(now+180000,expiresAt,stopAt),randomBytes(24).toString("hex")].join(".");
 const proof=createHmac("sha256",Buffer.from(key,"hex")).update("JJ1-T4|"+target+"|"+launch).digest("hex");
 return {url:target+"/jj1/card#"+launch+"."+proof};
}

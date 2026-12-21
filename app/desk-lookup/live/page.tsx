import {notFound} from "next/navigation";
import {trialSite} from "../../desk-talk/guard";
import Live from "./Live";

export const dynamic="force-dynamic";
export const metadata={title:"NUBO｜錦新館語音查房測試",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default function Page(){
  if (!trialSite()) notFound();
  return <Live serverNow={Date.now()}/>;
}

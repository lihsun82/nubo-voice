import {notFound} from "next/navigation";
import {trialSite} from "../desk-talk/guard";
import Preview from "./Preview";

export const dynamic = "force-dynamic";
export const metadata = {title:"NUBO｜櫃檯查詢動態",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default function Page(){
  if (!trialSite()) notFound();
  return <Preview/>;
}

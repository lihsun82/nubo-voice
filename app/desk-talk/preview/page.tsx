import {notFound} from "next/navigation";
import {trialSite} from "../guard";
import Panel from "./Panel";
export const dynamic="force-dynamic";
export const metadata={title:"NUBO 語音試聽",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default function Preview(){
  if(!trialSite())notFound();
  return <Panel/>;
}

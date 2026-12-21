import {notFound} from "next/navigation";
import {trialSite} from "../desk-talk/guard";
import Start from "./Start";
export const dynamic="force-dynamic";
export const metadata={title:"NUBO｜錦新館迎賓測試",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default function Page(){
  if(!trialSite())notFound();
  return <Start/>;
}

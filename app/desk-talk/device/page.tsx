import {notFound} from "next/navigation";
import {trialSite} from "../guard";
import Demo from "./Demo";
export const dynamic="force-dynamic";
export const metadata={title:"NUBO 管理顯示測試",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default function Screen(){
  if(!trialSite())notFound();
  return <Demo/>;
}
import { notFound } from "next/navigation";
import { trialSite } from "../guard";
import Talk from "../Talk";
export const dynamic="force-dynamic";
export const metadata={title:"NUBO Vision 2.1｜櫃檯視線與收音",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default function VisionTrial(){
  if (!trialSite()) notFound();
  return <Talk vision/>;
}

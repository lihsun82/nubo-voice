import { notFound } from "next/navigation";
import { trialSite } from "../../guard";
import Talk from "../../Talk";
export const dynamic="force-dynamic";
export const metadata={title:"NUBO Vision 2.1.1｜雙眼雷射測試",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default function LocalGazeTrial(){
  if (!trialSite()) notFound();
  return <Talk vision localOnly/>;
}

import { notFound } from "next/navigation";
import { trialSite } from "../desk-talk/guard";
import Trial from "./Trial";
export const dynamic = "force-dynamic";
export const metadata = {title:"NUBO｜錦新館自助引導測試",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default function Page() {
  if (!trialSite()) notFound();
  return <Trial/>;
}

import { notFound } from "next/navigation";
import { trialSite } from "./guard";
import Talk from "./Talk";
export const dynamic="force-dynamic";
export const metadata={title:"NUBO｜櫃檯插話測試",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default function Page(){
  if(!trialSite())notFound();
  return <Talk/>;
}

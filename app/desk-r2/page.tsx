import { notFound } from "next/navigation";
import { onTrialService } from "./guard";
import Trial from "./Trial";
import { unseal, addDeskGaze } from "@/lib/nubo-desk-r2";

export const dynamic = "force-dynamic";
export const metadata = {title:"NUBO V5 R2｜櫃檯視線測試",robots:{index:false,follow:false},referrer:"no-referrer" as const};

export default async function Page() {
  if (!onTrialService()) notFound();
  let ok=false;
  try { ok=Boolean(addDeskGaze(await unseal())); } catch { console.warn("[desk-r2] V5 trial not ready"); }
  return <Trial available={ok} />;
}

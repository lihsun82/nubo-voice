import {notFound} from "next/navigation";
import {sandbox} from "@/lib/desk-live-pass";
import DeskTrial from "./DeskTrial";
export const dynamic="force-dynamic";
export const metadata={title:"NUBO 櫃檯｜即時對話實測",robots:{index:false,follow:false},referrer:"no-referrer"};
export default function Page(){
  if(!sandbox())notFound();
  return <DeskTrial/>;
}

import {notFound} from "next/navigation";
import {sandbox} from "@/lib/desk-live-pass";
import type {Metadata} from "next";
import "./trial.css";

export const dynamic="force-dynamic";
export const metadata:Metadata={title:"JJ1 · NUBO × SCI 入住演練",referrer:"no-referrer",robots:{index:false,follow:false}};
export default function Layout({children}:{children:React.ReactNode}){
 if(!sandbox())notFound();
 return children;
}

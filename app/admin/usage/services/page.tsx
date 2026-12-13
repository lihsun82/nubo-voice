import {cookies} from "next/headers";
import {redirect} from "next/navigation";
import {getAdminSession} from "@/lib/nubo-admin-auth";
import ServiceReport from "./ServiceReport";

export const dynamic="force-dynamic";
export const metadata={title:"語音營運報表"};
export default async function ServicePage({searchParams}:{searchParams:Promise<{period?:string}>}){
  if(!await getAdminSession({cookies:await cookies()}))redirect("/admin");
  let archive=0;
  try{
    const data=JSON.parse(process.env.NUBO_USAGE_BASELINE||"null");
    const start=Date.parse(data?.from);
    if(start>0&&start%3600000===0&&Date.parse(data.to)===start+86400000)archive=start;
  }catch{}
  return <ServiceReport archive={archive} initial={(await searchParams).period==="archive"?"archive":"six"}/>;
}

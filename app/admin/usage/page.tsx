import {cookies} from "next/headers";
import {redirect} from "next/navigation";
import {getAdminSession} from "@/lib/nubo-admin-auth";
import UsageDashboard from "./UsageDashboard";
export const dynamic="force-dynamic";
export const metadata={title:"裝置與需求分析"};
export default async function UsagePage(){
  if(!await getAdminSession({cookies:await cookies()})) redirect("/admin");
  return <UsageDashboard/>;
}

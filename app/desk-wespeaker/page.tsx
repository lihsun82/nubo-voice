import {notFound} from "next/navigation";
import Trial from "./Trial";
export const dynamic="force-dynamic";
export const metadata={title:"NUBO 櫃檯｜WeSpeaker 聲線測試",robots:{index:false,follow:false}};
export default function Page(){
  if(process.env.RAILWAY_ENVIRONMENT_ID!=="270ec68e-c228-4998-b520-9afc1bfea2ed" ||
     process.env.RAILWAY_SERVICE_ID!=="a4c92987-dcf5-4bf8-9bf7-4fd26e90f768") notFound();
  return <Trial/>;
}


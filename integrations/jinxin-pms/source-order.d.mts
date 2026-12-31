type Args={propertyId:string;sourceOrderNo:string;limit:2;signal:AbortSignal};
type Current=(args:Args)=>unknown[]|Promise<unknown[]>;
export function createSourceOrderReader(options:{readCurrent:Current;token:string;now?:()=>number}):(req:Request)=>Promise<Response>;
export function readFromView(connection:{prepare(sql:string):{all(...args:string[]):unknown[]}}):Current;

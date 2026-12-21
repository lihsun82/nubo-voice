import {floorsForRequiredAmenities,hasPmsFloorScope} from "../../../../lib/pms-facility-floors.ts";
import {stayRequest} from "../../../../lib/nubo-live-stay.ts";
import {taipeiDate,taipeiClock,unavailable} from "../dates.ts";

type Fields=Record<string,unknown>;
const day=86400000;

// Explicitly rebuild the request. No transcript, session, identifiers, free
// text, URL, or tool-provided headers ever enter the guest inventory client.
export function makeQuery(input:unknown,now=Date.now()) {
  if(!input || typeof input!=="object" || Array.isArray(input))return null;
  const {name,args}=input as Fields;
  if(!args || typeof args!=="object" || Array.isArray(args))return null;
  const a=args as Fields;
  const floors=floorsForRequiredAmenities(a.requiredAmenities);
  if(!floors)return null;
  const opts=floors.length?{requiredAmenities:a.requiredAmenities}:{};
  if(name==="pms_check_availability"){
    const stay=stayRequest(a);
    if(!stay || stay.args.adults>4 || stay.args.checkIn<taipeiDate(now) ||
       stay.args.checkIn>taipeiDate(now+365*day) || !/^[A-Z0-9_-]{0,16}$/.test(stay.roomCode)) return null;
    const {checkIn,checkOut,adults}=stay.args;
    return {kind:"stay" as const,body:{checkIn,checkOut,adults,...opts},floors,nights:stay.nights,roomCode:stay.roomCode};
  }
  if(name==="pms_check_rest_availability"){
    const {startAt,durationMinutes}=a;
    if(typeof durationMinutes!=="number" || !Number.isInteger(durationMinutes) || durationMinutes<60 || durationMinutes>720 ||
       typeof startAt!=="string")return null;
    if(startAt!=="now"){
      const t=Date.parse(startAt);
      if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\+08:00$/.test(startAt) || !Number.isFinite(t) ||
         t<now-60000 || t>now+365*day || taipeiDate(t)+"T"+taipeiClock(t)+"+08:00"!==startAt)return null;
    }
    return {kind:"rest" as const,body:{startAt,durationMinutes,...opts},floors};
  }
  return null;
}

export type Query=NonNullable<ReturnType<typeof makeQuery>>;

export function verifiedAnswer(query:Query,result:unknown,now=Date.now()){
  if(!result || typeof result!=="object" || Array.isArray(result))return unavailable;
  const r=result as Fields;
  const age=now-Date.parse(String(r.asOf));
  if(r.propertyId!=="ainubo-taichung-jinxin" || r.ok===false || r.error ||
     typeof r.asOf!=="string" || !Number.isFinite(age) || age < -60000 || age > 300000 ||
     (query.floors.length?!hasPmsFloorScope(r,query.floors):r.inventoryView!=="guest-room-types-v1") ||
     !Array.isArray(r.roomTypes) || !r.roomTypes.length || r.roomTypes.length>60)return unavailable;
  let period:string;
  if(query.kind==="stay"){
    if(r.ready!==true || r.covered!==true || r.source!=="live")return unavailable;
    const {checkIn,checkOut,adults}=query.body;
    period=checkIn.slice(5).replace("-","/")+" 入住，"+checkOut.slice(5).replace("-","/")+" 退房，"+adults+" 位住 "+query.nights+" 晚";
  }else{
    const time=Date.parse(String(r.startAt));
    const {startAt,durationMinutes}=query.body;
    if(!Number.isFinite(time) || r.durationMinutes!==durationMinutes ||
       (startAt==="now"?Math.abs(time-now)>120000:time!==Date.parse(startAt)))return unavailable;
    period=taipeiDate(time).slice(5).replace("-","/")+" "+taipeiClock(time).slice(0,5)+" 起休息 "+durationMinutes+" 分鐘";
  }
  const rooms:{code:string;name:string}[]=[];
  const codes=new Set<string>();
  for(const row of r.roomTypes){
    if(!row || typeof row.code!=="string" || !/^[a-z0-9_-]{1,60}$/i.test(row.code) ||
       codes.has(row.code) || typeof row.name!=="string" ||
       !/^[\p{L}\p{N} （）()·\-／・]{1,60}$/u.test(row.name) || !row.name.trim() ||
       !Number.isInteger(row.availableCount) || row.availableCount<0 || row.availableCount>1000)return unavailable;
    codes.add(row.code);
    if(row.availableCount>0)rooms.push({code:row.code,name:row.name.trim()});
  }
  const preferred=query.kind==="stay" && query.roomCode;
  const choice=preferred && rooms.find(room=>room.code===preferred);
  const lead=choice?"目前可訂"+choice.name:rooms.length?
    (preferred?"未查到指定房型，另有":"目前有")+rooms.slice(0,2).map(room=>room.name).join("、"):"目前沒有符合這次條件的房型";
  return {ok:true,inventoryConfirmed:true,asOf:new Date(Date.parse(r.asOf)).toISOString(),
    request:query.body,availableRooms:rooms,speechText:period+"，"+lead+"。"};
}

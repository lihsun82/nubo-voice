import type { Origin } from "./nubo-usage.ts";

export type DeviceInfo = {brand:string; model:string; os:string; client:string};
const codes: [RegExp,string][] = [
  [/^(?:SM-[A-Z0-9]|GT-[A-Z0-9]|Samsung\b)/i,"Samsung"],
  [/^(?:Lenovo\b|TB-?[0-9]{3,})/i,"Lenovo"],
  [/^(?:Pixel\b|Nexus\b)/i,"Google"],
  [/^(?:Redmi\b|Xiaomi\b|Mi Pad\b|POCO\b)/i,"Xiaomi"],
  [/^HUAWEI\b/i,"HUAWEI"],[/^HONOR\b/i,"HONOR"],[/^OPPO\b/i,"OPPO"],
  [/^vivo\b/i,"vivo"],[/^ASUS\b/i,"ASUS"],[/^Nokia\b/i,"Nokia"],
  [/^OnePlus\b/i,"OnePlus"],[/^realme\b/i,"realme"],[/^motorola\b/i,"Motorola"],
  [/^(iPad|iPhone|iPod)$/,"Apple"],[/^Acer\b/i,"Acer"],
];
export function deviceInfo(ua:string, headers:Pick<Headers,"get">):DeviceInfo {
  const chrome=ua.match(/\bChrome\/(\d{1,3})\b/)?.[1];
  const native=ua.match(/\bNUBO-(?:V\d+|Android|Stable)\/[0-9a-z_.-]{1,20}/i)?.[0];
  const client=native || (chrome ? "Chrome "+chrome : /Safari\//.test(ua)?"Safari":"瀏覽器");
  const version=ua.match(/Android\s+(\d{1,2}(?:\.\d{1,3}){0,2})/i)?.[1];
  let hint="";
  try {hint=decodeURIComponent(headers.get("x-nubo-model")||"").trim();} catch {}
  const apple=ua.match(/\b(iPad|iPhone|iPod)\b/)?.[1];
  const fallback=ua.match(/\bAndroid [\d.]+;\s*(?:[a-z]{2}[-_][a-z]{2};\s*)?([^;()]{1,68}?)\s+Build\//i)?.[1];
  let model=hint || fallback || apple || "";
  if(!/^[\p{L}\p{N}][\p{L}\p{N} ._()+/-]{0,63}$/u.test(model) || /^(K|unknown|generic|wv|null|undefined)$/i.test(model)) model="";
  // Match the entire reported code to the Android model column, never a suffix.
  // https://storage.googleapis.com/play_public/supported_devices.html
  const brand=model==="D01"?"OFD(Display)":model==="CPH2765"?"OPPO":codes.find(([re])=>re.test(model))?.[1]||"";
  if(model==="CPH2765") model="Find N6 (CPH2765)";
  const platform=headers.get("x-nubo-android")||"";
  // Chrome's reduced "Android 10; K" cannot establish a model or a version.
  const android=/^\d{1,2}(?:\.\d{1,3}){0,2}$/.test(platform)?platform.split(".")[0] :
    version && !/Android 10; K[);]/.test(ua) ? version : "";
  const os=version ? "Android"+(android?" "+android:"") : apple ? "iOS / iPadOS" :
    /Windows/.test(ua)?"Windows":/Macintosh/.test(ua)?"macOS":/Linux/.test(ua)?"Linux":"";
  return {model,brand,os,client};
}
export type UsageSource = {id:string;roomNumber:string;role:Origin};

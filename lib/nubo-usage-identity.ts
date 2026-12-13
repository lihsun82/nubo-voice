import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import type { GuestDeviceSession } from "./nubo-admin-auth";
import type { UsageSource } from "./nubo-device-info";

// Called only after device or admin authentication. Never trust a room sent by a client.
export function usageSource(request:NextRequest, device:GuestDeviceSession|null):UsageSource {
  if(device) return {id:device.id,roomNumber:device.room||"",role:device.room?"room":"desk"};
  // Separate unpaired, authenticated preview sessions. No email or user ID in reports.
  return {id:"admin-"+createHash("sha256").update("preview-v1:"+request.cookies.get("nubo_admin_session")!.value).digest("hex").slice(0,24),role:"admin",roomNumber:""};
}

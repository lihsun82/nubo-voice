import { NextRequest, NextResponse } from "next/server";
import {getGuestDeviceSession,getAdminSession} from "@/lib/nubo-admin-auth";
import {usageSource} from "@/lib/nubo-usage-identity";
import {recordServerMetric} from "@/lib/nubo-usage-store";
import { allowPmsQuery } from "@/lib/pms-query-auth";
import { consumeHotelKioskInventoryBudget, isHotelKioskInventoryRequest } from "@/lib/pms-kiosk-inventory-auth";
import { findPmsAvailability, validPmsQueryDateRange } from "@/lib/pms-snapshot";
import { PmsLiveError, guestRoomTypeView, queryLivePmsAvailability } from "@/lib/pms-live-availability";
import { floorsForRequiredAmenities, guestRoomTypeFloorView } from "@/lib/pms-facility-floors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest) {
  const response=await lookup(request);
  if(response.status===200||response.status===503){
    try {
      const device=await getGuestDeviceSession(request);
      if(device || await getAdminSession(request))void recordServerMetric(usageSource(request,device),response.ok?"lookup":"failedLookup");
    } catch { /* Never affect inventory or disclose its contents in analytics. */ }
  }
  return response;
}
async function lookup(request:NextRequest){
  // Public hotel voice-kiosk inventory is read-only and excludes guest PII.
  // Keep the original authenticated path for admins and trusted PMS callers.
  const authenticated = await allowPmsQuery(request);
  const kioskRead = !authenticated && isHotelKioskInventoryRequest(request);
  if (!authenticated && !kioskRead) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers });
  }
  if (kioskRead && !consumeHotelKioskInventoryBudget(request)) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers });
  }
  const raw = await request.text();
  if (raw.length > 2048) return NextResponse.json({ error: "invalid_payload" }, { status: 400, headers });
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400, headers });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "invalid_payload" }, { status: 400, headers });
  }
  const { checkIn, checkOut, adults } = body;
  const floors = floorsForRequiredAmenities(body.requiredAmenities);
  if (floors === null) return NextResponse.json({ error: "invalid_amenities" }, { status: 400, headers });
  const floorQuery = floors.length > 0;
  if (!validPmsQueryDateRange(checkIn, checkOut) ||
      !Number.isInteger(adults) || (adults as number) < 1 || (adults as number) > 20) {
    return NextResponse.json({ error: "invalid_payload" }, { status: 400, headers });
  }
  const includeSellable = request.headers.get("accept") === "application/vnd.nubosci.room-types.v1+json" &&
    request.headers.get("x-nubo-sale-view") === "separate-v1";
  let result;
  try {
    result = await queryLivePmsAvailability(checkIn as string, checkOut as string, adults as number, fetch, true, floors, includeSellable);
  } catch (error) {
    // Log only fixed categories. Never record request bodies, dates, or inventory.
    console.warn("[pms/stay]", floorQuery ? "floor" : "general",
      error instanceof PmsLiveError ? error.code :
      error instanceof Error && error.name === "TimeoutError" ? "timeout" : "read_failed");
    if (error instanceof PmsLiveError && error.code === "room_readiness_unverified") {
      return NextResponse.json({ error: error.code }, { status: 503, headers });
    }
    return NextResponse.json({ error: floorQuery ? "floor_inventory_unavailable" : "pms_data_unavailable" }, { status: 503, headers });
  }
  if (includeSellable && result?.covered && result.sellableRoomTypes?.length) {
    const { roomTypes, ...sale } = result;
    return NextResponse.json({ propertyId: "ainubo-taichung-jinxin", ...sale, ready: false,
      immediateAccessConfirmed: false }, { headers });
  }
  if (floorQuery && (!result?.covered || !result.roomTypes?.length)) {
    return NextResponse.json({ error: "floor_inventory_unavailable" }, { status: 503, headers });
  }
  if (request.headers.get("accept") === "application/vnd.nubosci.room-types.v1+json" && (!result?.covered || !result.roomTypes?.length)) {
    return NextResponse.json({ error: "pms_data_unavailable" }, { status: 503, headers });
  }
  // Never expose snapshot fallback or incomplete inventory to unauthenticated visitors.
  // Only a fresh room-type breakdown returned by the PMS live endpoint qualifies.
  if (kioskRead && (!result || result.source !== "live" || !result.covered ||
      result.inventoryView !== (floorQuery ? guestRoomTypeFloorView : guestRoomTypeView) ||
      !Array.isArray(result.roomTypes) || result.roomTypes.length === 0)) {
    return NextResponse.json({ error: "pms_data_unavailable" }, { status: 503, headers });
  }
  result ??= await findPmsAvailability(checkIn as string, checkOut as string, adults as number);
  if (!result.ready) return NextResponse.json({ error: "pms_data_unavailable" }, { status: 503, headers });
  return NextResponse.json({ propertyId: "ainubo-taichung-jinxin", ...result }, { headers });
}

import { readInventory } from "./pms-read.ts";
import { getNuboClockSnapshot } from "./nubo-clock.ts";
import { pmsPhotoFloor } from "./pms-photo-floor.ts";
import type { RoomPhotoFloor } from "./nubo-room-photos.ts";
import { PMS_PROPERTY_ID } from "./pms-snapshot.ts";
import { guestRoomTypeFloorView, hasPmsFloorScope } from "./pms-facility-floors.ts";

type RoomType = { code: string; name: string; availableCount: number; photoFloor?: RoomPhotoFloor };
export const guestRoomTypeView = "guest-room-types-v1";
export const readyRoomPolicy = "front-desk-ready-v1";

export function isTaipeiArrivalToday(value: string, now = new Date()) {
  const today = getNuboClockSnapshot("Asia/Taipei", now).localDate;
  if (value === "now") return true;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(value)) return value === today;
  const at = new Date(value);
  return Number.isFinite(at.getTime()) && getNuboClockSnapshot("Asia/Taipei", at).localDate === today;
}

export class PmsLiveError extends Error {
  readonly code: "pms_data_unavailable" | "room_catalogue_incomplete" | "room_type_breakdown_unavailable" | "room_type_allocation_unavailable" | "floor_inventory_unavailable" | "room_readiness_unverified" | "invalid_query" | "rate_limited";
  constructor(code: PmsLiveError["code"]) {
    super(code);
    this.code = code;
  }
}

export async function rejectPmsResponse(response: Response): Promise<never> {
  if (response.status === 400) throw new PmsLiveError("invalid_query");
  if (response.status === 429) throw new PmsLiveError("rate_limited");
  if (response.status === 503) {
    const raw = await response.text().catch(() => "");
    if (raw.length <= 2048) {
      try {
        const body = JSON.parse(raw) as { reason?: unknown };
        if (body.reason === "room_catalogue_incomplete" || body.reason === "room_type_allocation_unavailable" ||
            body.reason === "room_type_breakdown_unavailable") {
          throw new PmsLiveError(body.reason);
        }
      } catch (error) {
        if (error instanceof PmsLiveError) throw error;
      }
    }
  } else {
    void response.body?.cancel().catch(() => undefined);
  }
  throw new PmsLiveError("pms_data_unavailable");
}

function configuredEndpoint() {
  const rawUrl = process.env.NUBO_PMS_AVAILABILITY_URL?.trim();
  const token = process.env.NUBO_PMS_AVAILABILITY_TOKEN?.trim();
  if (!rawUrl && !token) return null;
  if (!rawUrl || !token || token.length < 32) throw new Error("pms_live_not_configured");
  const url = new URL(rawUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new Error("pms_live_not_configured");
  }
  return { url: url.toString(), token };
}

// The optional status list covers the PMS's exact allocatable room set for
// this room type, occupancy, interval and any floor constraints.
const frontDeskStates = new Set(["ready", "departure", "dirty", "occupied", "blocked", "rest", "arrival"]);
function readyRoomCount(row: Record<string, unknown>, sellable: number) {
  let count = row.readyAvailableCount;
  if (row.sellableRoomStates !== undefined) {
    const states = row.sellableRoomStates;
    if (!Array.isArray(states) || states.length !== sellable ||
        states.some(state => typeof state !== "string" || !frontDeskStates.has(state))) {
      throw new PmsLiveError("room_readiness_unverified");
    }
    const ready = states.filter(state => state === "ready").length;
    if (count !== undefined && count !== ready) throw new PmsLiveError("room_readiness_unverified");
    count = ready;
  }
  if (count === undefined && sellable === 0) return 0;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > sellable) {
    throw new PmsLiveError("room_readiness_unverified");
  }
  return count;
}

export function roomTypesFrom(value: unknown, floors: readonly number[] = [], requireReady = false): RoomType[] {
  if (!Array.isArray(value) || value.length > 60) throw new Error("pms_live_invalid_response");
  return value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("pms_live_invalid_response");
    }
    const row = item as Record<string, unknown>;
    if (typeof row.code !== "string" || !row.code.trim() || row.code.length > 60 ||
        typeof row.name !== "string" || !row.name.trim() || row.name.length > 120 ||
        !Number.isInteger(row.availableCount) || (row.availableCount as number) < 0 ||
        (row.availableCount as number) > 1000) {
      throw new Error("pms_live_invalid_response");
    }
    const sellable = row.availableCount as number;
    const count = requireReady ? readyRoomCount(row, sellable) : sellable;
    // A photo tied to a merely sellable room may belong to an unready floor.
    const photoFloor = count > 0 && count === sellable ? pmsPhotoFloor(row, floors) : null;
    return {
      ...(photoFloor ? { photoFloor } : {}),
      code: row.code.trim(),
      name: row.name.trim(),
      availableCount: count,
    };
  });
}

// A positive sellable count is evidence of a sale, never of immediate access.
// Keep legacy clients strict. Only the new voice client understands the two lists.
export function liveRoomInventory(value: unknown, floors: readonly number[], requireReady: boolean, includeSellable: boolean) {
  if (!includeSellable || !requireReady || !Array.isArray(value)) {
    return { roomTypes: roomTypesFrom(value, floors, requireReady) };
  }
  const sellable = roomTypesFrom(value, floors);
  const missing = (i: number) => sellable[i].availableCount > 0 &&
    value[i].readyAvailableCount == null && value[i].sellableRoomStates == null;
  if (!sellable.some((_, i) => missing(i))) return { roomTypes: roomTypesFrom(value, floors, true) };

  // Validate every supplied status. Never convert a contradictory count to a sale.
  const verified = roomTypesFrom(value.filter((_, i) => !missing(i)), floors, true);
  if (verified.some(row => row.availableCount > 0)) {
    return { roomTypes: verified, readinessPartial: true };
  }
  return {
    roomTypes: [],
    sellableRoomTypes: sellable.filter((_, i) => missing(i)).map(({code,name}) => ({code,name})),
  };
}

export async function queryLivePmsAvailability(
  checkIn: string,
  checkOut: string,
  adults: number,
  fetcher: typeof fetch = fetch,
  guestRoomTypes = false,
  floors: readonly number[] = [],
  includeSellable = false,
) {
  const endpoint = configuredEndpoint();
  if (!endpoint) return null;

  const floorQuery = floors.length > 0;
  const requireReady = (guestRoomTypes || floorQuery) && isTaipeiArrivalToday(checkIn);
  const inventoryView = floorQuery ? guestRoomTypeFloorView : guestRoomTypeView;
  const response = await readInventory(fetcher, endpoint.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${endpoint.token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(requireReady ? { "X-Nubo-Readiness": readyRoomPolicy } : {}),
      ...(guestRoomTypes || floorQuery ? { "X-Nubo-Inventory-View": inventoryView } : {}),
    },
    body: JSON.stringify({ propertyId: PMS_PROPERTY_ID, checkIn, checkOut, adults, ...(floorQuery ? { floors } : {}) }),
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) await rejectPmsResponse(response);
  if (Number(response.headers.get("content-length") || 0) > 65_536) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error("pms_live_unavailable");
  }
  const raw = await response.text();
  if (raw.length > 65_536) throw new Error("pms_live_invalid_response");
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("pms_live_invalid_response"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("pms_live_invalid_response");
  }
  const result = value as Record<string, unknown>;
  if (floorQuery && !hasPmsFloorScope(result, floors)) throw new PmsLiveError("floor_inventory_unavailable");
  if (guestRoomTypes && result.inventoryView !== inventoryView) throw new PmsLiveError("room_type_allocation_unavailable");
  if (result.propertyId !== PMS_PROPERTY_ID || result.checkIn !== checkIn ||
      result.checkOut !== checkOut || result.adults !== adults ||
      typeof result.asOf !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(result.asOf) ||
      (result.covered !== undefined && typeof result.covered !== "boolean")) {
    throw new Error("pms_live_invalid_response");
  }
  const asOf = Date.parse(result.asOf);
  const age = Date.now() - asOf;
  if (!Number.isFinite(asOf) || age < -60_000 || age > 5 * 60_000) {
    throw new Error("pms_live_stale");
  }
  if (result.covered === false) {
    return { ready: true as const, covered: false as const, asOf: result.asOf, source: "live" as const };
  }
  return {
    ready: true as const,
    covered: true as const,
    asOf: result.asOf,
    ...liveRoomInventory(result.roomTypes, floors, requireReady, includeSellable),
    source: "live" as const,
    ...(guestRoomTypes || floorQuery ? { inventoryView } : {}),
    ...(floorQuery ? { floors } : {}),
  };
}

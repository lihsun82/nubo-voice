import path from "node:path";
import { readJson, writeJson } from "./json-store";
import { z } from "zod";
import { defaultPilot, decodeReport, PILOT_ROOM, pilotLevel, type PilotReport } from "./nubo-wake-pilot";

const file = path.join(process.env.NUBO_DATA_DIR || path.join(process.cwd(),"data"), "wake-v2-201.json");
export const pilotSchema = z.object({ enabled: z.boolean(), level: z.number().int().min(1).max(5) }).strict();

export async function readPilot() {
  return pilotSchema.parse(await readJson<unknown>(file, defaultPilot));
}

// Fail back to the existing mode if storage becomes unavailable. No shared revision changes.
export async function levelForRoom(room: string) {
  if (room !== PILOT_ROOM) return;
  try { return pilotLevel(room, await readPilot()); }
  catch { return; }
}

let pending = Promise.resolve();
export function savePilot(input: unknown) {
  const settings = pilotSchema.parse(input);
  const write = pending.then(() => writeJson(file, settings));
  pending = write.catch(() => {});
  return write.then(() => settings);
}

// The Next route bundles share the server process. Keep health ephemeral and expire it
// within the existing device-online window, even when a tablet sleeps without a final poll.
const host = globalThis as typeof globalThis & { nuboWake201Health?: Map<string,PilotReport> };
const reports = host.nuboWake201Health ??= new Map<string,PilotReport>();
export function activeReports(now = Date.now()) {
  for (const [id,report] of reports) if (now - report.at > 20_000) reports.delete(id);
  return Array.from(reports.values()).sort((a,b) => b.at-a.at);
}
export function noteHealth(room: string, id: string, raw: string | null) {
  if (room !== PILOT_ROOM) return;
  const now = Date.now();
  activeReports(now);
  const report = decodeReport(raw, now);
  if (report) {
    if(report.engine && !reports.get(id)?.engine) console.info("[room-wake] 201 client=2.1");
    reports.set(id,report);
  }
  else reports.delete(id);
}
